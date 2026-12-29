# 記事の下書きから公開・配信まで（2026-12-29 改訂）

本番の公開サイト（Astro）に記事を出すための、人の作業の手順。
設定（段階 `operate` まで）が済んだ後の**運用**の手順で、設定スクリプトは確かめない。全体の設定の順番は [`00-setup-overview.md`](00-setup-overview.md)。

- **新しい記事は、テーマの `E-13`（新規の配布物）から出る**（2026-12-29。ADR-41）。1 テーマに最大 2 本（Plugin の解説記事と、支える記事）で、周は週 2 回。承認は `E-13` の PR の 1 回だけで、キーワードと企画の承認は要らない
- **キーワードの経路（調査 → 企画 → 下書き。`weekly-*` の 3 本）は無効にした。** 動くのは手で起動したときだけで、2 節・3 節はそのときの手順
- 既にある記事の書き直し（`content_rewrite`）は、`docs/runbooks/03-manual-improvement-cycle.md` の 3.1
- **エージェントは下書きまで。公開（`publishedAt`）と配信は人が行う**（ADR-17・ADR-31）。本番の Strapi の管理画面は、オンプレの機械のブラウザから `http://127.0.0.1:1338/admin` で開く（`127.0.0.1` だけに開いている）
- 役割: `R2`（SEO ディレクター）がキーワードの採否・企画の承認・記事の公開を決める。`R4`（ライター）は取材の素材を用意する。`R1` は配信のコマンドを実行してよい（`R2` が兼ねてもよい）。役割の正本は `docs/RequirementDefinition/BA/03-roles-and-raci.md`

## 1. 1 周の流れ（週 2 回）

月曜始まりの例。木曜始まりも同じ。詳しい順番とやり直し方は [`docs/runbooks/03-manual-improvement-cycle.md`](../docs/runbooks/03-manual-improvement-cycle.md) の 2。

| いつ | 誰が | すること |
|---|---|---|
| 0 日目（月）02:30〜05:30 | 監視アプリ | 市場調査 → 観測 → テーマの `E-13` の起票 → PR |
| 0 日目の日中 | **R2** | PR を読み、`approved` に書き換えてマージし、main のチェックアウトを更新する |
| 1 日目（火）01:30 | `cycle-distributable` | Plugin の原稿と**解説記事**の下書き |
| 1 日目 02:15 | `cycle-support-article` | **支える記事**の下書き（`E-13` に `support_articles` があるときだけ） |
| 1 日目 03:00 | `article-cover` | アイキャッチ（cover）の無い下書きに、OpenAI の Images API で画像を作って結ぶ（1 回 3 枚まで）。**OpenAI の費用が出る**。月曜は動かさない |
| 1 日目の日中 | **R2** | zip と 2 本の記事を読んで OK し、**解説記事 → 支える記事の順に**公開する（4 節） |
| 2 日目（水）00:00 | `published-article-check` | 公開を見つけ、本番の値でビルドと Lighthouse を行い、周の**配信の項目**（OK 待ち）を作る |
| 2 日目の日中 | **R1 / R2** | 監視アプリで配信の項目を OK し、出たコマンドで配信して「実行した」を押す（5 節）。**公開から 48 時間以内** |

- 承認が遅れても、次の夜に作られる（作成のジョブは毎晩起動し、対象が無ければ `skipped`）
- 終わっていないテーマが 2 件あると、新しいテーマは起票されない。公開 → 配信 →「実行した」→ `cycle-collect` で、配布物の項目が「確かめ済み」になるまで数える（公開しただけでは減らない）。確認をためないことが、いちばん効く

### 1.1 キーワードの経路を手で動かすとき

テーマに合わないキーワードの記事を書きたいときだけ使う。監視アプリ → ジョブ → 次の順に「手動で起動」する。前のジョブが終わったのを見てから次を押す。

| 順 | 動かすもの | その後に人がすること |
|---|---|---|
| 1 | `weekly-keyword-research`: キーワードの候補（E-01。`candidate`）を作る。**OpenSEO の費用が出る**（1 回 1,200 クレジットまで。月の残りは `ops/README.md`） | 採否する（2 節） |
| 2 | `weekly-content-plan`: 採用済みで企画の無いキーワードから、企画（E-03。`drafted`）を 3 件まで起案する | 承認する（3 節） |
| 3 | `weekly-content-draft`: 承認済みで記事の無い企画のうち**最も古い 1 件**から、下書き（E-04）を 1 本作って企画に結ぶ | — |
| 4 | `article-cover`: アイキャッチを付ける（**OpenAI の費用が出る**） | 読んで公開する（4 節） |

