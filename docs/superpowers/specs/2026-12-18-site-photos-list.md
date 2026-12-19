# 写真の一覧（公開サイト。2026-12-19）

- 設計書: `2026-12-18-site-photos-design.md`（5 節の写真の決まり・6 節の場面・10 節の承認）。
- **承認はページのまとまりごと**に取る（設計書 10 節の 3）。この節（トップ）の行に印が付いたら、Task 10B が選んだ候補を配信用の WebP にして画面に置く。
  ほかのページの節は、Task 11〜13 で足す。
- 承認のしかた: 「承認」の列の `[ ]` を `[x]` にする。別の候補にしたいときは「候補」の番号を書き換えるか、キーを挙げて指示する。alt を直したいときは、その行の alt を書き換える。
- 画像: 候補は `frontend/verdant-virgo/assets-original/generated/<キー>-<番号>.png`（追跡しない原本。1536×1024）。
  見比べる一覧は同じフォルダの `_sheet-trial.png`（困りごと・約束・相談）と `_sheet-rest.png`（理念・解決できる理由・スキーム・サービス）。左が候補 1、右が候補 2。
- 承認の後に置く場所: `frontend/verdant-virgo/src/modules/media/assets/<キー>.webp`（長辺 2000px。`generate-photos.mjs --select`）。
- 生成の指示: `frontend/verdant-virgo/src/modules/media/prompts/_common.md` と `<キー>.md`。モデルは `gpt-image-2.6-sunburst`（high・1536×1024）。
- alt は写っているものを短く書く。実在の事業所・利用者・お客さまだと読める言葉は使わない（設計書 7 節）。

## トップ（`/`）

**承認 2026-12-19 08:33（ユーザー「承認します」。7 行とも下の候補のまま）。**

写真の側は、章の頭の文の列の反対の側（左右の印は写真の側）。困りごと・約束・相談の 3 枚は、2026-12-19 の試し刷りでユーザーが「良い感じ」とした（選びも下書きのまま）。

| 承認 | キー | 章 | 明るさ・写真の側 | 候補 | 画像 | alt | 選んだ理由 |
|---|---|---|---|---|---|---|---|
| [x] | `topProblems` | 02 困りごと | night・右 | 1 | `assets-original/generated/topProblems-1.png` | 夜の事務所の机に積まれた書類の束と、明かりの残るノートパソコン。書類に手を置く人の手元 | 紙の山とパソコンが右に寄り、左の 40% が暗い窓と壁で空いている。2 は紙の山が中央まで来る（試し刷りで確認済み） |
| [x] | `topPhilosophy` | 03 理念 | deep・左 | 2 | `assets-original/generated/topPhilosophy-2.png` | 夜の窓辺の作業台で、卓上の明かりが開いた手帳とペンを照らしている。椅子の背には上着が掛かっている | 明かりと手帳が左の 3 分の 1 に収まり、右の半分が紺の暗い壁で空いている。1 は机の明かりが右へ広がる |
| [x] | `topPromises` | 04 約束 | dawn・右 | 1 | `assets-original/generated/topPromises-1.png` | 夜明けの光が入る作業場で、職員の話を聞いている人の後ろ姿 | 聞く人と話す職員の手だけで場面が分かり、左が夜明けの窓と壁で空いている（試し刷りで確認済み） |
| [x] | `topReasons` | 05 解決できる理由 | morning・左 | 1 | `assets-original/generated/topReasons-1.png` | 朝の光の入る事務所で、ホワイトボードに四角と矢印で流れ図を書いている手 | ボードが左の 37% までで終わり、右は斜めの光の当たる壁と窓で空いている。2 はボードが画面の 70% まで来る。図に読める言葉は無い |
| [x] | `topScheme` | 06 スキーム | morning・右 | 2 | `assets-original/generated/topScheme-2.png` | 介護の現場の明るい部屋で、職員がタブレットに記録を付けている。奥には車いすと窓 | 職員とタブレットが右の 3 分の 1 にあり、左は窓・壁・机の面で空いている。1 は車いすと奥の人が左の 30〜60% にかかる。顔は耳と髪の後ろだけ |
| [x] | `topServices` | 08 サービス | day・左 | 1 | `assets-original/generated/topServices-1.png` | 店の奥の木の机で、電卓と帳面の横、スマートフォンで在庫を確かめる手元 | 手元と電卓が左の 3 分の 1 にあり、右はぼけた店の奥と壁で空いている。2 は右に棚が詰まって面が騒がしい。電卓のキーに文字は無い |
| [x] | `topConsult` | 10 相談 | day・右 | 2 | `assets-original/generated/topConsult-2.png` | 昼の光の入る打ち合わせの机に湯のみが 2 つ。2 人の手元と、ノートに書き込む手 | 左の 40% が窓・壁・机で空いている。1 は湯のみが左の 25〜35% にかかる（試し刷りで確認済み） |

- 7 枚とも、読める文字・看板・ロゴ・はっきりした顔は無い（Task 10B の報告に候補ごとの確認を残した）。
- 今の `workOfficeWheelchair`（トップの理念の章の写真）は外す。使っていたのはトップだけなので、`photos.ts`・`assets/`・`site-content/top.ts` の `hero.photo` からも Task 10B で外す。

