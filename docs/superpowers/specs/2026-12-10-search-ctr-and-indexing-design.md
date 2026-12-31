# 表示回数は増えたがクリックが増えない件と、インデックス未登録の件（2026-12-10）

## 1. 何が起きていたか

本番の Search Console（OpenSEO 経由。2026-09-07〜12-07、太平洋時間）。

| 区分 | 表示回数 | クリック | 平均掲載順位 |
|---|---|---|---|
| 指名検索（会社名） | 138 | 14 | 1.8〜9 |
| ブログ 6 本（一般検索） | 117 | 1 | 18.8〜25.3 |
| 法的表記・プライバシー（演算子付きの収集目的の検索を含む） | 85 | 11 | 66〜78 |
| 合計 | 246 | 38 | — |

- 11-24〜11-29 の表示回数の増加（約 125 回）は、11-19〜20 に公開した記事 5 本が 10〜31 位で表示されたもの。**2 ページ目より後はクリック率がほぼ 0 なので、説明文を直してもクリックは増えない**。原因はクリック率ではなく順位だった
- サイト全体の `GSC-ctr` は指名・演算子・一般を混ぜた値で、改善の判断を誤らせる（観測と提案の仕組みの問題）

## 2. 対策（1〜5）と変えたもの

| # | 対策 | 変えたファイル |
|---|---|---|
| 1 | 指標を指名・演算子・一般と順位の帯（10 位以内・11〜20 位・21 位以下）に分ける。CTR の提案は一般検索の 10 位以内で表示 50 以上のページだけ、2 ページ目以降は順位を上げる提案にする | `docs/RequirementDefinition/DA/02-metrics-and-kpi.md`（4.3・6 節）、`docs/DetailedDesign/06-proposal-loop-flows.md`（4.3）、`.claude/agents/seo-auditor.md`（gsc の手順 5・7）、`ops/schedules/daily-observe-seo.yaml`、`.claude/agents/proposal-writer.md`（GSC の観測を根拠にするとき） |
| 2 | 一次情報を足す。自社の運用記録（リポジトリの文書）を、取材の要らない一次情報として書けるようにする。タイトルが約束したことに本文で必ず答える | `.claude/agents/content-writer.md`（自社の運用記録から書ける一次情報・タイトルの約束）、`.claude/agents/content-planner.md` |
| 3 | 狙う語を、自社で動かしている仕組み・提供している手法・読者の立場の語、KD 30 以下から先にする | `.claude/agents/keyword-researcher.md`、OpenSEO の調査記録（research log） |
| 4 | 外部からの評価を正当な方法で増やす | `README.md`（運営元のリンク）、`docs/runbooks/02-external-signals.md` |
| 5 | 記事の冒頭に結論、description は 50〜80 字で答えの中身。画面に「この記事の要点」（description と同じ文）を出す | `.claude/agents/content-writer.md`、`frontend/verdant-virgo/src/modules/blog/components/ArticleSummary.astro`（新規）、`src/modules/blog/index.ts`、`src/modules/site-content/blog.ts`、`src/pages/blog/[slug].astro`、`docs/BasicDesign/DesignSpec/website/01-content-spec.md`（8-3b） |

### 2.1 「この記事の要点」の設計（5）

- 置き場は記事ヘッダー（h1・公開日・著者）とアイキャッチの間。最初の 1 画面で「自分の問いに答える記事か」を判断できるようにする（インタラクションデザインの観点: 着地直後の判断を速くし、戻る操作を減らす）
- 文は Strapi の要約欄そのもの。meta description・`BlogPosting.description` と同じで、検索結果と着地の要約が食い違わない。構造化データの値が画面に見える内容になる（SEO マーケターの観点）
- 動かさない（読むもの。B〈calm〉の対象外）。左の 4px の線は目次の「いまここ」と同じ `role/border-brand` で、記事の中の「案内」の色をそろえる
- JIS X 8341-3（WCAG 2.2 AA）: 見出しは h2 で `section` に `aria-labelledby` で結ぶ（1.3.1）。文字は `#1A1A1A` と navy-700 を `#F5F7F9` の上に置く（1.4.3 の 4.5:1 を大きく超える）。`type-*` だけを使い行間を固定しない（1.4.12）。幅は本文の 720px に従う（1.4.10）。要約が空なら出さない

## 3. 記事ごとの書き直しの方針（2 の当てはめ）