- 承認済みの企画が既にあれば、3 から始めてよい。1 回の起動で作る下書きは 1 本
- **③ 下書きの「この段階を今すぐ実行」は、キーワードの経路を含まない**（2026-12-29 から）。テーマのジョブ（`cycle-apply-content` → `cycle-distributable` → `cycle-support-article` → `article-cover` → `campaign-video-render` → `campaign-asset-upload` → `cycle-campaign`）が順に動く。手動の起動なので、定義の `enabled: false` は見ない。対象が無いジョブは何もしない

## 2. キーワードを採否する（R2。キーワードの経路を手で動かしたときだけ）

1. 本番の Strapi の管理画面 → Content Manager → **Keyword** で、`adoption_status` が `candidate` のものを見る（検索ボリューム・検索意図はエージェントが書いている）
2. 書く価値があるものを `adopted`、書かないものを `skipped` にして保存する
   - 読み手は、会社の経営者（主な標的は ICP の中規模企業。`audience` は `midsize_owner`・`small_owner`）・現場の担当者（`field_staff`）と、障害福祉・介護・児童系〈18歳以下の子どもの福祉・教育。障害児支援・放課後児童クラブ・フリースクール・学習塾など。学校と保育所は除く。2026-12-28〉を運営している法人・団体・事業所（`welfare_partner`）。どれにも合わないものは `skipped`

## 3. 企画を承認する（R2。キーワードの経路を手で動かしたときだけ）

1. Content Manager → **Content Plan** で、`plan_state` が `drafted` の企画を開く。`outline`（構成案）と `assignee_role` を見る
2. `assignee_role` で分ける

| `assignee_role` | 意味 | 承認のしかた |
|---|---|---|
| `R2` | 一次情報が要らない（公開されている情報で書ける） | 構成案がよければ `plan_state` を `approved` にして保存する |
| `R4` | 取材でしか得られない一次情報（自社の体験・実績、現場の声、具体的な数字、事例）が要る | **先に R4 が素材を書き足し、そろってから `approved` にする**（下の 3.1） |

3. 書かない企画は `sent_back` にする（素材を集める時間が取れない R4 の企画も、承認せずに `sent_back` でよい）

### 3.1 R4 の素材の書き方

content-planner は、取材が要る見出しに「**R4 の素材が必要**」と書いている。その直後に、R4 が**出典と要点**を書き足す。

```markdown
## 導入の効果
- R4 の素材が必要 → 素材:
  - 出典: 2026-10 の A 社への聞き取り（社名は出さない約束）
  - 要点: 紙の台帳から移して、月末の集計が 2 日 → 半日になった
  - 要点: 移行の初月は入力の二重化で負担が増えた
```

- content-writer は、R4 の企画では**書かれた素材だけ**を使って書く（「公的な出典を執筆時に調べる」と書かれた見出しは別で、content-writer が Web で公的機関の資料を調べる）。素材の無い箇所を推測で埋めず、体験や実績を作文しない。素材が足りなければ**書かずに止まり**、足りない素材を実行の要約（`SUMMARY:`）に書く
- 個人情報（氏名・メールアドレス・電話番号）と、会話・フォームの本文は書かない。人や会社は伏せるか、許可を得た範囲で書く
- **素材を書く前に承認しない。** 下書きのジョブは「承認済みで最も古い企画」を飛ばさずに選ぶので、素材の無い R4 の企画が先頭にあると、起動するたびにそこで止まり、後ろの企画も進まない

## 4. 下書きを確かめて公開する（R2。1 日目の日中）

1. Content Manager → **Article** で、その朝に作られた下書き（Draft）を開く。**解説記事（配布物の項目）は、先に `/cycle` で zip を開いて中を読む**（`docs/runbooks/03-manual-improvement-cycle.md` の 2 の 6）。企画から書いた下書きは、企画（Content Plan の `article`）に結ばれている。アイキャッチ（`cover`）は 03:00 の `article-cover` が付けている
2. 次を確かめ、必要なら直す。**承認画面の確認項目（`ops/approval-checklists.yaml` の `article`）と同じ**

| 確認すること | 見るところ |
|---|---|
| 事実と数字に出典がある | 本文（`blocks`） |
| 引用と著作権に問題が無い（引用は必要な範囲に収まり、出典を表示している） | 本文 |
| 景品表示法に触れる言い切りが無い（「必ず」「No.1」など根拠の無い表現が無い） | 本文・タイトル |
| アイキャッチ画像は AI で作ったもので、人物・他社のロゴや商標が写っていない | `cover` |
| `description` が 80 文字以内で、本文の内容と合っている | `description` |

