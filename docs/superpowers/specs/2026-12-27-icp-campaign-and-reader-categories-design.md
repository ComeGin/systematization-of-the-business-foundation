# ③ 下書きを ICP にも向け、ブログのカテゴリを読者で分ける（設計）

- 日付: 2026-12-27
- 状態: 設計（ユーザーの承認待ち）
- 対象: 改善ループの ③ 下書き（`agent/proposal-writer`〈CAP-14〉・`agent/campaign-planner`・`agent/content-writer`〈CAP-04〉・`agent/quality-checker`〈CAP-06〉、定期実行の `cycle-campaign`）、公開サイトのブログ（`frontend/verdant-virgo/src/modules/blog`）、本番の Strapi のカテゴリ、CloudFront の転送（`cloud/stacks/cdn.yaml`）、仕様書（`docs/BasicDesign/DesignSpec/website/01-content-spec.md`）、setup の確認
- 〔2026-12-28 の注記: 6.2 の「キャンペーンの中身」のうち、記事・Plugin・カテゴリの付与は `distributable-builder` に移った。読み手の配分〈ICP 2：福祉 1〉は、配布物とメールで別に数え、改訂のお知らせは数えない。[ADR-39](../../RequirementDefinition/AA/05-application-decisions.md)〕

## 1. 目的と理由

ユーザーの依頼（2026-12-27）は 2 つある。

1. **③ 下書きで、ICP 向けのコンテンツも作る。** ICP（主標的）は、大阪府の中規模企業（従業員 21〜100 人）のうち、DX 推進の独立部署を持たず、DX を「必要と思うが取り組めていない」企業（推計 約 11,000 者）で、経営者が自ら推進役を担う意思がある。今の ③ のメールのキャンペーン（`email_campaign` → `campaign-planner`）は、読み手が障害福祉・介護・児童の事業所の経営・管理側に固定されている（2026-12-25。ADR-37）。福祉との配信の配分は任された。
2. **`category` を見直す。** 理由は「公開されているブログのほとんどがカテゴリに結ばれていない」こと（ユーザーの言葉）。

調べて分かったこと（2026-12-27）:

- キーワードから記事を作る流れ（`keyword-researcher` → `content-planner` → `content-writer`）は、12-25 の改修で読者（`audience`）ごとの枠（A 4・B 2・C 2・D 2）が入っており、ICP 向けの記事はこちらで既に作られる。**福祉に固定されているのはキャンペーンの流れだけ**である。
- キャンペーンの送信先は `email-optin` の 1 つだけで、検査 16（`proposal-writer`）により同じセグメントへの送信は 14 日に 1 通まで。**1 周（2 週間）に 1 本**しか送れないので、配分は「周ごとにどちらの読み手か」の順番になる。
- 本番の Strapi のカテゴリは検索意図の 3 分類（課題を知る `know-the-issues`・手法を比べる `compare-methods`・導入を検討する `consider-adoption`）。**カテゴリを付ける担当がどこにもいない**（`content-writer`・`campaign-planner` の定義は「`category` を設定しない」）。本番の記事 10 本のうち、カテゴリがあるのは人が作った 1 本（`scattered-inquiries`）だけ。
- このカテゴリは記事の主 CTA の切り替えにも使われている（`frontend/verdant-virgo/src/modules/blog/lib/articles.ts` の `getArticleIntent`。カテゴリが無ければ潜在に倒す）。そのため、導入を検討する記事にも無料相談の CTA が出ていない。
- 本番の 10 本のうち 8 本は、企画（E-03 の `content-plan`）の `article` の関連を通じて、キーワード（E-01。`intent_code`・`audience`）に結ばれている。結ばれていないのは、人が作った `scattered-inquiries` とキャンペーンの `welfare-annual-compliance`。

## 2. 決まったこと（ユーザーの決定）

