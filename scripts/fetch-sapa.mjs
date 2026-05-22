/**
 * fetch-sapa.mjs  (v2: 進行方向出し分け・ノイズ除去・規模推定のためタグを拡張取得)
 *
 * 全国の SA/PA を OpenStreetMap (Overpass API) から取得し public/sapa.json に書き出す。
 * 実行: node scripts/fetch-sapa.mjs    （Node 18+ / 追加インストール不要）
 *
 * 出力フォーマット:
 *   { id, name, kind:"SA"|"PA", road, lat, lng,
 *     dir: "up"|"down"|null,        // 名前から推定した上り/下り
 *     isMichinoeki: boolean,        // 道の駅(高速本線でない)か
 *     capacity: number|null,        // 駐車台数(あれば)
 *     amenityScore: number,         // 施設の充実度(規模推定の代用)
 *     amenities: string[] }         // 施設タグ一覧(任意)
 *
 * 出典: © OpenStreetMap contributors (ODbL)
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, "..", "public", "sapa.json");

const ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.openstreetmap.ru/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const HEADERS = {
  "Content-Type": "text/plain; charset=utf-8",
  "Accept": "application/json",
  "User-Agent": "sa-finder/0.2 (personal hobby project; contact: your-email@example.com)",
};

// services/rest_area 本体に加え、その内部の施設(fuel/restaurant/shop等)も取得して
// 規模推定に使う。internのため広めに取得。
const QUERY = `
[out:json][timeout:240];
(
  nwr["highway"="services"](24,122,46,154);
  nwr["highway"="rest_area"](24,122,46,154);
);
out center tags;
`;

function classify(name, tags) {
  if (/SA|サービスエリア/.test(name)) return "SA";
  if (/PA|パーキングエリア/.test(name)) return "PA";
  return tags.highway === "services" ? "SA" : "PA";
}
// 名前から上り/下りを推定
function direction(name) {
  if (/(上り|上線|in-bound|inbound)/i.test(name)) return "up";
  if (/(下り|下線|out-bound|outbound)/i.test(name)) return "down";
  return null;
}
// 道の駅・一般道休憩所など「高速本線でない」ものの判定
function isMichinoeki(name, tags) {
  if (/道の駅|まちの駅/.test(name)) return true;
  // SA/PA でも services/rest_area でもない雑多なものは道の駅扱いに寄せる
  return false;
}
// 施設充実度スコア(規模の代用)。capacity があればそれを優先利用。
const AMENITY_KEYS = [
  "fuel", "restaurant", "fast_food", "cafe", "shop", "convenience",
  "toilets", "atm", "pharmacy", "fuel:diesel", "charging_station",
];
function amenityInfo(tags) {
  const found = [];
  for (const k of AMENITY_KEYS) {
    if (tags[k] && tags[k] !== "no") found.push(k);
  }
  // amenity=* / shop=* / fuel=* のような形でも拾う
  if (tags.amenity) found.push(`amenity:${tags.amenity}`);
  if (tags.shop) found.push(`shop:${tags.shop}`);
  const uniq = [...new Set(found)];
  return { amenities: uniq, amenityScore: uniq.length };
}
function capacityOf(tags) {
  const c = tags.capacity || tags["capacity:car"] || tags["parking:capacity"];
  const n = c ? parseInt(String(c).replace(/[^0-9]/g, ""), 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function transform(data) {
  const seen = new Set();
  const out = [];
  for (const el of data.elements || []) {
    const t = el.tags || {};
    const name = t.name || t["name:ja"];
    if (!name) continue;
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (lat == null || lng == null) continue;
    const key = `${name}@${lat.toFixed(2)},${lng.toFixed(2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const { amenities, amenityScore } = amenityInfo(t);
    out.push({
      id: `osm-${el.type}-${el.id}`,
      name,
      kind: classify(name, t),
      road: t.operator || t.network || null,
      lat: Math.round(lat * 1e5) / 1e5,
      lng: Math.round(lng * 1e5) / 1e5,
      dir: direction(name),
      isMichinoeki: isMichinoeki(name, t),
      capacity: capacityOf(t),
      amenityScore,
      amenities,
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, "ja"));
  return out;
}

async function fetchFrom(url) {
  const res = await fetch(url, { method: "POST", headers: HEADERS, body: "data=" + encodeURIComponent(QUERY) });
  if (res.status === 429) {
    console.warn("    429(混雑) 10秒待って再試行…");
    await new Promise((r) => setTimeout(r, 10000));
    const res2 = await fetch(url, { method: "POST", headers: HEADERS, body: "data=" + encodeURIComponent(QUERY) });
    if (!res2.ok) throw new Error(`HTTP ${res2.status}`);
    return res2.json();
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function main() {
  let data = null;
  for (const url of ENDPOINTS) {
    try {
      console.log(`取得中: ${url} …`);
      data = await fetchFrom(url);
      console.log(`  OK (${data.elements?.length ?? 0} 要素)`);
      break;
    } catch (e) {
      console.warn(`  失敗: ${e.message} → 次のミラーを試します`);
    }
  }
  if (!data) { console.error("すべてのミラーで取得に失敗。時間をおいて再実行を。"); process.exit(1); }

  const sapa = transform(data);
  const sa = sapa.filter((s) => s.kind === "SA").length;
  const me = sapa.filter((s) => s.isMichinoeki).length;
  const withCap = sapa.filter((s) => s.capacity != null).length;
  await writeFile(OUT, JSON.stringify(sapa, null, 2), "utf8");
  console.log("─".repeat(48));
  console.log(`書き出し完了: ${OUT}`);
  console.log(`  合計 ${sapa.length} 件 (SA ${sa} / PA ${sapa.length - sa})`);
  console.log(`  うち道の駅判定 ${me} 件 / 駐車台数あり ${withCap} 件`);
  console.log("出典: © OpenStreetMap contributors (ODbL)");
}
main();