## サービス一覧・サービス詳細・料金（`/services/`・`/services/<slug>/`・`/pricing/`。Task 11）

**承認 2026-12-19 19:58（ユーザー。8 行は下の候補のまま）。`svcDevelopment` は、2 つの候補とも子どもに見えるため、場面の指示に「成人の職員 2 人」を足して作り直し（一覧 `_sheet-t11-dev.png`）、承認 2026-12-19 20:02（候補 1）。**

見比べる一覧: `frontend/verdant-virgo/assets-original/generated/_sheet-t11.png`（1 行に 1 場面。左が候補 1、右が候補 2。上から servicesIndex・svcEnvSetup・svcDevelopment・svcConsulting・svcPartnership・galleryWelfare・galleryCare・galleryEducation・pricingDesk）。

置く場所（下書き）: 一覧の写真は章 01「サービス」の頭。詳細 4 本の写真は章「プラン」の頭（業務提携は章 01 が「提携する事業」のギャラリーなので章 02）で、今の「向いている方」の横の 4:3 の角丸の写真を置き換える。左右は 4 本で交互（環境構築 右・受託開発 左・コンサル 右・業務提携 左）。料金は章 01「料金」の頭。
ギャラリーの 3 枚は業務提携の MorphGallery（4:3、md 以上 3:2 の枠。BleedPhoto ではない）の写真だけを替える。ラベル（福祉〈障がい福祉・就労支援〉・介護・教育〈児童・放課後の支援〉）は変えない。CLI に「中央」が無いので右を空ける指示で作り、枠の中で被写体が中央寄りに見える方を選んだ。

| 承認 | キー | ページ・章 | 明るさ・写真の側 | 候補 | 画像 | alt | 選んだ理由 |
|---|---|---|---|---|---|---|---|
| [x] | `servicesIndex` | `/services/` 01 サービス | morning・右 | 2 | `assets-original/generated/servicesIndex-2.png` | 朝の光の差す木の机を真上から見た様子。閉じたノートパソコン、流れ図の紙、色の違う付箋、開いた手帳とペンが並ぶ | 道具が右の 3 分の 1 にまとまり、左の半分が光と影の机の面で空いている。1 は道具が中央に並ぶ |
| [x] | `svcEnvSetup` | `/services/environment-setup/` 01 プラン | morning・右 | 2 | `assets-original/generated/svcEnvSetup-2.png` | 朝の光の入る窓辺の机で、ノートパソコンに向かって作業する人の手元。横に湯のみと紙の束 | 人とパソコンが右の 3 分の 1 にあり、左の 60% が光の当たる壁で空いている。1 は被写体が中央から右へ広がる |
| [x] | `svcDevelopment` | `/services/development/` 01 プラン | morning・左 | 1（作り直し） | `assets-original/generated/svcDevelopment-1.png`（一覧 `_sheet-t11-dev.png`） | 朝の光の入る事務室の机で、大人の職員 2 人が 1 台のノートパソコンの画面を一緒に見ている後ろ姿。1 人が画面を指さしている | 1 回目の 2 枚は前の人が子どもに見えた（2026-12-19 19:58 のユーザーの判断）ので、指示に成人の職員 2 人・大人の仕事着を足して作り直した。2 人とも大人の体格と仕事着。2 人が左の 3 分の 1 に収まり、右の 55% が光の当たる壁と机で空く。顔は耳と頬の端だけ。2 は男性の横顔（眼鏡の端・頬）が 1 より見え、2 人が画面の 60% まで来る |
| [x] | `svcConsulting` | `/services/consulting/` 01 プラン | morning・右 | 2 | `assets-original/generated/svcConsulting-2.png` | 朝の光の入る打ち合わせの部屋で、ホワイトボードに貼った付箋を 2 人で並べ替えている後ろ姿 | 2 人とボードが右の 3 分の 1 にあり、左は窓と光の当たる壁で空いている。1 は 2 人が中央から右に広がる |
| [x] | `svcPartnership` | `/services/partnership/` 02 プラン | morning・左 | 1 | `assets-original/generated/svcPartnership-1.png` | 明るい部屋の机で、記録のバインダーに書き込む手と、それに添える手。奥にタブレット | 手元が左の 3 分の 1 にあり、右の 60% が光の当たる机と壁で空いている。2 は手元が中央まで来る |
| [x] | `galleryWelfare` | `/services/partnership/` 01 提携する事業（ギャラリー） | morning・右 | 1 | `assets-original/generated/galleryWelfare-1.png` | 作業場の長い作業台で、何人かが小さな部品を袋に詰め、箱に収めている手元 | 4:3・3:2 の枠で手元と箱が中央近くに入る。2 は手が右端に寄り、枠で切れる |
| [x] | `galleryCare` | `/services/partnership/` 01 提携する事業（ギャラリー） | morning・右 | 1 | `assets-original/generated/galleryCare-1.png` | 明るい談話室の机で、折り紙を折る高齢の方の手と、手伝う職員の手。机に色鉛筆と絵合わせのカード、湯のみ | 手元・折り紙・色鉛筆が中央近くに入る。奥の人は後ろ姿。2 は奥の人が横顔に近く、手元が右端に寄る |
| [x] | `galleryEducation` | `/services/partnership/` 01 提携する事業（ギャラリー） | morning・右 | 1 | `assets-original/generated/galleryEducation-1.png` | 低い机で、子どもの小さな手が木の積み木を積み、大人の手がそばで見守っている。形合わせのパズル、ビーズ、絵本 | 積み木と手元が中央近くに入る。写るのは手と袖だけ。絵本の表紙は絵だけで文字は無い。2 は手元が右端に寄る |
| [x] | `pricingDesk` | `/pricing/` 01 料金 | day・左 | 1 | `assets-original/generated/pricingDesk-1.png` | 昼の光の入る事務所の木の机で、電卓と湯のみの横、見積もりの紙にペンで書き込む手元 | 手元と電卓が左の 3 分の 1 にあり、右の 55% が壁と机で空いている。2 は手元が中央に来る。紙の文字はぼけて読めず、電卓のキーと表示に文字は無い |