- **ICP 向けのキャンペーンも、入口は Plugin の zip にする**（2026-12-27）。福祉向けと同じ Agent Plugins 1.0 の形・同じ束ねと検査の仕組みを使う。
- **カテゴリは案 2: 読者で分ける。あわせて、付ける担当を決める**（2026-12-27）。記事に `intent` の項目を足す案 3（Strapi のスキーマの変更）は採らない。
- **記事に「初回の公開日」を持たせる**（2026-12-27。既存の 10 本にカテゴリを付けて公開し直すと公開日が変わるため。あわせて、書き直しを公開し直すたびに公開日がリセットされる今の問題も直す）。6.9。

## 3. 目標・目標にしないこと・失敗とみなすこと

**目標**

1. 承認済みの `email_campaign` の E-13 の読み手が ICP（`midsize_owner`）でも福祉（`welfare_partner`）でも、`campaign-planner` がその読み手に合った記事の下書き・Plugin・メール・キャンペーンを未公開で作る。
2. キャンペーンの読み手は、周ごとに **ICP 2：福祉 1** の順で回る（3 節の配分の理由は 6.1）。
3. エージェントが作るすべての記事の下書きに、読者のカテゴリが付く。カテゴリの無い記事は観測（E-12）に出る。
4. 公開済みの 10 本すべてにカテゴリが付く（一度だけの付け直し。公開し直しは人）。
5. カテゴリの付け直し・書き直しの公開し直しで、記事の公開日（画面・`datePublished`・一覧の並び）が変わらない。
6. 記事の主 CTA は、今までどおり検索意図（キーワードの `intent_code`）で切り替わる。結ばれたキーワードの無い記事は潜在に倒す。

**目標にしないこと**

- 送信先のセグメントを読者で分けること（`email-optin` の 1 つのまま。購読者の読者の区分は持っていない）。
- 記事の CTA を読者で変えること（例: 福祉の記事の無料相談を業務提携の相談に向けるなど）。CTA の出し分けの表（01-content-spec の 8 節）の行は変えない。
- 既存の記事の本文の書き直し。
- 小規模事業者（`small_owner`）・現場（`field_staff`）向けのキャンペーン。

**失敗とみなすこと（動いていても失敗）**

- ICP 向けのキャンペーンの題・本文・メール・Plugin・動画に「大阪」「大阪府」が出る（12-25 の決定 案 (a)）。
- ICP 向けの記事が、技術者向け（ツールの使い方・コード）の語り口になる。読み手は IT 人材のいない会社の経営者である。
- 福祉向けのキャンペーンの決まり（利用者本人・家族向けの語を使わない、要配慮個人情報を扱わせない、児童系だけ、など）が、ICP 向けの追加で緩む。
- カテゴリを変えたことで、導入を検討する記事（`intent_code: explicit`）の主 CTA が無料相談でなくなる、または潜在の記事に無料相談が出る。
- 旧カテゴリの URL（`/blog/category/know-the-issues/` など）が 404 になる。
- 同じ周に 2 通送る（検査 16 を外す）。

## 4. 制約

- 定期実行とエージェントの定義は、監視アプリが承認済みの `main` のチェックアウトから読む（ADR-18）。PR のマージの後の次の実行から効く。エージェントは `.claude/`・`ops/` を編集できない。
- 公開サイトのビルドは本番の Strapi を読み取りトークンで読む。トークンは 2 つある: 配信の `SITE_STRAPI_API_TOKEN`（`cloud/build-site.mjs`・`deploy-site.mjs`）と、夜の `published-article-check` の `CONTROL_STRAPI_READ_TOKEN`。今は `SITE_STRAPI_API_TOKEN` が article・category・author の find / findOne（`setup/00-setup-overview.md` の 167 行）、`CONTROL_STRAPI_READ_TOKEN` が article・category の find / findOne（下書きを含む。同 315 行。夜のビルドにはこれが `STRAPI_API_TOKEN` として渡る〈`checkout-job.ts`〉）。
- 本番の Strapi の管理画面で作った API トークンは、項目・型を個別に許可している。新しい型の find を足すのは人が画面で行う（12-25 の `audience` と同じ）。
- CloudFront の変更は `node cloud/deploy.mjs`（人）。公開サイトの配信も人（`published-article-check` は配信の項目を作るまで）。
- リポジトリの規則: ビルド・デプロイ・git の書き込みは指示が無い限りしない。テストコードは指示が無い限り書かない・実行しない（既存のテストが壊れる箇所は 8 節に挙げ、更新するかは計画の段で聞く）。
- 本番の Strapi の MCP（`strapi-prod`）は `create_article`・`update_article` の `category`（documentId）を受け付ける。`create_category`・`update_category`・`list_category` はあり、`delete_category` は無い。

