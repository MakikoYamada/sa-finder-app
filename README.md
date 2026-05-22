# SA Route Finder（プロトタイプ）

出発地・目的地を住所/駅名/建物名で検索し、ルート沿いのサービスエリアを
規模・距離つきで表示する React + Vite アプリ。

## データは二層構造

- **A層（全国の位置データ）** `public/sapa.json`
  全国の SA/PA の name / kind / road / lat / lng。
  → `npm run fetch-sapa` で生成（OpenStreetMap から取得）。
- **B層（付加情報）** `src/sapa-details.js`
  規模(駐車台数)・評価・おすすめ・特徴を「名前」キーで A層に上書き。
  充実させたい SA をここに少しずつ足していく。

`public/sapa.json` が無い間は、同梱のサンプル9件で動作する。
画面ヘッダーのバッジで「全国データ N件」か「サンプルデータ」かを表示。

## セットアップ

```bash
npm install
npm run dev          # http://localhost:5173
```

## 全国 SA/PA を取り込む（A層の生成）

```bash
npm run fetch-sapa   # public/sapa.json を生成（要ネット接続・Node18+）
```

実行すると OpenStreetMap (Overpass API) から全国の SA/PA を取得し
`public/sapa.json` に書き出す。ダウンロード作業は不要。
生成後にブラウザを再読込すれば全国対応になり、福井・広島・北海道
などどのルートでも SA/PA が表示される。

※ Overpass が混雑して失敗する場合は時間をおいて再実行。
   スクリプトは複数ミラーを自動で順に試す。

### `npm run fetch-sapa` が失敗するとき（406/429/403 など）

CLI からの Overpass アクセスがミラー側の制限で全滅することがある。
その場合はブラウザ経由の取得に切り替える（こちらの方が制限に強い）:

1. https://overpass-turbo.eu/ を開く
2. エディタに貼って実行(Run):

   ```
   [out:json][timeout:180];
   (
     nwr["highway"="services"](24,122,46,154);
     nwr["highway"="rest_area"](24,122,46,154);
   );
   out center tags;
   ```

3. Export → データ(GeoJSON) でダウンロード
4. ファイルを `sa-finder/export.geojson` として置く
5. 変換:

   ```bash
   npm run convert-geojson export.geojson
   ```

   → `public/sapa.json` が生成される。あとは `npm run dev` で全国対応。

## 表示の絞り込み

- **高速のみ / 道の駅も表示**: OSM には道の駅や一般道の休憩所も含まれるため、
  既定では「道の駅」を隠して高速本線の SA/PA だけ表示する。
- **進行方向（自動/下り/上り）**: 上り下りで施設が分かれる SA/PA を出し分ける。
  「自動」は東京を起点に進行方向を推定（東京から離れる＝下り）。外れたら下り/上りを手動選択。
  名前に方向が無い SA/PA は常に表示。
- **大きい SA だけ**: 規模 大 以上に絞る。
- **規模の出どころ**: B層の駐車台数があれば確定表示。無ければ OSM の capacity、
  さらに無ければ施設数から「（推定）」として粗く表示する。

`src/sapa-details.js` の `SAPA_DETAILS` に追記:

```js
"南条SA": { large: 90, small: 210, rating: 4.2, pick: true,
            features: ["越前おろしそば", "ベーカリー"] },
```

キーは SA/PA 名。`(NEOPASA)` や「上り/下り」は自動で吸収される。
台数を入れた SA だけ規模バーと「特に大きい/おすすめ」バッジが付く。
未登録の SA/PA は「規模不明」として位置のみ表示される。

## ビルド / デプロイ

```bash
npm run build        # dist/ を生成
npm run preview
```

Cloudflare Pages: ビルド `npm run build` / 出力 `dist`。
`public/sapa.json` はビルドに含まれるのでそのまま配信される。

## 外部サービス（すべてキー不要・無料）

- 地図: Leaflet + CARTO/OpenStreetMap タイル
- 住所検索: Nominatim (OpenStreetMap)
- ルート: OSRM 無料デモサーバ
- SA/PA データ: Overpass API (OpenStreetMap) © OpenStreetMap contributors (ODbL)

※ claude.ai のプレビュー内ではこれら外部通信がブロックされるため、
  住所検索・地図・ルートは表示されない。localhost / Cloudflare Pages では動作する。

## 本番化メモ

- Nominatim / OSRM デモ・Overpass は本番非推奨（レート制限・無保証）。
  本番は Google Geocoding/Places・Routes API や自前サーバへ置き換える。
- 距離判定ロジック(saAgainstRoute)はルート座標さえ渡せば流用可能。
- OSM 由来データは網羅性にムラがあるため、重要 SA は B層で補正していく。
