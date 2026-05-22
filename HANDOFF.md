# 引き継ぎサマリ（Claude Code 用）

このファイルを最初に読んでから作業を始めてください。別セッションからの引き継ぎです。

## このアプリは何か

出発地と目的地を住所/駅名/建物名で検索すると、その**実ルート沿いにある高速道路の
SA/PA を通過順に表示**する React + Vite アプリ。各 SA/PA は規模（大型/小型駐車台数）・
おすすめ・特徴つきで出て、「大きい SA だけ」「高速のみ」「進行方向(上り/下り)」で絞れる。
目的は「旅行で高速を走るとき、どの SA に寄ると充実しているか」を知ること。

## 技術構成

- React 18 + Vite 5（JSX 単一ファイル中心）。スタイルは App.jsx 内の `<style>` に集約。
- 地図: Leaflet + CARTO/OSM タイル（CDN 動的ロード、npm の leaflet も使用）
- ジオコーディング: Nominatim (OSM) ※住所/駅名/建物名 → 緯度経度
- ルーティング: OSRM 無料デモ（失敗時は内蔵コリドーにフォールバック）
- 外部キー不要。すべて無料サービス。

## ファイル構成と役割

- `src/App.jsx` … 本体。地点検索 / ルート取得 / ルート距離判定による SA 抽出 /
  進行方向の出し分け / 規模推定 / 地図 / 一覧カード。スタイルも内包。
- `src/sapa-details.js` … **B層**。SA/PA 名をキーに規模(large/small)・rating・pick・
  features を定義。`normalizeName()` で「(上り)(下り)」「(NEOPASA)」等の表記ゆれを吸収。
- `public/sapa.json` … **A層**。全国の SA/PA 位置データ。`fetch-sapa` で生成（git管理外）。
- `scripts/fetch-sapa.mjs` … Overpass API から全国 SA/PA を取得し sapa.json を生成。
- `scripts/geojson-to-sapa.mjs` … 上記が失敗するとき用。overpass-turbo の GeoJSON を変換。
- `README.md` … セットアップ/デプロイ/データ取得の手順。

## データの二層設計（重要）

- **A層 = 位置（全国・大量）**: `public/sapa.json`。name/kind(SA|PA)/road/lat/lng に加え、
  `dir`(up|down|null, 名前から推定)、`isMichinoeki`(道の駅か)、`capacity`、`amenityScore` を持つ。
- **B層 = 付加情報（少数・手動）**: `src/sapa-details.js`。規模・評価・特徴・おすすめ。
- 起動時に A を読み込み B を名前キーで合成（`mergeDetails`）。sapa.json が無ければ
  同梱サンプル9件で動作する。

## ここまでの経緯と確定した事実（手戻り防止）

1. SA/PA データは **OpenStreetMap (Overpass API)** から取得する方針。
   日本全域 bbox(24,122,46,154) で `highway=services`/`rest_area` を取得 → 約3,470件。
2. **OSM の SA 本体ノードには駐車台数(capacity)も施設情報もほぼ無い**ことが判明済み。
   - capacity あり: 0件 / amenityScore>0: 約516件だが多くは toilets 単発、無関係ノード混入。
   - → **タグからの自動規模推定は実用にならない**と結論済み。深追いしないこと。
3. 規模は **主要 SA を B層に手動登録**する方針に決定。台数の公式総数は非公開が多いため、
   B層の large/small は「順位付けが正しくなる代表値（推定含む）」。絶対値は参考程度。
4. 道の駅が約993件混ざる → `isMichinoeki` で判定し「高速のみ」トグルで除外（既定ON）。
5. 進行方向: 幾何的な左右判定は OSM の座標粒度では不安定だったため、
   **名前の(上り)/(下り)サフィックスを主軸**に。自動推定（東京から離れる向き=下り）＋
   手動トグル(自動/下り/上り)のハイブリッド。方向名の無い SA は常に表示。
6. B層には現在 **東海道周辺9件 + 山陽道(E2)16件** を登録済み。

## 動かし方

```bash
npm install
npm run fetch-sapa     # public/sapa.json を生成（既に生成済みなら不要）
npm run dev            # http://localhost:5173
```

`fetch-sapa` が 406/429/403 で全滅する場合は README の overpass-turbo 手順へ。
（本家 overpass-api.de は 406 になるが kumi ミラーは通る実績あり）

## 残タスク / 次の候補

- B層の拡充: 普段使う路線（山陽道は完了。次は中国道・神戸淡路鳴門・名神/新名神など）。
  各 SA は NEXCO 西日本/中日本の SA 詳細ページで台数・施設を確認して追記。
- 表示磨き込み: おすすめを上位に並べる、規模アイコン調整、地図ピンと一覧の連動。
- 本番化: Nominatim/OSRM/Overpass デモは本番非推奨。Google Geocoding/Places・Routes API か
  自前サーバへ置換。Cloudflare Pages デプロイ時は Workers でキー隠蔽（過去の Apps Script と同様の発想）。
- 上り/下りで施設が別の SA（海老名等）は B層を「名前+方向」キーに拡張する余地あり。

## 作業上の注意

- スタイルは App.jsx の `styles` テンプレートリテラルに集約。CSS変数(--green等)を使用。
- localStorage 等のブラウザストレージは使わない（過去方針）。状態は React state のみ。
- B層を足すときは基本形キー（例「三木SA」）で書けば normalizeName が上り下りを吸収する。