## 5. 作り方の候補（Approaches）

| 案 | 中身 | 得るもの | 失うもの |
|---|---|---|---|
| 1 今の 3 分類のまま担当を決める | `content-writer` が `intent_code`、`campaign-planner` が主題の語の `intent_code` でカテゴリを付ける | 変更が小さい。Astro の変更なし | タブが検索意図のままで、ICP と福祉の記事が同じタブに混ざる |
| **2 読者で分ける＋担当を決める（採用）** | カテゴリを読者の 3 つにし、CTA の判定は企画 → キーワードの `intent_code` から取る | 一覧が「誰向けか」で辿れる。カテゴリのページが主題のまとまったページになる | Astro・仕様書・旧 URL の転送・トークンの権限の足し直しが要る |
| 3 案 2 ＋ 記事に `intent` の項目 | Strapi のスキーマに検索意図の列挙を足す | 2 つの軸が記事そのものに残る | 本番のビルドと、Admin トークンの項目ごとの許可の足し直しが要る |

**案 2 をユーザーが選んだ（2026-12-27）。**

## 6. 設計

### 6.1 キャンペーンの読み手と配分（`proposal-writer`）

- `email_campaign` の起票の条件の「読み手」を、**ICP（`midsize_owner`）か福祉（`welfare_partner`）のどちらか 1 つ**に広げる。`small_owner`・`field_staff` は起票しない。
- **`change.description` を YAML の `|-`（改行を残す書き方）で書き、先頭の行を `読者: midsize_owner` か `読者: welfare_partner` にする**（E-13 の形〈DA-01〉に新しい欄を足さない。既存の PRP-2026-0007 は `>-` で 1 行につながっているため、「先頭が `読者:` で始まる」で読む。`campaign-planner` はこの行で読み手を決め、無い・値が違うときは何も作らずに止まる）。
- **配分（設計時の判断）: ICP 2：福祉 1。** 理由は、Context の `current_goal` で主な目標が ICP からの無料相談、2 つ目が業務提携の相談であること。1 周に 1 本しか送れないので、3 周で ICP 2 本・福祉 1 本になる順番で決める。
  - 決め方（設計時の判断）: `docs/proposals/` の `email_campaign` の E-13 のうち、**`state` が `approved` 以降まで進んだもの**（承認済み・実行済み。`draft`・`review`・差し戻し・却下は数えない。承認されないまま残った ICP の起票が福祉の番を飛ばし続けないため）の**直近の 2 件**（起票日の新しい順）の `読者:` を見る。**2 件とも `midsize_owner` なら `welfare_partner`、それ以外（0〜1 件・福祉を含む）なら `midsize_owner`**。
  - 選んだ読者の根拠の E-12（検査 1〜3 を通った観測）が無いときは、もう一方の読者で起票してよい（その旨を本文の「背景」に書く）。どちらも無ければ起票しない。
  - 12-25 の初回（PRP-2026-0007）は `読者:` の行が無い。福祉向けとして数える（`change.description` の読み手で判断する）。
- ICP の根拠になる観測は、月次の市場調査の `midsize_owner` の語の SERP の E-12（`source: market`）、GA4 の流入、GSC の実績など、今ある観測を使う。新しい観測は足さない。
- 検査 16（14 日に 1 通）・`target.identifier` の形（`segment:email-optin#<テーマの slug>`）・`rollback`・`expectation` は変えない。

### 6.2 キャンペーンの中身（`campaign-planner`）