- 承認の後、使わなくなる写真（どれも `site-content/services.ts` だけが使う。Task 11 で `photos.ts`・`assets/` から外す）: `techSmartwatch`（環境構築）・`techSmartglasses`（受託開発）・`techVr`（コンサル）・`careHands`（業務提携のヒーロー）・`welfareWorkSupport`・`careRecreation`・`educationChildren`（ギャラリー）。

## 会社概要・無料相談・ブログ一覧（`/about/`・`/contact/`・`/blog/`。Task 13）

**承認 2026-12-20 02:13（ユーザー。3 行とも下の候補・置き場所のまま）。** 見比べる一覧: `frontend/verdant-virgo/assets-original/generated/_sheet-t13.png`（1 行に 1 場面。左が候補 1、右が候補 2。上から aboutHero・contactOnline・blogIndex）。

置く場所（下書き）: 3 枚とも章の頭（文の列 7/12 の反対の側に写真 5/12 ＋画面の端までのはみ出し。BleedPhoto）。
会社概要は最初の章の頭で、今の運営方針の見出しの右の 4:3 の写真（`workRemoteWheelchair`）を置き換える。代表の写真（`member-kamegin`）は今のまま。
無料相談はフォームの後の「ご契約の前に、現場に伺います」の章の頭（冒頭の帯の最初の画面には h1 と最初の入力欄を入れるため、写真は最初の画面に置かない）。
ブログ一覧は記事の一覧の章の頭（文の列は右、写真は左）。記事のアイキャッチ（Strapi）と完了画面（3D の茶の間）には足さない。

| 承認 | キー | ページ・章 | 明るさ・写真の側 | 候補 | 画像 | alt | 選んだ理由 |
|---|---|---|---|---|---|---|---|
| [x] | `aboutHero` | `/about/` 最初の章 | morning・右 | 1 | `assets-original/generated/aboutHero-1.png` | 朝の光の入る事務所の窓辺。窓の外に街並みが広がり、机には閉じたノートパソコンと開いた手帳。湯のみを手に街を眺める人の後ろ姿 | 人は右端の後ろ姿だけで、左の 55% が朝の空と街並みの明るい窓で空いている。机の面にも光が落ちる。2 は窓に網が入り、街が近く建物の壁で面が騒がしい。どちらも看板・文字・名所の建物は無い |
| [x] | `contactOnline` | `/contact/` 現場に伺う章 | morning・右 | 2 | `assets-original/generated/contactOnline-2.png` | 朝の光の入る事務所の机で、ノートパソコンを前にノートに書き留める人の手元。横に湯気の立つ湯のみと紙の資料 | 人とパソコンが右の 3 分の 1 にあり、左の 40% が光の当たる無地の壁で空いている。画面はぼけた光だけで顔も文字も映らない。顔は頬と眼鏡のつるの端だけ。1 は左に窓と木があり、奥に鉢植えと棚が入って面が騒がしい（顔は耳と髪で、1 の方が見えない） |
| [x] | `blogIndex` | `/blog/` 記事の一覧の章 | morning・左 | 1 | `assets-original/generated/blogIndex-1.png` | 本棚の前の木の机で、開いたノートに書き込む人の手元。机には付箋と湯のみ、奥に朝の光の当たる壁と窓 | 人と本棚が左の 3 分の 1 にあり、右の 55% が光の当たる壁と窓で空いている。本の背の文字は読めない。2 はノートパソコンの画面の下の縁に小さな印（ロゴに見える）がある |

- 6 枚とも、看板・社名・読める文字は無い（本の背・紙・画面はぼけて読めない）。顔は後ろ姿か、頬・耳の端まで。
- 承認の後に使わなくなる写真: `workRemoteWheelchair`（会社概要の運営方針の横の 4:3。`site-content/about.ts` の `hero.photo` だけが使う）。Task 13 で `photos.ts`・`assets/` から外す。
