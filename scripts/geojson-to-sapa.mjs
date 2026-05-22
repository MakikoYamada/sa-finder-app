/**
 * geojson-to-sapa.mjs  —  フォールバック手段
 *
 * `npm run fetch-sapa`（自動取得）が Overpass の制限で失敗するときの代替。
 * Overpass Turbo（ブラウザ）で取得した GeoJSON を sapa.json に変換する。
 *
 * 出力フォーマットは fetch-sapa.mjs v2 と同一:
 *   { id, name, kind, road, lat, lng,
 *     dir, isMichinoeki, capacity, amenityScore, amenities }
 *
 * 【手順】
 * 1) https://overpass-turbo.eu/ を開く
 * 2) 左のエディタに以下を貼って「実行(Run)」:
 *
 *      [out:json][timeout:180];
 *      (
 *        nwr["highway"="services"](24,122,46,154);
 *        nwr["highway"="rest_area"](24,122,46,154);
 *      );
 *      out center tags;
 *
 * 3) 「エクスポート(Export)」→「データ(GeoJSON)」→ ダウンロード
 * 4) そのファイルを sa-finder/ 直下に置き、名前を export.geojson にする
 * 5) 実行:  npm run convert-geojson export.geojson
 *
 * → public/sapa.json が生成される。ブラウザ操作なので CLI より制限に強い。
 */

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, "..", "public", "sapa.json");
const input = process.argv[2];

if (!input) {
  console.error("使い方: node scripts/geojson-to-sapa.mjs <export.geojson>");
  process.exit(1);
}