定義の冒頭と「読み手と視点」を、読者ごとの表にする。福祉の決まりは今のまま残し、ICP の決まりを足す。

| 項目 | ICP（`midsize_owner`） | 福祉（`welfare_partner`。今のまま） |
|---|---|---|
| 読み手 | 従業員 21〜100 人の会社の経営者で、DX の専任の部署が無く、自分で進める意思がある人 | 障害福祉・介護（主）と児童系の事業所を運営する法人の経営・管理側 |
| 課題の向き | 業務の見える化・属人化の解消・Excel や紙からの移行・外注の判断と見積もりの比べ方・費用と効果の測り方・補助金（年度を書く） | 運営指導への備え・加算の書類・委員会と研修の記録・記録・請求・シフト・送迎 |
| 出典 | 公的機関・一次資料（中小企業庁の白書、経済産業省、IPA の調査、中小企業基盤整備機構など。年度を書く） | 今のまま（厚生労働省・こども家庭庁・指定権者の資料など） |
| 語り口 | 技術の語を使わない（Context の言い換え: DX は経営層向けの文以外は「業務のデジタル化」、OSS は「無料で公開しているソースコード」）。費用・効果・信用に答える | 今のまま |
| Plugin（入口） | 経営者が自分で回せる点検・比較の Skill（例: 業務の属人化の点検表、外注の見積もりを比べる観点の一覧、Excel の台帳の移行の判断）。MCP サーバを入れるなら通信しない計算・一覧だけ（今の約束のまま） | 今のまま |
| 個人情報 | 従業員・顧客の氏名・連絡先などを入力させない（匿名化した例で示す） | 利用者の氏名・心身の状況などを入力させない（今のまま） |
| 次の一歩 | 無料のダウンロード → **無料相談（`/contact/`）** | 無料のダウンロード → 業務提携の無料相談（`/services/partnership/`） |
| 内部リンクに置いてよい所 | `/contact/`・`/services/development/`・`/services/consulting/`・`/pricing/`・公開済みの記事・載っている導入事例 | 今のまま |
| 最終的な判断の一文 | 制度（補助金など）を書いたときだけ「最新の公募要領・専門家に確かめてください」の旨 | 今のまま（指定権者・専門家） |
| カテゴリ（6.3） | `management` | `welfare` |

- 共通の決まり（「大阪」を書かない、出典の書き方、作文した実績を書かない、動画の約束、Plugin の束ねと検査の約束、Mautic のメールとキャンペーンの作り方、続きから）は変えない。
- `campaign-planner` の `tools` に `mcp__strapi-prod__list_category` を足す。記事の作成（`create_article`）で `category` に 6.3 の documentId を渡す。カテゴリが見つからないときは、カテゴリを付けずに作り、`SUMMARY:` に書く（記事を作らずに止めることはしない）。
- 定期実行 `cycle-campaign` の `prompt`・`description`・`overview` の「読み手は介護・障がい福祉を運営している法人・事業所」を、「読み手は E-13 の `読者:` の行の読者（ICP の経営者か、福祉の事業所の経営・管理側）」に直す。
- `control-plane` の作成のフック（`inspectCampaignPlanner`）は読み手を見ていない。**変えない。** `create_article` の `category` もフックは拒まない（`checkStrapiDraftOnly` は公開の印だけを見る）。

### 6.3 読者のカテゴリ

| slug | 名前（タブ・Badge） | 結ぶ読者（`audience`） | 説明（Strapi の `description`） |
|---|---|---|---|
| `management` | 経営と業務改善 | `midsize_owner`・`small_owner` | 社内に IT の担当がいない会社の経営者に向けて、業務の見える化・外注の判断・費用の考え方をまとめた記事 |
| `welfare` | 福祉・介護の事業所 | `welfare_partner` | 障害福祉・介護・児童の事業所の経営・管理の業務（記録・請求・運営指導への備えなど）の記事 |
| `practice` | 現場の仕組みとツール | `field_staff` | 現場の担当者に向けて、ComeGin が本番で動かしている仕組み（n8n・Chatwoot・Mautic など）の設定と運用の記録 |

