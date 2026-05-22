import React, { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { SAPA_DETAILS, normalizeName } from "./sapa-details.js";
import { SAPA_DETAILS_AUTO } from "./sapa-details-auto.js";

/**
 * SA Route Finder — プロトタイプ（住所検索 + 全国SA/PAデータ二層構造）
 *
 * データ構造:
 *   A層 public/sapa.json … 全国の SA/PA の位置(name/kind/road/lat/lng)。
 *                          scripts/fetch-sapa.mjs で生成。
 *   B層 src/sapa-details.js … 規模・評価・おすすめ等を名前キーで上書き。
 *   → 起動時に A を読み込み、B を合成。sapa.json が無ければ同梱サンプルで動作。
 *
 * 1) 地点入力: Nominatim でジオコーディング(住所/駅名/建物名→緯度経度)＋プリセット。
 * 2) ルート:   OSRM 無料デモから実道路形状 polyline。失敗時は内蔵コリドー。
 * 3) SA抽出:  SA とルートの最短距離を計算し、許容幅以内かつ進行区間内を到達距離順に表示。
 *
 * 注: 外部通信(Nominatim/OSRM/タイル)は claude.ai プレビューでは制限されます。
 *     ローカル(localhost)や Cloudflare Pages では正常動作します。
 */

const PRESETS = [
  { name: "京都駅",   lat: 34.985, lng: 135.758 },
  { name: "大阪駅",   lat: 34.702, lng: 135.495 },
  { name: "名古屋駅", lat: 35.170, lng: 136.882 },
  { name: "静岡駅",   lat: 34.972, lng: 138.388 },
  { name: "横浜駅",   lat: 35.466, lng: 139.622 },
  { name: "東京駅",   lat: 35.681, lng: 139.767 },
];

const CORRIDOR = [
  [34.79,135.52],[34.95,135.73],[35.02,135.93],[35.22,136.30],[35.15,136.99],
  [34.97,137.25],[34.83,137.70],[34.98,138.40],[35.13,138.78],[35.30,138.92],
  [35.45,139.39],[35.51,139.46],[35.61,139.62],
];

// A層が無いとき用のフォールバック（同梱サンプル。sapa.json があれば使われない）
const SAMPLE_SA = [
  { id: "kusatsu",  name: "草津PA",            road: "名神高速道路",   lat: 35.02, lng: 135.93, large: 40,  small: 120, rating: 4.0, features: ["フードコート", "ドッグラン"] },
  { id: "taga",     name: "多賀SA",            road: "名神高速道路",   lat: 35.22, lng: 136.30, large: 80,  small: 280, rating: 4.3, pick: true, features: ["近江牛グルメ", "ベーカリー", "大型遊具"] },
  { id: "shizugatake", name: "賤ヶ岳SA",       road: "北陸自動車道",   lat: 35.50, lng: 136.18, large: 60,  small: 150, rating: 4.1, features: ["焼鯖そうめん", "琵琶湖の眺め"] },
  { id: "okazaki",  name: "岡崎SA (NEOPASA)",  road: "新東名高速道路", lat: 34.97, lng: 137.25, large: 120, small: 250, rating: 4.2, features: ["24hフードコート", "体験施設", "EV充電"] },
  { id: "suwako",   name: "諏訪湖SA",          road: "中央自動車道",   lat: 36.05, lng: 138.10, large: 90,  small: 200, rating: 4.3, features: ["諏訪湖の絶景", "温泉"] },
  { id: "hamamatsu",name: "浜松SA",            road: "新東名高速道路", lat: 34.83, lng: 137.70, large: 120, small: 250, rating: 4.2, pick: true, features: ["うなぎ", "観覧車", "ご当地グルメ"] },
  { id: "suruga",   name: "駿河湾沼津SA",      road: "新東名高速道路", lat: 35.13, lng: 138.78, large: 169, small: 133, rating: 4.4, pick: true, features: ["駿河湾の絶景", "海鮮", "展望デッキ"] },
  { id: "ashigara", name: "足柄SA",            road: "東名高速道路",   lat: 35.30, lng: 138.92, large: 250, small: 500, rating: 4.3, pick: true, features: ["温泉", "ホテル", "24h入浴", "大型レストラン"] },
  { id: "ebina",    name: "海老名SA",          road: "東名高速道路",   lat: 35.45, lng: 139.39, large: 150, small: 450, rating: 4.4, pick: true, features: ["名物メロンパン", "大規模ショップ", "多彩なグルメ"] },
];

function sizeOf(sa) {
  // 優先1: B層の駐車台数(large+small) があればそれで厳密判定
  if (sa.large != null && sa.small != null) {
    const total = sa.large + sa.small;
    if (total >= 550) return { total, tier: 4, label: "特大", est: false };
    if (total >= 300) return { total, tier: 3, label: "大", est: false };
    if (total >= 100) return { total, tier: 2, label: "中", est: false };
    return { total, tier: 1, label: "小", est: false };
  }
  // 優先2: OSM の駐車台数(capacity) があれば推定
  if (sa.capacity != null) {
    const c = sa.capacity;
    if (c >= 400) return { total: c, tier: 4, label: "特大", est: true };
    if (c >= 200) return { total: c, tier: 3, label: "大", est: true };
    if (c >= 80) return { total: c, tier: 2, label: "中", est: true };
    return { total: c, tier: 1, label: "小", est: true };
  }
  // 優先3: 施設の充実度(amenityScore)で粗く推定
  const s = sa.amenityScore || 0;
  if (s >= 5) return { total: null, tier: 3, label: "大（推定）", est: true };
  if (s >= 3) return { total: null, tier: 2, label: "中（推定）", est: true };
  if (s >= 1) return { total: null, tier: 1, label: "小（推定）", est: true };
  return { total: null, tier: 0, label: "規模不明", est: true };
}
const TIER_HEX = { 4: "#dd9a36", 3: "#0a5c3e", 2: "#5d9a7e", 1: "#9aa89f", 0: "#c4cdc6" };

// A層(全国位置) に B層(付加情報) を名前キーで合成。
// 優先順位: A層 ← 自動B層(Wikipedia由来) ← 手動B層(sapa-details.js) ← 手動が常勝。
function mergeDetails(list) {
  return list.map((sa) => {
    const key = normalizeName(sa.name);
    const a = SAPA_DETAILS_AUTO[key];
    const d = SAPA_DETAILS[key] || SAPA_DETAILS[sa.name];
    if (!a && !d) return sa;
    return { ...sa, ...(a || {}), ...(d || {}) };
  });
}

// 進行方向の自動推定: 日本の高速は「下り=起点(東京)から離れる / 上り=東京へ近づく」。
// ルートの終点が始点より東京から遠ければ下り、近ければ上り。
const TOKYO = [35.681, 139.767];
function distTokyo([lat, lng]) {
  return Math.hypot(lat - TOKYO[0], lng - TOKYO[1]);
}
function autoDirection(route) {
  if (!route || route.length < 2) return "down";
  const start = route[0], end = route[route.length - 1];
  return distTokyo(end) > distTokyo(start) ? "down" : "up";
}

function projectKm(lat, lng, lat0, lng0) {
  const k = Math.cos((lat0 * Math.PI) / 180);
  return [(lng - lng0) * 111.32 * k, (lat - lat0) * 110.57];
}
function routeMetrics(route) {
  const [lat0, lng0] = route[0];
  const xy = route.map(([la, ln]) => projectKm(la, ln, lat0, lng0));
  const cum = [0];
  for (let i = 1; i < xy.length; i++) {
    const [ax, ay] = xy[i - 1], [bx, by] = xy[i];
    cum[i] = cum[i - 1] + Math.hypot(bx - ax, by - ay);
  }
  return { lat0, lng0, xy, cum, total: cum[cum.length - 1] };
}
function saAgainstRoute(sa, m) {
  const [px, py] = projectKm(sa.lat, sa.lng, m.lat0, m.lng0);
  let best = { dist: Infinity, arc: 0 };
  for (let i = 0; i < m.xy.length - 1; i++) {
    const [ax, ay] = m.xy[i], [bx, by] = m.xy[i + 1];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const t = L2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
    const cx = ax + t * dx, cy = ay + t * dy, d = Math.hypot(px - cx, py - cy);
    if (d < best.dist) best = { dist: d, arc: m.cum[i] + t * Math.sqrt(L2) };
  }
  return best;
}
function nearestCorridorIdx(lat, lng) {
  let bi = 0, bd = Infinity;
  CORRIDOR.forEach(([la, ln], i) => {
    const d = (la - lat) ** 2 + (ln - lng) ** 2;
    if (d < bd) { bd = d; bi = i; }
  });
  return bi;
}

// ── 地点検索（Nominatim ジオコーディング） ──
function PlaceSearch({ label, place, onSelect }) {
  const [q, setQ] = useState("");
  const [sugg, setSugg] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef(null);

  const search = useCallback(async (text) => {
    if (text.trim().length < 2) { setSugg([]); return; }
    setLoading(true); setError("");
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&accept-language=ja&countrycodes=jp&limit=5&q=${encodeURIComponent(text)}`;
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 6000);
      const res = await fetch(url, { signal: ctrl.signal, headers: { "Accept": "application/json" } });
      clearTimeout(t);
      const data = await res.json();
      setSugg(data.map((d) => ({ name: d.display_name, lat: parseFloat(d.lat), lng: parseFloat(d.lon) })));
      setOpen(true);
    } catch (e) {
      setError("住所検索が利用できません（プレビュー制限の可能性）。プリセットをお使いください。");
      setSugg([]);
    } finally { setLoading(false); }
  }, []);

  const onChange = (e) => {
    const v = e.target.value;
    setQ(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => search(v), 500);
  };

  return (
    <div className="field">
      <label>{label}</label>
      <div className="search-box">
        <div className="input-shell">
          <input
            type="text"
            placeholder="住所・駅名・建物名で検索"
            value={q}
            onChange={onChange}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (timer.current) clearTimeout(timer.current); search(q); } }}
            onFocus={() => sugg.length && setOpen(true)}
          />
          {loading && <span className="spin">…</span>}
        </div>
        {open && sugg.length > 0 && (
          <div className="sugg">
            {sugg.map((s, i) => (
              <button key={i} className="sugg-item" onClick={() => { onSelect(s); setQ(s.name.split(",")[0]); setOpen(false); }}>
                {s.name}
              </button>
            ))}
          </div>
        )}
        {error && <div className="search-error">{error}</div>}
        <div className="presets">
          {PRESETS.map((p) => (
            <button key={p.name} className={place && place.name === p.name ? "pchip pchip-on" : "pchip"}
              onClick={() => { onSelect(p); setQ(p.name); setOpen(false); setError(""); }}>{p.name}</button>
          ))}
        </div>
        {place && <div className="selected">選択中: <b>{place.name.split(",")[0]}</b></div>}
      </div>
    </div>
  );
}

function useLeaflet() {
  const [ready, setReady] = useState(!!window.L);
  useEffect(() => {
    if (window.L) { setReady(true); return; }
    const css = document.createElement("link");
    css.rel = "stylesheet"; css.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css";
    document.head.appendChild(css);
    const js = document.createElement("script");
    js.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";
    js.onload = () => setReady(true);
    document.body.appendChild(js);
  }, []);
  return ready;
}

function MapView({ origin, dest, results, routes, selectedIdx, onSelectRoute }) {
  const ready = useLeaflet();
  const elRef = useRef(null), mapRef = useRef(null), layerRef = useRef(null);
  useEffect(() => {
    if (!ready || !elRef.current || mapRef.current) return;
    const L = window.L;
    const map = L.map(elRef.current, { scrollWheelZoom: false });
    L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
      { attribution: "&copy; OpenStreetMap &copy; CARTO", maxZoom: 19 }).addTo(map);
    mapRef.current = map; layerRef.current = L.layerGroup().addTo(map);
  }, [ready]);
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const L = window.L, layer = layerRef.current;
    layer.clearLayers();
    const pin = (color, text, size) => L.divIcon({ className: "",
      html: `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${color};color:#fff;font-weight:900;font-size:${size>30?12:13}px;display:flex;align-items:center;justify-content:center;border:2.5px solid #fffdf8;box-shadow:0 3px 10px rgba(0,0,0,.45);font-family:sans-serif;">${text}</div>`,
      iconSize: [size, size], iconAnchor: [size/2, size/2] });
    // 非選択ルートは薄く・破線で。クリックで選択切替。
    (routes || []).forEach((r, i) => {
      if (i === selectedIdx) return;
      const line = L.polyline(r.coords, { color: "#0a5c3e", weight: 4, opacity: 0.32, dashArray: "6 6", interactive: true }).addTo(layer);
      if (onSelectRoute) line.on("click", () => onSelectRoute(i));
    });
    // 選択中ルートは濃く
    const sel = routes && routes[selectedIdx];
    if (sel && sel.coords.length > 1)
      L.polyline(sel.coords, { color: "#0a5c3e", weight: 5, opacity: 0.9, lineCap: "round", lineJoin: "round" }).addTo(layer);
    L.marker([origin.lat, origin.lng], { icon: pin("#16241c", "発", 36) }).addTo(layer).bindPopup(`<b>出発</b><br>${origin.name.split(",")[0]}`);
    L.marker([dest.lat, dest.lng], { icon: pin("#dd9a36", "着", 36) }).addTo(layer).bindPopup(`<b>到着</b><br>${dest.name.split(",")[0]}`);
    results.forEach((sa, i) => {
      L.marker([sa.lat, sa.lng], { icon: pin(TIER_HEX[sa.size.tier], String(i+1), 30) }).addTo(layer)
        .bindPopup(`<b>${sa.name}</b><br>${sa.road}<br>規模 ${sa.size.label}・大型${sa.large}／小型${sa.small}台<br>出発から ${sa.fromStart}km・ルートから ${sa.routeDist}km`);
    });
    const allCoords = (routes || []).flatMap((r) => r.coords);
    const all = [[origin.lat, origin.lng], [dest.lat, dest.lng], ...allCoords];
    mapRef.current.fitBounds(L.latLngBounds(all), { padding: [40, 40] });
    setTimeout(() => mapRef.current.invalidateSize(), 0);
  }, [ready, origin, dest, results, routes, selectedIdx, onSelectRoute]);
  return (
    <div className="map-card">
      <div ref={elRef} className="map" />
      {!ready && <div className="map-loading">地図を読み込み中…</div>}
      <div className="map-note">プレビューでは地図タイル/通信が制限される場合があります（実環境では表示されます）</div>
    </div>
  );
}