3. 公開の前に確かめる・埋める項目
   - **`category`**: 記事の読者で決める（2026-12-27。ADR-38）。エージェントが作った下書きには付いているので、合っているかを見る。人が作る記事・付いていない記事は下の表から選ぶ。迷ったら `management`（空でも公開はできるが、カテゴリの一覧に出ない）

     | 記事の読者 | `category`（slug） |
     |---|---|
     | 会社の経営者（中規模・小規模） | `management`（経営と業務改善） |
     | 福祉・介護・児童の事業所の経営・管理側 | `welfare`（福祉・介護の事業所） |
     | 現場の担当者（仕組みとツールの設定・運用） | `practice`（現場の仕組みとツール） |

   - 記事の CTA（無料 DL か無料相談か）はカテゴリでは決まらない。企画に結ばれたキーワードの検索意図で決まる（企画の無い記事は無料 DL）
   - **`first_published_at`**: 触らない（公開のときに空なら Strapi が埋め、公開サイトの公開日になる）
   - **`author`**: 必要なら
   - `slug` が記事の内容に合っているか（URL は `/blog/<slug>/`。公開の後に変えると URL が変わる）
4. 画面右上の **Publish** で公開する。**解説記事を先に、支える記事を後に**公開する（支える記事は解説記事へのリンクを持つので、逆にするとリンクが切れる。監視アプリも、解説記事が公開されるまで支える記事の OK を押させない。解説記事を公開したら、`cycle-collect` を今すぐ実行すると OK が押せるようになる）
5. `cover` が空のまま公開しない。`article-cover` がまだ動いていない・失敗したときは、監視アプリのジョブの画面で `article-cover` を「手動で起動」してから公開する

> 周のジョブ `cycle-collect`（毎日 07:00。2026-11-20 に有効にした）が、この下書きを監視アプリの改善の周の画面に**項目**として出す（③ 下書き。解説記事は配布物の項目、支える記事と企画からの記事は記事の項目。下書きの朝の 07:00 以降）。確認項目を入れて OK → 出てきた手順（Strapi で公開）→「実行した」で、システムが `publishedAt` を確かめる。公開そのものは同じく Strapi の管理画面で行う。企画からの記事は、項目を使わずに上の手順だけで公開してもよい（その場合、項目は「承認待ち」のまま残るので、公開した後に差し戻すか、OK →「実行した」で閉じる）。

## 5. 配信する（R1 / R2。公開の翌日。48 時間以内）

公開しただけでは公開サイトに出ない（公開サイトは静的なビルドで、S3 と CloudFront から配る）。

1. 公開した翌日の 00:00 に `published-article-check` が、本番の値でビルドと Lighthouse を行い、改善の周の画面に**配信の項目**（OK 待ち）を作る。朝に監視アプリの改善の周の画面を開く
2. 配信の項目の確認項目（`ops/approval-checklists.yaml` の `deploy`）を入れて OK する
   - Lighthouse の SEO が 1.0（未満なら配信の手順は出ない）
   - 含まれる記事と差分が承認済みのものだけ
3. オンプレの端末で配信する。どちらか一方で行う。
   - **スクリプト（推奨）**: `node cloud/deploy-site.mjs --dist <配信の項目に出た dist の絶対パス>`。`dist` の確かめ（開発の接続先・sitemap・canonical・受け口・Cal.com・GA4）→ 要約 → `yes` → ログイン → 同期 → 無効化 → 公開サイトでの確かめまで行い、途中で `yes` を待つ。`--dist` を省くと候補から番号で選べる（項目があるなら監視アプリの写しを選ぶ）
   - **手で**: OK の後に出るコマンド（`aws sso login`・`aws s3 sync` を 2 回〈`_astro/*` を先に、削除を最後に〉・`aws cloudfront create-invalidation`。バケット名・ディストリビューション ID・dist のパスは埋めてある）を、**画面に出た順のまま**実行する
   - どちらも配信用の主体（`comegin-prod-deploy`）を使う。詳しくは `cloud/README.md` の 4.14
   - **配信の項目を待たずに急いで出すとき**（コードの修正をすぐ反映したいなど）は、`node cloud/build-site.mjs` で本番用にビルドしてから、それが出した `node cloud/deploy-site.mjs --dist <写した dist>` で配る。JST 0〜8 時は夜のジョブと同じチェックアウトを使うので避ける。手で配った後も、次の 00:00 に同じ内容の配信の項目が出ることがある（確かめて閉じる）