function classify(name, props) {
  if (/SA|サービスエリア/.test(name)) return "SA";
  if (/PA|パーキングエリア/.test(name)) return "PA";
  return props.highway === "services" ? "SA" : "PA";
}
function direction(name) {
  if (/(上り|上線|in-bound|inbound)/i.test(name)) return "up";
  if (/(下り|下線|out-bound|outbound)/i.test(name)) return "down";
  return null;
}
function isMichinoeki(name) {
  return /道の駅|まちの駅/.test(name);
}
const AMENITY_KEYS = [
  "fuel", "restaurant", "fast_food", "cafe", "shop", "convenience",
  "toilets", "atm", "pharmacy", "fuel:diesel", "charging_station",
];
function amenityInfo(p) {
  const found = [];
  for (const k of AMENITY_KEYS) if (p[k] && p[k] !== "no") found.push(k);
  if (p.amenity) found.push(`amenity:${p.amenity}`);
  if (p.shop) found.push(`shop:${p.shop}`);
  const uniq = [...new Set(found)];
  return { amenities: uniq, amenityScore: uniq.length };
}
function capacityOf(p) {
  // overpass-turbo の GeoJSON では parking:capacity:long / :standard に
  // 大型/小型が分かれて入っているケースがある。合算して使う。
  const long = parseInt(String(p["parking:capacity:long"] ?? "").replace(/[^0-9]/g, ""), 10);
  const std  = parseInt(String(p["parking:capacity:standard"] ?? "").replace(/[^0-9]/g, ""), 10);
  if (Number.isFinite(long) || Number.isFinite(std)) {
    const sum = (Number.isFinite(long) ? long : 0) + (Number.isFinite(std) ? std : 0);
    if (sum > 0) return sum;
  }
  const c = p.capacity || p["capacity:car"] || p["parking:capacity"];
  const n = c ? parseInt(String(c).replace(/[^0-9]/g, ""), 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function coordsOf(feature) {
  const g = feature.geometry;
  if (!g) return null;
  if (g.type === "Point") return [g.coordinates[1], g.coordinates[0]];
  const flat = [];
  const walk = (a) => Array.isArray(a[0]) ? a.forEach(walk) : flat.push(a);
  walk(g.coordinates);
  if (!flat.length) return null;
  const lat = flat.reduce((s, c) => s + c[1], 0) / flat.length;
  const lng = flat.reduce((s, c) => s + c[0], 0) / flat.length;
  return [lat, lng];
}

// @id="relation/3827544" → { type:"relation", id:"3827544" }
function parseOsmId(raw) {
  const m = /^([a-z]+)\/(\d+)$/i.exec(String(raw || ""));
  return m ? { type: m[1], id: m[2] } : null;
}

// 日本のSAでないと判定 (Overpass bboxが韓国・中国・ロシアの一部にかかるため)
function isNonJapan(name) {
  if (/[가-힣]/.test(name)) return true;                        // ハングル(韓国)
  if (/[А-Яа-я]/.test(name)) return true;                       // キリル文字(ロシア)
  if (/服务区|服務區|停车区|停车场|休息区/.test(name)) return true; // 簡体字/繁体字の中国語
  return false;
}

const geo = JSON.parse(await readFile(input, "utf8"));
let stats = { total: 0, skippedForeign: 0, skippedNoName: 0, skippedNoCoord: 0 };
const raw = [];
for (const f of geo.features || []) {
  stats.total++;
  const p = f.properties || {};
  const name = p.name || p["name:ja"];
  if (!name) { stats.skippedNoName++; continue; }
  if (isNonJapan(name)) { stats.skippedForeign++; continue; }
  const c = coordsOf(f);
  if (!c) { stats.skippedNoCoord++; continue; }
  const [lat, lng] = c;
  const parsed = parseOsmId(p["@id"] || p.id);
  const id = parsed ? `osm-${parsed.type}-${parsed.id}` : `osm-${lat},${lng}`;
  const { amenities, amenityScore } = amenityInfo(p);
  raw.push({
    id,
    name,
    kind: classify(name, p),
    road: p.operator || p.network || null,
    lat: Math.round(lat * 1e5) / 1e5,
    lng: Math.round(lng * 1e5) / 1e5,
    dir: direction(name),
    isMichinoeki: isMichinoeki(name),
    capacity: capacityOf(p),
    amenityScore,
    amenities,
  });
}

// 同名で近距離(約10km以内)のノードを1つに統合。同名でも遠距離なら別物として保持。
const groups = {};
for (const s of raw) (groups[s.name] ??= []).push(s);
const out = [];
let mergedCount = 0;
for (const [, items] of Object.entries(groups)) {
  if (items.length === 1) { out.push(items[0]); continue; }
  const lats = items.map((i) => i.lat);
  const lngs = items.map((i) => i.lng);
  const span = (Math.max(...lats) - Math.min(...lats)) + (Math.max(...lngs) - Math.min(...lngs));
  if (span < 0.1) {
    // 近距離 = 同一施設の重複。amenityScore が最大のものを採用 (タグ情報の充実度優先)。
    items.sort((a, b) => (b.amenityScore || 0) - (a.amenityScore || 0));
    out.push(items[0]);
    mergedCount += items.length - 1;
  } else {
    out.push(...items);
  }
}
out.sort((a, b) => a.name.localeCompare(b.name, "ja"));
console.log(`元データ ${stats.total} 件: 海外除外 ${stats.skippedForeign} / 名前なし ${stats.skippedNoName} / 座標なし ${stats.skippedNoCoord}`);
console.log(`同名近距離の重複統合: ${mergedCount} 件`);
await writeFile(OUT, JSON.stringify(out, null, 2), "utf8");
const sa = out.filter((s) => s.kind === "SA").length;
const me = out.filter((s) => s.isMichinoeki).length;
const withCap = out.filter((s) => s.capacity != null).length;
console.log(`書き出し完了: ${OUT}`);
console.log(`  合計 ${out.length} 件 (SA ${sa} / PA ${out.length - sa})`);
console.log(`  うち道の駅判定 ${me} 件 / 駐車台数あり ${withCap} 件`);
console.log("出典: © OpenStreetMap contributors (ODbL)");