async function getRoutes(origin, dest) {
  const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${dest.lng},${dest.lat}?overview=full&geometries=geojson&alternatives=2`;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    const json = await res.json();
    const rs = (json.routes || []).map((r) => ({
      coords: r.geometry.coordinates.map(([ln, la]) => [la, ln]),
      distance: r.distance, // meters
      duration: r.duration, // seconds
      source: "osrm",
    })).filter((r) => r.coords.length > 1);
    if (rs.length) return rs;
  } catch (e) {}
  let i = nearestCorridorIdx(origin.lat, origin.lng), j = nearestCorridorIdx(dest.lat, dest.lng);
  let slice = CORRIDOR.slice(Math.min(i, j), Math.max(i, j) + 1).map(([la, ln]) => [la, ln]);
  if (i > j) slice.reverse();
  return [{ coords: [[origin.lat, origin.lng], ...slice, [dest.lat, dest.lng]], source: "fallback", distance: null, duration: null }];
}

function formatDuration(sec) {
  if (sec == null) return "";
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec - h * 3600) / 60);
  return h > 0 ? `${h}時間${m}分` : `${m}分`;
}

export default function App() {
  const [origin, setOrigin] = useState(PRESETS[0]); // 京都駅
  const [dest, setDest] = useState(PRESETS[5]);     // 東京駅
  const [sizeFilter, setSizeFilter] = useState("all"); // "all" | "mid" | "big"
  const [kindFilter, setKindFilter] = useState("all"); // "all" | "SA" | "PA"
  const [threshold, setThreshold] = useState(2);
  const [hideMichinoeki, setHideMichinoeki] = useState(true);
  const [dirMode, setDirMode] = useState("auto"); // "auto" | "up" | "down"
  const [routes, setRoutes] = useState(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const route = routes && routes[selectedIdx] ? routes[selectedIdx] : null;
  const [loading, setLoading] = useState(false);

  // A層(全国SA/PA)を public/sapa.json から読み込み、B層を合成。無ければサンプル。
  const [saData, setSaData] = useState(() => mergeDetails(SAMPLE_SA));
  const [dataInfo, setDataInfo] = useState({ source: "sample", count: SAMPLE_SA.length });

  useEffect(() => {
    let alive = true;
    fetch(`${import.meta.env.BASE_URL}sapa.json`)
      .then((r) => { if (!r.ok) throw new Error("no sapa.json"); return r.json(); })
      .then((list) => {
        if (!alive || !Array.isArray(list) || list.length === 0) return;
        setSaData(mergeDetails(list));
        setDataInfo({ source: "national", count: list.length });
      })
      .catch(() => { /* sapa.json 未設置 → サンプルのまま */ });
    return () => { alive = false; };
  }, []);

  const samePoint = origin && dest && origin.lat === dest.lat && origin.lng === dest.lng;

  useEffect(() => {
    if (!origin || !dest || samePoint) { setRoutes(null); return; }
    let alive = true; setLoading(true);
    getRoutes(origin, dest).then((rs) => { if (alive) { setRoutes(rs); setSelectedIdx(0); setLoading(false); } });
    return () => { alive = false; };
  }, [origin, dest, samePoint]);

  const activeDir = useMemo(
    () => (dirMode === "auto" ? autoDirection(route?.coords) : dirMode),
    [dirMode, route]
  );

  const { results, offRoute } = useMemo(() => {
    if (!route) return { results: [], offRoute: [] };
    const m = routeMetrics(route.coords);
    let pool = saData;
    if (hideMichinoeki) pool = pool.filter((sa) => !sa.isMichinoeki);
    if (kindFilter !== "all") pool = pool.filter((sa) => sa.kind === kindFilter);
    // 進行方向の出し分け: 名前に上り/下りがあるものは活性方向だけ。無いものは常に残す。
    pool = pool.filter((sa) => !sa.dir || sa.dir === activeDir);

    const scored = pool.map((sa) => {
      const { dist, arc } = saAgainstRoute(sa, m);
      return { ...sa, size: sizeOf(sa), routeDist: Math.round(dist * 10) / 10, fromStart: Math.round(arc), arc };
    });
    let onRoute = scored.filter((sa) => sa.routeDist <= threshold && sa.arc > 0.5 && sa.arc < m.total - 0.5);
    const off = scored.filter((sa) => sa.routeDist > threshold && sa.routeDist <= 40)
      .sort((a, b) => a.routeDist - b.routeDist).slice(0, 8);
    if (sizeFilter === "mid") onRoute = onRoute.filter((sa) => sa.size.tier >= 2);
    else if (sizeFilter === "big") onRoute = onRoute.filter((sa) => sa.size.tier >= 3);
    onRoute.sort((a, b) => a.arc - b.arc);
    return { results: onRoute, offRoute: off };
  }, [route, sizeFilter, kindFilter, threshold, saData, hideMichinoeki, activeDir]);

  const maxTotal = 800;

  return (
    <div className="wrap">
      <style>{styles}</style>
      <header className="hero">
        <div className="hero-tag">EXPRESSWAY · SERVICE AREA GUIDE</div>
        <h1>立ち寄る SA、迷わない。</h1>
        <p className="hero-sub">出発地と目的地を住所・駅名・建物名で検索すると、ルート沿いのサービスエリアを表示します。</p>
        <div className={dataInfo.source === "national" ? "data-pill data-pill-on" : "data-pill"}>
          {dataInfo.source === "national"
            ? `全国データ ${dataInfo.count} 件 読み込み済み`
            : `サンプルデータ ${dataInfo.count} 件（public/sapa.json 未設置）`}
        </div>
      </header>

      <div className="panel">
        <PlaceSearch label="現在地" place={origin} onSelect={setOrigin} />
        <div className="arrow">→</div>
        <PlaceSearch label="目的地" place={dest} onSelect={setDest} />
      </div>

      <div className="filterbar">
        <span className="filter-label">規模</span>
        <span className="seg">
          <button className={sizeFilter === "all" ? "seg-btn seg-on" : "seg-btn"} onClick={() => setSizeFilter("all")}>すべて</button>
          <button className={sizeFilter === "mid" ? "seg-btn seg-on" : "seg-btn"} onClick={() => setSizeFilter("mid")}>中以上</button>
          <button className={sizeFilter === "big" ? "seg-btn seg-on" : "seg-btn"} onClick={() => setSizeFilter("big")}>大以上</button>
        </span>
        <span className="filter-label">種別</span>
        <span className="seg">
          <button className={kindFilter === "all" ? "seg-btn seg-on" : "seg-btn"} onClick={() => setKindFilter("all")}>SA+PA</button>
          <button className={kindFilter === "SA" ? "seg-btn seg-on" : "seg-btn"} onClick={() => setKindFilter("SA")}>SAのみ</button>
          <button className={kindFilter === "PA" ? "seg-btn seg-on" : "seg-btn"} onClick={() => setKindFilter("PA")}>PAのみ</button>
        </span>
        <button className={hideMichinoeki ? "chip chip-on" : "chip"} onClick={() => setHideMichinoeki((v) => !v)}>
          {hideMichinoeki ? "高速のみ" : "道の駅も表示"}
        </button>
        <span className="filter-label">方向</span>
        <span className="seg">
          <button className={dirMode === "auto" ? "seg-btn seg-on" : "seg-btn"} onClick={() => setDirMode("auto")}>自動</button>
          <button className={dirMode === "down" ? "seg-btn seg-on" : "seg-btn"} onClick={() => setDirMode("down")}>下り</button>
          <button className={dirMode === "up" ? "seg-btn seg-on" : "seg-btn"} onClick={() => setDirMode("up")}>上り</button>
        </span>
        {route && <span className="dir-now">{activeDir === "down" ? "下り方面" : "上り方面"}{dirMode === "auto" ? "（自動）" : ""}</span>}
        <span className="slider-wrap">許容幅 <b>{threshold.toFixed(1)}km</b>
          <input type="range" min="1" max="5" step="0.5" value={threshold} onChange={(e) => setThreshold(parseFloat(e.target.value))} /></span>
        {route && <span className={route.source === "osrm" ? "src src-live" : "src"}>{route.source === "osrm" ? "実ルート (OSRM)" : "簡易ルート"}</span>}
      </div>

      {samePoint ? (
        <div className="empty">出発地と目的地が同じです。別の地点を選んでください。</div>
      ) : !origin || !dest ? (
        <div className="empty">出発地と目的地を選んでください。</div>
      ) : loading ? (
        <div className="empty">ルートを計算中…</div>
      ) : (
        <>
          {routes && routes.length > 1 && (
            <div className="route-tabs">
              {(() => {
                const fastestIdx = routes.reduce((best, r, i) => r.duration != null && (routes[best].duration == null || r.duration < routes[best].duration) ? i : best, 0);
                const shortestIdx = routes.reduce((best, r, i) => r.distance != null && (routes[best].distance == null || r.distance < routes[best].distance) ? i : best, 0);
                return routes.map((r, i) => (
                  <button key={i} className={i === selectedIdx ? "rtab rtab-on" : "rtab"} onClick={() => setSelectedIdx(i)}>
                    <span className="rtab-title">
                      ルート{i + 1}
                      {i === fastestIdx && <span className="rtab-badge">最速</span>}
                      {i === shortestIdx && i !== fastestIdx && <span className="rtab-badge">最短</span>}
                    </span>
                    {r.distance != null && (
                      <span className="rtab-meta">{(r.distance / 1000).toFixed(0)}km{r.duration != null ? ` ・ ${formatDuration(r.duration)}` : ""}</span>
                    )}
                  </button>
                ));
              })()}
            </div>
          )}
          <MapView origin={origin} dest={dest} results={results} routes={routes} selectedIdx={selectedIdx} onSelectRoute={setSelectedIdx} />
          {offRoute.length > 0 && (
            <div className="exclude">
              <b>近くにあるがルート上にない SA：</b>
              {offRoute.map((sa) => (<span className="ex-item" key={sa.id}>{sa.name}{sa.road ? `（${sa.road}・` : "（"}ルートから{sa.routeDist}km）</span>))}
              <div className="ex-hint">実ルートから {threshold.toFixed(1)}km 以上離れているため一覧からは外しています。</div>
            </div>
          )}
          {results.length === 0 ? (
            <div className="empty">{dataInfo.source === "national"
              ? "このルート沿いに該当する SA/PA が見つかりませんでした。許容幅を広げてみてください。"
              : "このルート沿いに該当する SA が見つかりませんでした（サンプルSAは東海道周辺のみ。sapa.json を設置すると全国対応になります）。"}</div>
          ) : (
            <div className="route">
              <div className="node node-start"><span className="dot dot-flag">出発</span><div className="node-label">{origin.name.split(",")[0]}</div></div>
              {results.map((sa, i) => (
                <div className="stop" key={sa.id}>
                  <div className="rail"><span className="order">{i + 1}</span></div>
                  <div className="card">
                    <div className="card-head">
                      <div>
                        <div className="sa-name">{sa.name}
                          {sa.size.tier === 4 && <span className="badge">特に大きい</span>}
                          {sa.pick && sa.size.tier < 4 && <span className="badge badge-pick">おすすめ</span>}
                        </div>
                        <div className="sa-road">{[sa.road, `ルートから ${sa.routeDist}km`].filter(Boolean).join("・")}</div>
                      </div>
                      <div className="dist"><span className="dist-num">{sa.fromStart}</span><span className="dist-unit">km</span></div>
                    </div>
                    <div className="size-row">
                      <span className="tier" style={{ background: TIER_HEX[sa.size.tier] }}>規模 {sa.size.label}</span>
                      {sa.size.total != null && (
                        <>
                          <div className="bar"><div className="bar-fill" style={{ width: `${Math.min(100, (sa.size.total / maxTotal) * 100)}%`, background: TIER_HEX[sa.size.tier] }} /></div>
                          <span className="cap">大型{sa.large}／小型{sa.small}台</span>
                        </>
                      )}
                    </div>
                    {(sa.features || sa.rating != null) && (
                      <div className="feat-row">
                        {(sa.features || []).map((f) => <span className="feat" key={f}>{f}</span>)}
                        {sa.rating != null && <span className="rating">★ {sa.rating.toFixed(1)}</span>}
                      </div>
                    )}
                  </div>
                </div>
              ))}
              <div className="node node-goal"><span className="dot dot-goal">到着</span><div className="node-label">{dest.name.split(",")[0]}</div></div>
            </div>
          )}
        </>
      )}

      <footer className="note">
        ※ サンプルデータによるプロトタイプです。住所検索は Nominatim、ルートは OSRM 無料デモ（いずれも失敗時はプリセット＋簡易ルート）、地図は Leaflet+CARTO。実運用では位置・駐車台数を国土数値情報＋施設データ、評価・写真とジオコーディング/ルーティングを各サービスに差し替えます。
      </footer>
    </div>
  );
}

const styles = `
@import url('https://fonts.googleapis.com/css2?family=DM+Serif+Display&family=Zen+Kaku+Gothic+New:wght@400;500;700;900&display=swap');
:root{--paper:#f4f1ea;--card:#fffdf8;--ink:#16241c;--ink-soft:#475a4f;--ink-faint:#9aa89f;--green:#0a5c3e;--green-soft:#5d9a7e;--amber:#dd9a36;--line:#dfd9cb;}
*{box-sizing:border-box;}
.wrap{font-family:'Zen Kaku Gothic New',-apple-system,sans-serif;background:radial-gradient(120% 80% at 100% 0%, #eef3ee 0%, transparent 55%), var(--paper);color:var(--ink);padding:36px clamp(18px,5vw,56px) 56px;min-height:100%;}
.hero{margin-bottom:26px;}
.hero-tag{font-size:11px;letter-spacing:.28em;color:var(--green);font-weight:700;margin-bottom:10px;}
.hero h1{font-family:'DM Serif Display','Zen Kaku Gothic New',serif;font-size:clamp(30px,5.5vw,46px);line-height:1.08;margin:0 0 12px;font-weight:400;}
.hero-sub{margin:0;color:var(--ink-soft);font-size:15px;max-width:42em;line-height:1.7;}
.data-pill{display:inline-block;margin-top:12px;font-size:12px;font-weight:800;color:var(--ink-soft);background:var(--paper);border:1px solid var(--line);border-radius:999px;padding:5px 13px;}
.data-pill-on{color:#fff;background:var(--green);border-color:var(--green);}
.panel{display:flex;align-items:flex-start;gap:14px;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:20px;box-shadow:0 18px 40px -28px rgba(16,40,28,.4);}
.field{display:flex;flex-direction:column;gap:7px;flex:1;min-width:240px;}
.field label{font-size:12px;font-weight:700;color:var(--ink-soft);letter-spacing:.08em;}
.search-box{position:relative;}
.input-shell{position:relative;}
input[type=text]{width:100%;background:var(--paper);border:1px solid var(--line);border-radius:11px;padding:12px 36px 12px 14px;font-size:15px;font-weight:600;color:var(--ink);font-family:inherit;}
input[type=text]:focus{outline:2px solid var(--green);outline-offset:1px;}
.spin{position:absolute;right:13px;top:50%;transform:translateY(-50%);color:var(--green);font-weight:900;}
.sugg{position:absolute;z-index:600;top:46px;left:0;right:0;background:var(--card);border:1px solid var(--line);border-radius:12px;box-shadow:0 18px 40px -20px rgba(16,40,28,.5);overflow:hidden;}
.sugg-item{display:block;width:100%;text-align:left;background:none;border:none;border-bottom:1px solid var(--line);padding:10px 13px;font-size:13px;color:var(--ink);font-family:inherit;cursor:pointer;line-height:1.4;}
.sugg-item:last-child{border-bottom:none;}
.sugg-item:hover{background:#eef3ee;}
.search-error{font-size:11.5px;color:#9a5a2f;margin-top:5px;line-height:1.5;}
.presets{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px;}
.pchip{background:transparent;border:1px solid var(--line);border-radius:999px;padding:5px 11px;font-size:12px;font-weight:700;color:var(--ink-soft);font-family:inherit;cursor:pointer;transition:.15s;}
.pchip:hover{border-color:var(--green-soft);}
.pchip-on{background:var(--green);color:#fff;border-color:var(--green);}
.selected{font-size:12px;color:var(--ink-soft);margin-top:8px;}
.selected b{color:var(--green);}
.arrow{font-size:22px;color:var(--green-soft);padding-top:30px;font-weight:700;}
.filterbar{display:flex;align-items:center;gap:12px;margin:24px 2px 18px;flex-wrap:wrap;}
.filter-label{font-size:12px;font-weight:700;color:var(--ink-soft);letter-spacing:.08em;}
.chip{background:transparent;border:1px solid var(--line);border-radius:999px;padding:7px 16px;font-size:13px;font-weight:700;color:var(--ink-soft);font-family:inherit;cursor:pointer;transition:.15s;}
.chip:hover{border-color:var(--green-soft);}
.chip-on{background:var(--green);color:#fff;border-color:var(--green);}
.slider-wrap{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:700;color:var(--ink-soft);}
.seg{display:inline-flex;border:1px solid var(--line);border-radius:999px;overflow:hidden;}
.seg-btn{background:transparent;border:none;padding:7px 13px;font-size:12px;font-weight:800;color:var(--ink-soft);font-family:inherit;cursor:pointer;border-right:1px solid var(--line);}
.seg-btn:last-child{border-right:none;}
.seg-btn.seg-on{background:var(--green);color:#fff;}
.dir-now{font-size:12px;font-weight:800;color:var(--green);}
.slider-wrap b{color:var(--green);}
.slider-wrap input{accent-color:var(--green);width:120px;}
.src{margin-left:auto;font-size:12px;font-weight:800;color:var(--ink-soft);background:var(--paper);border:1px solid var(--line);border-radius:999px;padding:5px 12px;}
.src-live{color:#fff;background:var(--green);border-color:var(--green);}
.route-tabs{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px;}
.rtab{display:flex;flex-direction:column;align-items:flex-start;gap:3px;background:var(--card);border:1.5px solid var(--line);border-radius:14px;padding:9px 16px;cursor:pointer;font-family:inherit;color:var(--ink);min-width:130px;transition:.15s;}
.rtab:hover{border-color:var(--green-soft);}
.rtab-on{background:var(--green);color:#fff;border-color:var(--green);box-shadow:0 8px 22px -14px rgba(10,92,62,.6);}
.rtab-title{font-weight:900;font-size:13px;display:flex;align-items:center;gap:6px;}
.rtab-badge{background:var(--amber);color:#3a2607;font-size:10px;font-weight:900;padding:2px 7px;border-radius:999px;letter-spacing:.04em;}
.rtab-on .rtab-badge{background:#fff;color:var(--green);}
.rtab-meta{font-size:12px;font-weight:700;opacity:.85;}
.map-card{position:relative;border-radius:16px;overflow:hidden;border:1px solid var(--line);box-shadow:0 16px 38px -28px rgba(16,40,28,.5);margin-bottom:20px;}
.map{height:380px;width:100%;}
.leaflet-container{background:repeating-linear-gradient(0deg, rgba(93,154,126,.10) 0 1px, transparent 1px 38px),repeating-linear-gradient(90deg, rgba(93,154,126,.10) 0 1px, transparent 1px 38px),radial-gradient(140% 120% at 70% 30%, #eef3ee 0%, #e6ece6 45%, #dde6dd 100%);font-family:'Zen Kaku Gothic New',sans-serif;}
.map-note{position:absolute;top:10px;right:10px;z-index:500;background:rgba(255,253,248,.92);border:1px solid var(--line);border-radius:8px;padding:5px 10px;font-size:11px;font-weight:700;color:var(--ink-soft);max-width:60%;line-height:1.4;}
.map-loading{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--ink-soft);font-weight:700;font-size:14px;}
.exclude{background:#fbf4e8;border:1px solid #ecdcc0;border-radius:13px;padding:13px 16px;margin-bottom:22px;font-size:13px;color:#6b4e1f;line-height:1.8;}
.ex-item{display:inline-block;background:#fff;border:1px solid #ecdcc0;border-radius:8px;padding:2px 9px;margin:0 6px 4px 0;font-weight:700;}
.ex-hint{font-size:12px;color:#9a7a3e;margin-top:4px;}
.empty{background:var(--card);border:1px dashed var(--line);border-radius:14px;padding:34px;text-align:center;color:var(--ink-soft);}
.route{position:relative;padding-left:6px;}
.node{display:flex;align-items:center;gap:14px;padding:6px 0;}
.dot{display:inline-flex;align-items:center;justify-content:center;width:54px;height:54px;border-radius:50%;font-size:12px;font-weight:900;color:#fff;flex:0 0 auto;box-shadow:0 6px 16px -8px rgba(0,0,0,.5);}
.dot-flag{background:var(--ink);}.dot-goal{background:var(--amber);}
.node-label{font-size:18px;font-weight:900;}
.stop{display:flex;gap:14px;position:relative;}
.rail{width:54px;flex:0 0 auto;display:flex;justify-content:center;position:relative;}
.rail::before{content:"";position:absolute;top:-14px;bottom:-14px;left:50%;width:3px;transform:translateX(-50%);background:repeating-linear-gradient(var(--green-soft) 0 8px, transparent 8px 16px);}
.order{position:relative;z-index:1;align-self:center;width:34px;height:34px;border-radius:50%;background:var(--card);border:2.5px solid var(--green);color:var(--green);font-weight:900;font-size:15px;display:flex;align-items:center;justify-content:center;}
.card{flex:1;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px 18px;margin:9px 0;box-shadow:0 14px 34px -26px rgba(16,40,28,.5);}
.card-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;}
.sa-name{font-size:18px;font-weight:900;line-height:1.3;}
.badge{display:inline-block;margin-left:8px;vertical-align:middle;background:var(--amber);color:#3a2607;font-size:11px;font-weight:900;padding:3px 9px;border-radius:999px;letter-spacing:.04em;}
.badge-pick{background:#e7efe9;color:var(--green);}
.sa-road{font-size:13px;color:var(--ink-soft);margin-top:3px;font-weight:500;}
.dist{display:flex;align-items:baseline;gap:3px;flex:0 0 auto;color:var(--green);}
.dist-num{font-family:'DM Serif Display',serif;font-size:26px;line-height:1;}
.dist-unit{font-size:12px;font-weight:700;}
.size-row{display:flex;align-items:center;gap:10px;margin:13px 0 11px;flex-wrap:wrap;}
.tier{color:#fff;font-size:12px;font-weight:900;padding:4px 11px;border-radius:8px;letter-spacing:.05em;}
.bar{flex:1;min-width:90px;height:8px;background:#ede8dc;border-radius:999px;overflow:hidden;}
.bar-fill{height:100%;border-radius:999px;}
.cap{font-size:12px;color:var(--ink-soft);font-weight:700;white-space:nowrap;}
.feat-row{display:flex;gap:7px;flex-wrap:wrap;align-items:center;}
.feat{background:var(--paper);border:1px solid var(--line);border-radius:8px;padding:4px 10px;font-size:12px;font-weight:700;color:var(--ink-soft);}
.rating{margin-left:auto;color:var(--amber);font-weight:900;font-size:14px;}
.note{margin-top:30px;font-size:12px;color:var(--ink-faint);line-height:1.7;border-top:1px solid var(--line);padding-top:16px;}
`;