- **記事が 0 本のカテゴリは、タブ・カテゴリのページ・HTML のサイトマップ・`@astrojs/sitemap` に出さない**（設計時の判断。中身の無いページを検索に出さないため）。2026-12-27 の見込みは `management` 9 本・`welfare` 1 本・`practice` 0 本。`practice` は `keyword-researcher` の C の枠（週 2）の記事が公開されると出る。
- 名前と slug は設計時の判断（ユーザーが直してよい）。A と B を 1 つにしたのは、記事の数が少ないうちにタブを細かく割ると空のタブが出るため。名前に「DX」「大阪」を使わない（Context の書き方の決まり）。
- タブの並びは「すべて」→ 経営と業務改善 → 福祉・介護の事業所 → 現場の仕組みとツール。
- **本番の Strapi は、今の 3 つの行を `update_category` で書き換える**（MCP のトークンに category の更新の権限が無く 403 なら、人が管理画面で書き換える）（新しく作らない。documentId を保ち、`scattered-inquiries` の結びも残す）: `know-the-issues` → `management`、`compare-methods` → `welfare`、`consider-adoption` → `practice`。`delete_category` が MCP に無いので、作り直すと古い行が残るため。開発の Strapi も同じ slug にする（開発の `setup` が作っているなら、その定義も直す）。

### 6.4 付ける担当

| いつ | 担当 | 決め方 |
|---|---|---|
| キーワードの記事の下書きを作るとき | `content-writer`（`tools` に `list_category` を足す） | 結ばれたキーワードの `audience` から 6.3 の表で決める（**2026-12-27 時点で、採用済みのキーワード 44 件はすべて `audience` が空**。12-25 に項目を足す前に作られたため。当面は下の決め方が主になる）。`audience` が空なら、`keyword-researcher` の「読者の決め方」（SERP の上位が誰に向けて書かれているか。ここでは企画の `outline` と語句から判断する）で決める。迷ったら `management`（ICP）。**必ず付ける** |
| キャンペーンの記事の下書きを作るとき | `campaign-planner` | E-13 の `読者:` から（6.2） |
| 人が記事を作るとき | 人（`setup/10-article-publishing.md` の 90 行の手順を新しい slug に直す） | 6.3 の表 |
| 付け忘れの見張り | `quality-checker`（機械チェックに 1 項目足す） | `list_article` で、公開済み・下書きのうちカテゴリの無い記事を数え、`QC-article-no-category`（件数）と記事の `documentId` の一覧を E-12（`source: quality`）に書く。DA-02 に指標を足す。提案に回すかは今の流れ（`proposal-writer` が読むか）に任せ、新しい作用は足さない |

- `content-writer` の E-13 モード（既存の記事の書き直し）は、記事にカテゴリが無いときだけ付ける。あるときは触らない。
- **既存の 10 本は一度だけ付け直す（実装の中で、本番に書き込む前にユーザーに表を見せて確かめる）。** 結ばれたキーワードの `audience` があればそれで、無ければ題と語句で 6.4 の決め方を当てる。**付け直しは 6.9 の項目が本番に入った後**に、`update_article` で `category` と `first_published_at`（今の `publishedAt` の値）を同じ呼び出しで下書きに書く。Strapi 5 では公開済みの記事の関連を変えると下書きの側が変わるので、**公開し直し（管理画面の Publish）は人**。その後、夜の `published-article-check` が配信の項目を作り、配信も人。12-27 に確かめた時点で、10 本とも下書きに未公開の変更は無い（公開し直しで、承認前の書き直しまで公開されることは無い）。付け直す直前にもう一度確かめる。

### 6.5 公開サイト（Astro）