改善ループの経路（`seo-auditor` の新しい内訳 → `proposal-writer` の `content_rewrite` → `R2` の承認 → `content-writer` の E-13 モード → `R2` が公開）で直す。下の表は、その起票の材料と、`R2`・`R4` が直接直すときの方針。**順位の数値は 2026-09-07〜12-07 の GSC**。

| 記事 | 一般検索の順位 | 足りないもの | 足す節と材料（自社の運用記録） |
|---|---|---|---|
| `/blog/website-operation-outsourcing/` | 25 位（表示 45） | タイトルの「費用相場」に当たる金額の幅が本文に無い（「費用の構造」だけ） | 公開の料金表を出典に相場の幅を書く。出せないなら「費用相場」をタイトルから外す。「ComeGin が自社サイトを運用して分かったこと」: Astro＋Strapi＋CloudFront の構成、Lighthouse CI のしきい値（SEO 1.0）、改善ループ（`cloud/README.md`、`frontend/verdant-virgo/README.md`、ADR-21・ADR-29） |
| `/blog/open-source-crm-comparison/` | 19 位（表示 27） | 比較の観点の整理だけで、運用した人の情報が無い | 「自社で Chatwoot と Mautic を動かして分かったこと」: 上流 API の落とし穴（`backend/chatwoot-mcp/README.md`、`backend/mautic-mcp/README.md`）、初回の DB の準備が要ること（`setup/00-setup-overview.md`）、データの置き場を AWS に分けた理由（ADR-12・ADR-16） |
| `/blog/free-ma-tool-comparison/` | 19 位（表示 16） | 同上 | Mautic を自社で運用する手間（`backend/mautic-system/dev/` の手順、`setup/00-setup-overview.md`）、SES のバウンスの扱い（ADR-30） |
| `/blog/ma-tool-comparison-sme/` | 21 位（表示 11） | 同上 | 同上。MA と問い合わせ窓口（Chatwoot）を n8n でつないだ理由（ADR-05） |
| `/blog/sme-seo-where-to-start/` | 19 位（表示 16） | 一般論の整理だけ | 「このサイトで実測したこと」: GSC の表示とクリックの内訳（この文書の 1 節。語句は書かない）、Lighthouse の SEO 1.0 を守る仕組み、URL の末尾スラッシュの統一と 301 |
| `/blog/free-crm-comparison/` | 12 位（表示 2） | 表示が少なく判断できない | 当面は直さない（表示 50 未満） |
| `/blog/scattered-inquiries/` | 表示なし | — | 当面は直さない |

**新しく書く記事の候補**（3。2026-12-10 の `get_keyword_metrics`。月間検索数 / KD）: `n8n 使い方`（480 / 0）、`ひとり情シス`（480 / 0）、`バイブコーディング とは`（320 / 5）、`chatwoot`（390 / 0。指名寄りの意図）、`mautic`（210 / 6）、`strapi 日本語`（30 / —）。どれも自社で動かしているか提供している手法で、運用記録から一次情報を書ける。`R2` が `E-01` として採否を決める（`keyword-researcher` が候補を書く）。

## 4. インデックス未登録の件

`docs/data/GoogleSearchConsole/comegin.com-Coverage-2026-12-10.xlsx`（12-07 時点で未登録 27・登録済み 24）と、URL 検査（`inspect_urls`）で確かめた。

**sitemap の 24 URL はすべて「送信して登録されました」**（12-10 に全件を検査）。未登録 27 件は、sitemap に載せていない URL の変種で、**すべて設計どおり**だった。

| 理由（件数） | 該当する URL（検査の参照元から特定） | 原因 | 対応 |
|---|---|---|---|
| ページにリダイレクトがあります（10） | 末尾スラッシュの無い URL（`/services/consulting`・`/legal/privacy`・`/sitemap`・`/accessibility` など） | 11-04 に CloudFront 関数で 301 を入れる前に、内部リンクがスラッシュ無しで、Google が両方を見つけていた | 不要。正しい形（301 で正の URL へ）。**「修正を検証」を押さない** |
| 代替ページ（適切な canonical タグあり）（10） | `/contact/?cta=…&from=…` などのクエリ付きの URL | 全ページのヘッダー・フッター・CTA の「無料相談」が、計測用のクエリ（`cta`・`from`・`service`）付きでリンクしている。canonical はクエリを外した `/contact/` | 不要（canonical で正しくまとまっている）。下の 4.1 |
| noindex タグによって除外されました（6） | `/contact/thanks/`（相談の完了画面）と、404 の画面が出た URL の候補 | 意図して noindex にしている画面（01-content-spec §1.1） | 不要。sitemap にも載せていない（`astro.config.mjs` の filter） |
| 見つかりませんでした（404）（1） | 消した URL（11-02 まで配信していた試験記事 `verify-*` など） | 存在しない URL に 404 を返している | 不要（正しい応答）。内部リンクから消えていれば Google はやがて見に来なくなる |

