/**
 * sapa-details.js  —  B層（付加情報）
 *
 * A層(public/sapa.json = 全国の位置データ)に対して、
 * 「規模・評価・特徴・おすすめ」を名前キーで上書き・追加する。
 *
 * ここに無い SA/PA は A層の情報だけで表示される(位置のみ)。
 * 充実させたい SA を少しずつここに足していけばよい。
 *
 * large/small: 駐車場の大型車/小型車 収容台数（規模スコアの根拠）
 *   ※ 公式の正確な総台数が公開されていない SA も多いため、規模感を示す
 *      代表値（推定を含む）。順位付けの目安として使う想定。
 * rating:      評価(5点満点)  pick: おすすめフラグ
 * features:    特徴タグ
 */
export const SAPA_DETAILS = {
  "草津PA": { large: 40, small: 120, rating: 4.0, features: ["フードコート", "ドッグラン"] },
  "多賀SA": { large: 80, small: 280, rating: 4.3, pick: true, features: ["近江牛グルメ", "ベーカリー", "大型遊具"] },
  "岡崎SA": { large: 120, small: 250, rating: 4.2, features: ["24hフードコート", "体験施設", "EV充電"] },
  "浜松SA": { large: 120, small: 250, rating: 4.2, pick: true, features: ["うなぎ", "観覧車", "ご当地グルメ"] },
  "駿河湾沼津SA": { large: 169, small: 133, rating: 4.4, pick: true, features: ["駿河湾の絶景", "海鮮", "展望デッキ"] },
  "足柄SA": { large: 250, small: 500, rating: 4.3, pick: true, features: ["温泉", "ホテル", "24h入浴", "大型レストラン"] },
  "海老名SA": { large: 150, small: 450, rating: 4.4, pick: true, features: ["名物メロンパン", "大規模ショップ", "多彩なグルメ"] },
  "諏訪湖SA": { large: 90, small: 200, rating: 4.3, features: ["諏訪湖の絶景", "温泉"] },
  "賤ヶ岳SA": { large: 60, small: 150, rating: 4.1, features: ["焼鯖そうめん", "琵琶湖の眺め"] },

  // ── 山陽自動車道 (E2) 兵庫〜山口。台数は規模感を示す代表値(推定含む) ──
  // SA（規模大きめ・グルメ/土産充実）
  "三木SA": { large: 120, small: 300, rating: 4.3, pick: true, features: ["山陽道最大級", "スタバ", "タコ飯", "ドッグラン", "ベーカリー"] },
  "龍野西SA": { large: 110, small: 280, rating: 4.2, pick: true, features: ["揖保乃糸", "卵かけご飯", "一般道から利用可", "ベビールーム"] },
  "吉備SA": { large: 90, small: 220, rating: 4.0, features: ["岡山グルメ", "きびだんご", "フードコート"] },
  "福山SA": { large: 100, small: 240, rating: 4.2, pick: true, features: ["パヴァリエ(複合商業)", "備後グルメ", "土産充実"] },
  "宮島SA": { large: 90, small: 230, rating: 4.3, pick: true, features: ["瀬戸内の景観", "牡蠣料理", "穴子飯", "もみじ饅頭"] },
  "下松SA": { large: 80, small: 200, rating: 4.0, features: ["星の降る町", "下松牛骨ラーメン", "12星座モニュメント"] },
  // PA（中〜小規模・休憩向き。一部グルメあり）
  "淡河PA": { large: 40, small: 90, rating: 3.9, features: ["24h食事処", "シャワー"] },
  "権現湖PA": { large: 35, small: 90, rating: 3.8, features: ["権現湖の眺め", "軽食"] },
  "白鳥PA": { large: 25, small: 60, rating: 3.7, features: ["モテナスメニュー"] },
  "福石PA": { large: 30, small: 70, rating: 3.8, features: ["上下線グルメ", "モテナス"] },
  "瀬戸PA": { large: 30, small: 70, rating: 3.7, features: ["軽食", "売店"] },
  "道口PA": { large: 25, small: 60, rating: 3.6, features: ["休憩向き"] },
  "高坂PA": { large: 25, small: 60, rating: 3.6, features: ["休憩向き"] },
  "奥屋PA": { large: 25, small: 55, rating: 3.6, features: ["休憩向き"] },
  "沼田PA": { large: 30, small: 70, rating: 3.7, features: ["広島都市圏近く"] },
  "玖珂PA": { large: 25, small: 55, rating: 3.6, features: ["モテナス"] },

  // ── 九州自動車道 (E3) / 長崎自動車道 (E34) ──
  // 規模情報は Wikipedia 由来。九州は中以上が少なく、古賀SAだけが「中」相当。
  "古賀SA":  { large: 24, small: 179, rating: 4.0, pick: true, road: "九州自動車道",
               features: ["ドッグラン", "EV充電", "九州道屈指の規模"] },
  "鞍手PA":  { large: 27, small: 66,  rating: 3.7, road: "九州自動車道",
               features: ["スマートIC併設", "休憩向き"] },
  "緑川PA":  { large: 16, small: 21,  rating: 3.5, road: "九州自動車道",
               features: ["小規模・休憩向き"] },
  "玉名PA":  { large: 32, small: 80,  rating: 3.8, road: "九州自動車道",
               features: ["スマートIC併設"] },
  "金立SA":  { large: 18, small: 84,  rating: 3.8, road: "長崎自動車道",
               features: ["ドッグラン", "スタバ", "EV充電"] },

  // ── 四国の高速道 ──
  "入野PA":   { large: 23, small: 30, rating: 3.5, road: "高知自動車道",
                features: ["四万十エリア", "休憩向き"] },
  "府中湖PA": { large: 17, small: 37, rating: 3.6, road: "高松自動車道",
                features: ["瀬戸大橋アクセス", "休憩向き"] },
  "豊浜SA":   { large: 25, small: 71, rating: 3.7, road: "高松自動車道",
                features: ["瀬戸内エリア"] },
  "石鎚山SA": { large: 20, small: 76, rating: 3.9, pick: true, road: "松山自動車道",
                features: ["ハイウェイオアシス", "石鎚山温泉", "ドッグラン", "EV充電"] },
  "南国SA":   { large: 20, small: 63, rating: 3.7, road: "高知自動車道",
                features: ["ドッグラン", "高知グルメ"] },
};

/** 名前ゆれ吸収: A層の名前が details のキーと少し違っても拾えるように正規化 */
export function normalizeName(name) {
  return name
    .replace(/\s+/g, "")
    .replace(/[（(].*?[)）]/g, "") // 「岡崎SA (NEOPASA)」→「岡崎SA」
    .replace(/(上り|下り|上下線|上下)/g, "");
}