4. 「実行した」を押す。システムが、公開サイトで記事の URL が 200 を返し、ビルドの印が一致することを確かめる
5. **配信の項目は、毎回最後まで閉じる。** OK 済み・実行済み・確かめられなかった（`failed_check`）の配信の項目が残っているあいだ、`published-article-check` は新しい項目を作らない（次の公開がサイトに出なくなる）
   - 確かめられなかったときは理由が出る。直して、同じ項目で「実行した」を押し直す（差し戻さない）
   - 承認前の古い配信の項目は、新しい公開があると置き換えられる（差し戻される）。そのまま新しい項目を OK すればよい
6. 48 時間を過ぎても配信されていない公開済みの記事があると、監視アプリの「設定の状況」が「更新が必要」で知らせる（48 時間以内は ✓ に「配信待ち」と添える）

## 6. 止まったとき

| 症状 | 見るところ | 直し方 |
|---|---|---|
| 解説記事の下書きが出ない（`cycle-distributable` が `skipped`） | 監視アプリの実行の要約 | E-13 が `draft` のままマージされている・main のチェックアウトが古い（`docs/runbooks/03-manual-improvement-cycle.md` の 1 の A・B） |
| 支える記事の下書きが出ない（`cycle-support-article` が `skipped`） | 実行の要約（待っている E-13 と理由） | 解説記事の下書きができるのを待つ。`support_articles` が空の E-13 では作られない（正常） |
| 支える記事の OK が押せない | 項目の画面の理由 | 解説記事を先に公開する。本文に解説記事へのリンクが無ければ、Strapi で足す。**どちらも、その後に `cycle-collect` を今すぐ実行する**（中身が更新されるまで、画面の理由は変わらない） |
| テーマが起票されない（`daily-propose` の `SUMMARY:` に `open_themes`） | 実行の要約 | 終わっていないテーマが 2 件ある。公開 → 配信 →「実行した」→ `cycle-collect` と進め、配布物の項目を「確かめ済み」にする。作らないものは、マージ前なら PR を閉じ、下書きの後なら配布物の項目を差し戻す |
| `weekly-content-draft` を起動したが `skipped` | 実行の要約 | 「承認済みの企画が無い」なら、3 節で企画を承認して、もう一度起動する |
| `weekly-content-draft` が `success` なのに下書きが無い（「R4 の素材が無い」「書かずに止まった」） | 実行の要約（足りない素材が書いてある） | R4 が素材を書き足す。急がないなら、その企画を `sent_back` にして、後ろの企画を先に進める |
| アイキャッチが付かない | `article-cover` の実行の要約 | `skipped`（OpenAI のキー・Strapi の書き込みトークンが無い）は設定を確かめる（`onprem/README.md` の `next-js-prod:openai`・`strapi-tokens`）。`permission_denied` は Strapi の書き込みトークンの権限（Upload の `upload` と Article の `update`。`setup/manual-steps.md` の 7.8） |
| 公開した翌朝に配信の項目が出ない（`published-article-check` が `skipped`） | 実行の要約 | 古い配信の項目（OK 済み・実行済み・`failed_check`）が残っている。その項目を閉じる（5 節の 5） |
| 配信の項目に手順が出ない | 配信の項目の Lighthouse の値 | SEO が 1.0 未満。記事の `description`・見出しの構造・画像の代替テキストを直して、もう一度公開する（翌日の 00:00 に作り直される） |
| 配布物（Plugin）の記事で、原稿を直しても zip が変わらない・配布ファイルが記事に結ばれない・作り直したい | `campaign-asset-upload` と `cycle-distributable` の実行の要約 | **Strapi の画面で配布ファイルを結び直さない。** 印や項目の行を消してやり直す手順は [`docs/runbooks/03-manual-improvement-cycle.md`](../docs/runbooks/03-manual-improvement-cycle.md) の 5 |

## 7. 関係する定義

- 定期実行の定義: `ops/schedules/loop-market-research.yaml`・`daily-propose.yaml`・`cycle-distributable.yaml`・`cycle-support-article.yaml`・`article-cover.yaml`・`published-article-check.yaml`。無効（手で起動するだけ）: `weekly-keyword-research.yaml`・`weekly-content-plan.yaml`・`weekly-content-draft.yaml`（時刻の表は `ops/README.md`）。**定義は承認済みの main のチェックアウトから読まれる**ので、変えたら PR をマージしてチェックアウトを `checkout --detach origin/main` で合わせる
- エージェントの定義: `.claude/agents/proposal-writer.md`・`distributable-builder.md`・`content-writer.md`（キーワードの経路は `keyword-researcher.md`・`content-planner.md` も）
- 承認画面の確認項目: `ops/approval-checklists.yaml`
- 配信のコマンドと配信用の主体: `cloud/README.md` の 4.5.1・4.14、[`00-setup-overview.md`](00-setup-overview.md) の P12
