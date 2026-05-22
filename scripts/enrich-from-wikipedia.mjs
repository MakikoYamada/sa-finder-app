/**
 * enrich-from-wikipedia.mjs
 *
 * OSM の wikipedia=ja:* タグを起点に、Wikipedia 各記事の本文から
 * 駐車場の大型/小型台数を抽出し src/sapa-details-auto.js を生成する。
 *
 * 抽出ロジック:
 *   本文中の「* 駐車場」ブロック (上り線/下り線で複数登場することが多い) を取り、
 *   そのブロック内の「大型 N台 / 小型 N台」を集計。
 *   上下線で別ブロックの場合は max を採用 (=代表的な片側の規模感、手動B層と整合)。
 *
 * 出力は B層と同じ意味の駐車台数。App.jsx で
 *   sapa.json (A層) ← SAPA_DETAILS_AUTO ← SAPA_DETAILS (手動)
 * の順に上書きされ、手動が常に勝つ。
 *
 * 使い方:  npm run enrich [path/to/export.geojson]
 *           (引数を省略すると ./export.geojson を使う)
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { normalizeName } from "../src/sapa-details.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const INPUT = process.argv[2] || join(__dirname, "..", "export.geojson");
const OUT = join(__dirname, "..", "src", "sapa-details-auto.js");
const LIMIT = parseInt(process.env.LIMIT || "0", 10) || Infinity;
const UA = "sa-finder/0.2 (personal hobby project)";

// 1. GeoJSON から SA/PA を抽出 (wikipedia=ja:* か wikidata=Q* のどちらか持ち)
const geo = JSON.parse(await readFile(INPUT, "utf8"));
const records = [];
for (const f of geo.features || []) {
  const p = f.properties || {};
  const name = p.name || p["name:ja"];
  if (!name) continue;
  if (/道の駅|まちの駅/.test(name)) continue;
  if (!(p.highway === "services" || p.highway === "rest_area")) continue;
  const wp = p.wikipedia;
  const qid = p.wikidata || null;
  let title = null;
  if (wp && wp.startsWith("ja:")) title = wp.slice(3);
  if (!title && !qid) continue;
  records.push({ name, title, qid });
}

// 1b. wikipedia タグが無いが wikidata がある分は、Wikidata API で日本語記事タイトルを解決
const needsResolve = records.filter((r) => !r.title && r.qid);
const uniqQids = [...new Set(needsResolve.map((r) => r.qid))];
async function resolveWikidata(qids) {
  const url = "https://www.wikidata.org/w/api.php?" + new URLSearchParams({
    action: "wbgetentities",
    ids: qids.join("|"),
    props: "sitelinks",
    sitefilter: "jawiki",
    format: "json",
    formatversion: "2",
  });
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const map = {};
  for (const [qid, ent] of Object.entries(json.entities || {})) {
    const t = ent.sitelinks?.jawiki?.title;
    if (t) map[qid] = t;
  }
  return map;
}
const qidToTitle = {};
const QBATCH = 50;
console.log(`Wikidata 解決対象: ${uniqQids.length} 件 (wikipedia タグなし)`);
for (let i = 0; i < uniqQids.length; i += QBATCH) {
  const batch = uniqQids.slice(i, i + QBATCH);
  process.stdout.write(`  Wikidata 解決 ${Math.min(i + QBATCH, uniqQids.length)}/${uniqQids.length}\r`);
  try {
    const map = await resolveWikidata(batch);
    Object.assign(qidToTitle, map);
  } catch (e) {
    console.warn(`\n  Wikidata バッチ失敗: ${e.message}`);
  }
  if (i + QBATCH < uniqQids.length) await new Promise((r) => setTimeout(r, 500));
}
console.log(`\n  解決成功 ${Object.keys(qidToTitle).length}/${uniqQids.length}`);
for (const r of records) {
  if (!r.title && r.qid && qidToTitle[r.qid]) r.title = qidToTitle[r.qid];
}
const withTitle = records.filter((r) => r.title);

// 2. 同一記事 (上下線で同じ Wikipedia ページ) をユニーク化
const byTitle = new Map();
for (const r of withTitle) {
  if (!byTitle.has(r.title)) byTitle.set(r.title, []);
  byTitle.get(r.title).push(r.name);
}
const titles = [...byTitle.keys()].slice(0, LIMIT);
console.log(`対象 ${withTitle.length} 件 / ユニーク記事 ${byTitle.size} 件 (今回処理: ${titles.length})`);

// 3. Wikipedia API バッチ取得 (30件ずつ、礼儀のため間に 500ms)
async function fetchBatch(batch) {
  const url = "https://ja.wikipedia.org/w/api.php?" + new URLSearchParams({
    action: "query",
    prop: "revisions",
    rvprop: "content",
    rvslots: "main",
    redirects: "1",
    format: "json",
    formatversion: "2",
    titles: batch.join("|"),
  });
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  // 元タイトル → 正規化後タイトルのマッピング
  const aliasMap = {};
  for (const a of json.query?.normalized || []) aliasMap[a.from] = a.to;
  for (const r of json.query?.redirects || []) aliasMap[r.from] = r.to;
  const pageMap = {};
  for (const page of json.query?.pages || []) {
    pageMap[page.title] = page.revisions?.[0]?.slots?.main?.content || null;
  }
  // batch の各タイトルに対して、リダイレクト/正規化を辿って wikitext を返す
  const result = {};
  for (const t of batch) {
    let cur = t;
    while (aliasMap[cur]) cur = aliasMap[cur];
    result[t] = pageMap[cur] || null;
  }
  return result;
}

// 4a. 施設(店舗・特徴)タグの抽出
//     「== 施設 ==」セクション内のみ対象にして、沿革・外部リンク等のノイズを除外。
const FEATURE_PATTERNS = [
  { label: "温泉",            re: /温泉/ },
  { label: "ドッグラン",      re: /ドッグラン/ },
  // 「岡山プラザホテル」等の運営会社名でなく、SA内施設としてのホテル/宿泊。
  { label: "ホテル",          re: /\[\[ホテル\]\]|レストイン|ホテル(?:併設|\s*[（(])/ },
  { label: "観覧車",          re: /観覧車/ },
  { label: "展望デッキ",      re: /展望デッキ|展望台/ },
  { label: "ハイウェイオアシス", re: /ハイウェイオアシス/ },
  { label: "ぷらっとパーク",  re: /ぷらっとパーク/ },
  { label: "スタバ",          re: /スターバックス/ },
  { label: "マクドナルド",    re: /マクドナルド/ },
  { label: "EV充電",          re: /急速充電|EV充電|充電スタンド/ },
];
function extractFeatures(wt) {
  if (!wt) return [];
  // 「== 施設 ==」セクションを切り出す (なければ空)。誤検出回避のため施設記述のみ対象。
  const m = wt.match(/==\s*施設\s*==([\s\S]*?)(?=\n==[^=]|$)/);
  if (!m) return [];
  const scope = m[1];
  const found = [];
  for (const { label, re } of FEATURE_PATTERNS) if (re.test(scope)) found.push(label);
  return found;
}

// 4. wikitext から大型/小型台数を抽出
function parseWikitext(wt) {
  if (!wt) return null;
  const re = /\* ?\[?\[?駐車場\]?\]?[\s\S]*?(?=\n\* |\n==|$)/g;
  const blocks = wt.match(re) || [];
  let maxL = 0, maxS = 0;
  for (const block of blocks) {
    const lines = block.split(/\n/).filter((line) =>
      !/(身障者|ぷらっとパーク|二輪|トレーラー|バス専用|EV充電|車椅子|ファミリー)/.test(line)
    );
    let l = 0, s = 0;
    // 区切り: 空白 / : / ： / - / 〜 / 約 など。「大型 - 94台」「大型: 94台」「大型94台」いずれもOK
    for (const line of lines) {
      const mL = line.match(/大型[\s:：\-‐−–—・]*約?\s*(\d+)\s*台/);
      const mS = line.match(/小型[\s:：\-‐−–—・]*約?\s*(\d+)\s*台/);
      if (mL) l += parseInt(mL[1], 10);
      if (mS) s += parseInt(mS[1], 10);
    }
    if (l > maxL) maxL = l;
    if (s > maxS) maxS = s;
  }
  // 異常値ガード:
  //  - 大型/小型が極端に小さい (1〜4) → 身障者用などのフィルタ漏れの可能性が高い
  //  - 大型/小型が極端に大きい (>1500/3000) → 桁読み違えの保険
  if (maxL > 0 && maxL < 5) maxL = 0;
  if (maxS > 0 && maxS < 5) maxS = 0;
  if (maxL > 1500) maxL = 0;
  if (maxS > 3000) maxS = 0;
  const features = extractFeatures(wt);
  if (!maxL && !maxS && features.length === 0) return null;
  const out = { large: maxL || null, small: maxS || null };
  if (features.length) out.features = features;
  return out;
}

// 5. バッチ実行
const result = {};
const stats = { ok: 0, noData: 0, noPage: 0 };
const BATCH = 30;
for (let i = 0; i < titles.length; i += BATCH) {
  const batch = titles.slice(i, i + BATCH);
  const done = Math.min(i + BATCH, titles.length);
  process.stdout.write(`  進捗 ${done}/${titles.length}\r`);
  try {
    const wts = await fetchBatch(batch);
    for (const t of batch) {
      const wt = wts[t];
      const names = byTitle.get(t);
      if (wt == null) { stats.noPage++; continue; }
      const parsed = parseWikitext(wt);
      if (!parsed) { stats.noData++; continue; }
      // 同一記事に複数の OSM 名 (上り/下り) → 正規化名で1件にまとめる
      const seen = new Set();
      for (const n of names) {
        const key = normalizeName(n);
        if (seen.has(key)) continue;
        seen.add(key);
        result[key] = parsed;
      }
      stats.ok++;
    }
  } catch (e) {
    console.warn(`\n  バッチ失敗 (${i}-${done}): ${e.message}`);
  }
  if (i + BATCH < titles.length) await new Promise((r) => setTimeout(r, 500));
}
console.log(`\n抽出成功 ${stats.ok} 件 / 駐車情報なし ${stats.noData} 件 / 記事なし ${stats.noPage} 件`);

// 5b. ハイウェイオアシスは併設SA(/PA)のデータを継承
//     OSM上で別ノードだが Wikipedia は同一記事のため。
let inherited = 0;
for (const f of geo.features || []) {
  const name = f.properties?.name || f.properties?.["name:ja"];
  if (!name || !/ハイウェイオアシス/.test(name)) continue;
  const key = normalizeName(name);
  if (result[key]) continue;
  const base = name.replace(/ハイウェイオアシス$/, "").replace(/\s+/g, "");
  const src = result[base + "SA"] || result[base + "PA"] || result[base];
  if (src) { result[key] = { ...src }; inherited++; }
}
if (inherited) console.log(`ハイウェイオアシス継承: ${inherited} 件`);

console.log(`書き出しキー数: ${Object.keys(result).length}`);

// 6. JS モジュールとして書き出し (App.jsx で同期 import)
const sorted = Object.fromEntries(
  Object.keys(result).sort((a, b) => a.localeCompare(b, "ja")).map((k) => [k, result[k]])
);
const body = [
  "/**",
  " * sapa-details-auto.js — 自動生成 (scripts/enrich-from-wikipedia.mjs)",
  " *",
  " * Wikipedia の各 SA/PA 記事から駐車台数(大型/小型)を抽出した自動データ。",
  " * 編集はせず、必要なら scripts/enrich-from-wikipedia.mjs を再実行する。",
  " * 手動の上書きは src/sapa-details.js に書く (こちらが優先)。",
  " *",
  " * 出典: Wikipedia 日本語版 (CC BY-SA 4.0)",
  " */",
  "export const SAPA_DETAILS_AUTO = " + JSON.stringify(sorted, null, 2) + ";",
  "",
].join("\n");
await writeFile(OUT, body, "utf8");
console.log(`書き出し完了: ${OUT}`);