- `modules/blog/lib/categories.ts`: `BLOG_CATEGORIES` を 6.3 の 3 つにし、`intent` を外して `audience`（結ぶ読者の一覧）を持たせる。
- **検索意図は、企画 → キーワードの `intent_code` から取る。** `articles.ts` の取得で、`/api/content-plans`（`status=published`、`populate[article]`・`populate[keyword]`、`fields` は documentId と `intent_code` だけに絞る）を 1 回のビルドで 1 度だけ読み、`article.documentId` → `intent_code` の表を作る。`semi_explicit` → `semi`、`latent`・`explicit` はそのまま。結ばれた企画が無い記事・`intent_code` が空の記事は `latent`（今と同じ倒し方。主 CTA は無料 DL）。
  - 企画が 1 本の記事に複数結ばれていたら（`oneToOne` なので通常は無い）、最新の `updatedAt` のものを使い、ビルドの警告を出す。
  - `content-plans` の取得が 403 のときは**ビルドを止める**（黙って全記事を潜在に倒すと、導入を検討する記事の無料相談が消えたまま配信されるため）。エラー文に「トークンに content-plan と keyword の find を足す」を書く。
- `getArticleIntent` は上の表を引く形に変える。`getRelatedArticles`（同じカテゴリを先に）・カテゴリのページ・タブ・HTML のサイトマップ（`site-content/sitemap.ts`）は、新しい `BLOG_CATEGORIES` のまま動く。
- サービス詳細の関連記事のダミーのカード（`pages/services/[slug].astro` の `categoryLabel`・`site-content/services.ts` の `cardIntents`）は、検索意図のラベルでなく新しいカテゴリの名前を出す形に直す（3 枚を 3 つのカテゴリにする）。
- 記事に読者のカテゴリが無いとき・タブに無い slug のときは、今と同じく警告を出してカテゴリ無しで扱う（一覧の「すべて」には出る）。

### 6.6 旧カテゴリの URL の転送

- `cloud/stacks/cdn.yaml` のビューアーリクエストの関数（スラッシュを付ける 301 と同じ関数）に、`/blog/category/know-the-issues/`・`/compare-methods/`・`/consider-adoption/`（とその `/page/<n>/`）を **301 で `/blog/`** に送る対応を足す。読者の軸に対応する新しいカテゴリが無い（意図と読者は別の軸）ため、1 対 1 の転送にしない。
- 新しいカテゴリのページは sitemap（`@astrojs/sitemap`）に自動で入る。

### 6.7 トークンの権限（人の作業）

- 本番の Strapi の管理画面で、**`SITE_STRAPI_API_TOKEN` と `CONTROL_STRAPI_READ_TOKEN` の両方に、content-plan と keyword の find を足す**（findOne は不要）。
- setup の確認（公開サイトのビルドの前提）に、`/api/content-plans?pagination[pageSize]=1` が 200 であることを足す。どのモジュールが今トークンの権限を確かめているかを実装の中で探し、そこに足す（無ければ `cloud/build-site.mjs` のビルド前の確認に足す）。
- 開発の Strapi の読み取りトークンも同じにする（開発の setup が作っているならその定義も）。

### 6.8 仕様書・手順書の更新

- `docs/BasicDesign/DesignSpec/website/01-content-spec.md`・`03-handoff.md`: 記事の公開日を `first_published_at` に改めたことを書く（6.9）。
- `docs/BasicDesign/DesignSpec/website/01-content-spec.md`: 7-4（カテゴリのタブ）を読者の 3 つに、8 節の CTA の表の列「カテゴリ（7-4）」を「検索意図（キーワードの `intent_code`）」に直す。10 節の C6（カテゴリ名の決定）に、2026-12-27 に読者の軸に改めたことを書き足す。
- `docs/BasicDesign/DesignSpec/website/03-handoff.md` の 717 行、`setup/10-article-publishing.md` の 90 行、`setup/00-setup-overview.md` の 268 行、`cloud/README.md` の 1336 行の slug を直す。
- ADR を 1 つ足す（`docs/RequirementDefinition/AA/05-application-decisions.md`。ADR-38。キャンペーンの読み手を ICP にも広げる・配分・カテゴリを読者の軸に・検索意図は企画から・初回の公開日）。ADR-37 の「読み手は福祉」の記述に、ADR-38 で広げた旨を足す。
- DA-02 に `QC-article-no-category` を足す。