- エクスポートには理由ごとの件数しか無く、URL の一覧が無い。noindex と 404 の URL を確かめるときは、Search Console の「ページ」→ 理由の行を押すと例の URL が出る
- 「重大な問題」と出ているが、Search Console は「登録されなかった理由」を一律にこの見出しで出す。sitemap の URL が全件登録されているので、**直すべき未登録は無い**

### 4.1 しなくてよいが、やるなら（クエリ付きのリンク）

`/contact/?cta=…` の変種は、Google が見つけてクロールする分だけクロールの予算を使う（24 ページのサイトでは実害は無い）。なくすなら、CTA の文脈（`cta`・`from`）をクエリでなくクリックの時点で `sessionStorage` に置き、フォームの hidden に移す形に変える。フォームの `page_url`・`cta_id`（DD-02 の 5.3）と PostHog の計測の両方に触れるため、今回は変えない。

## 5. 改善ループ（`daily-propose`）への反映（2026-12-15）

1〜5 を、毎日 04:30 の `daily-propose`（`proposal-writer`）が提案を選ぶ規則にも入れた。観測（`daily-observe-seo`）が内訳と帯を残し、提案がそれを読み、作用（`cycle-apply-content` の `content-writer`）が本文と照らす、の 3 段がそろった。

| 段 | 定義 | 1〜5 の観点で変えたこと |
|---|---|---|
| 観測 | `seo-auditor`・`daily-observe-seo.yaml` | 指名・演算子・一般と順位の帯の件数、一般検索のページ別の表（2026-12-10） |
| 提案 | `proposal-writer`・`daily-propose.yaml` | 候補の優先順に「検索からの流入を増やす記事の書き直し」を足した（`LH-seo` と a11y の次）。10 位以内・表示 50 以上は説明文の書き換え、11 位以下・表示 10 以上は順位を上げる書き直し。`change.description` に、指標・一次情報の材料のパス（実在を確かめる）・タイトルの約束・狙う語（一般語に寄せない）・結論を先に、を指示として書く。外部のリンクを得る提案はしない（2026-12-15） |
| 作用 | `content-writer`（E-13 モード） | 自社の運用記録の節・タイトルの約束・冒頭のリード・description 50〜80 字（2026-12-10） |

- `proposal-writer` は記事の本文を読めない（Strapi のツールを持たない）。本文に何が足りないかを決めつけず、`content-writer` が本文と照らす**観点**を書く。この文書の 3 節に記事の行があれば材料として写してよいが、根拠（`evidence[]`）は `E-12` だけ
- 11 位以下の下限（表示 10 以上）は 2026-12-15 に決めた（DA-02 の 4.3 の注記）
- **効くのは、内訳のキーを持つ `E-12` ができてから。** 2026-12-10 より前の観測には内訳が無いので、main へのマージ → `daily-observe-seo` の 1 回目 → 同じ日の `daily-propose` の順で効き始める
- 同じ記事・同じ `change.kind` の提案は、却下されても二度と起票されない（検査 4。2026-12-30 から、その記事の企画が Strapi に無いときだけ例外）。説明文の書き換えと順位を上げる書き直しはどちらも `content_rewrite` なので、**1 本の記事に通るのはどちらか 1 回**。承認者（`R2`）は却下の前に `change.description` の範囲を直させるほうがよい

## 6. 人が行うこと（残り）

- ビルドと配信（`frontend/verdant-virgo`。4.14）。「この記事の要点」が出ることを本番で確かめる
- `pnpm a11y` で新しい部品の違反が 0 であることを確かめる（このセッションでは実行していない）
- エージェント定義と定期実行の変更は、main にマージされてから次の実行に効く（ADR-18）
- `docs/runbooks/02-external-signals.md` の 2〜5
- OpenSEO のプロジェクトの文脈（事業の説明・目標・立ち位置・書き方）が空。事実を確かめて人が入れる（`update_project_context`）