### 6.9 初回の公開日（`first_published_at`）

- `backend/strapi-system` の記事（`api::article.article`）に `first_published_at`（datetime・任意）を足す。
- **公開のときに空なら埋め、埋まっていれば変えない。** Strapi 5 のドキュメントサービスのミドルウェア（`strapi.documents.use`。`src/index.ts` に置く。PostHog のライフサイクルの購読と同じ場所）で、`api::article.article` の `publish` の前に、下書きの `first_published_at` が空なら今の時刻を書く。管理画面の Publish・MCP のどちらから公開しても同じに効く。
- エージェント（`content-writer`・`campaign-planner`）は `first_published_at` を書かない（定義に書く）。既存の 10 本の付け直し（6.4）だけは、今の `publishedAt` の値を写す。
- 公開サイト: 記事の公開日は `first_published_at ?? publishedAt`。画面の公開日・BlogPosting の `datePublished`・動画の `uploadDate`・一覧の並び（`sort` を Strapi に任せず、取得後にこの値で新しい順に並べる）に使う。`dateModified`・画面の更新日は今のまま `updatedAt`。
- 本番の Strapi（オンプレ。`onprem/strapi`）は、スキーマを変えた版でビルドし直して起動し直す（人。手順は `onprem/` の Strapi の更新の手順に従い、無ければ足す）。マイグレーションは Strapi が起動時に行う（列の追加だけ）。
- 管理画面で作ったトークンは、後から足した項目を許可しないことがある（12-25 の `audience` で起きた）。**本番の 2 つの読み取りトークンと MCP のトークンで `first_published_at` が返る・書けることを確かめ、無ければ人が足す**（6.7 の作業に含める）。setup の確認に、記事 1 件の `first_published_at` の項目が応答にある（値は null でもよい）ことを足す。

## 7. 順番（本番に入れる順）

0. 本番の Strapi をスキーマを変えた版（6.9）でビルドし直し、起動し直す（人）。
1. PR のマージより前に、本番の Strapi の 2 つの読み取りトークンに content-plan・keyword の find を足し、2 つの読み取りトークンと MCP のトークンで `first_published_at` が返ることを確かめる（人）。**足す前に新しい Astro が本番のビルドに使われると、6.5 の 403 でビルドが止まる**（意図した止まり方）。
2. PR をマージし、監視アプリのチェックアウトを合わせる（エージェントの定義・`cycle-campaign` が効く）。
3. 本番の Strapi のカテゴリ 3 行を書き換える（6.3）。既存の 10 本にカテゴリを付ける（6.4。表をユーザーが確かめた後）→ 人が公開し直す。
4. `node cloud/deploy.mjs` で CloudFront の転送を入れる（人）。
5. 夜の `published-article-check` の配信の項目で配信する（人）。順番 3 と 5 の間は、旧の Astro が新しい slug を「タブに無い」と警告して潜在に倒すだけで、ビルドは止まらない。

## 8. 既存のテストへの影響（更新するかは計画の段でユーザーに聞く）

- `frontend/verdant-virgo/e2e/flows/blog.spec.ts`・`e2e/flows/global-setup.ts`（旧 slug を使う）
- `modules/blog` の単体テスト（`getArticleIntent`・`categories`）と、サービス詳細のカード
- `control-plane` のテストで `campaign-planner` の定義・`cycle-campaign` の prompt を写しているもの（あれば）
- setup のトークンの確認のテスト（6.7 で足すなら）
- Strapi の `src/index.ts`（ミドルウェアを足す）・公開サイトの記事の日付と並び（`first_published_at`）

## 9. 作る人に任せること

- `campaign-planner` の定義の表の言い回しと、ICP 向けの Plugin の Skill の例の選び方（6.2 の例は方向）。
- `quality-checker` の E-12 の本文の形（他の機械チェックの項目に合わせる）。
- 開発の Strapi・setup で、カテゴリとトークンをどこで作っているか（探して合わせる）。
- `articles.ts` の取得の実装の細部（クエリの組み立て・型）。
