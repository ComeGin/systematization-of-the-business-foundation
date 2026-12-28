# キャンペーンの作成・送信・結果の観測を改善ループで回す（承認の OK による自動送信）の設計

2026-12-24。ユーザーとの対話（brainstorming）で決めた。前提は `docs/superpowers/specs/2026-11-09-improvement-cycle-design.md`（以下「周の設計」）の 5.3・5.8・5.10・5.11 と ADR-31・ADR-32。

〔2026-12-28 の注記: 送信の自動化（OK が送信の予約になること・条件・検査 16）は今も同じ。変わったのは作る側で、キャンペーンの項目はメールとキャンペーンだけになり、記事と配布ファイルは `distributable` の別の項目で先に公開する。紹介する記事は公開・配信済みなので、送信の条件の「記事の公開」は、OK のときに満たしていることが多い。配布物の改訂のお知らせも、このメールの仕組みで送る。[ADR-39](../../RequirementDefinition/AA/05-application-decisions.md)〕

## 1. 意図（なぜ作るか）

ユーザーの言葉: **「キャンペーン内容の作成・送信を再帰的に自己改善しながら自動送信したい」**。

周の設計で、キャンペーンの作成（③ `cycle-campaign`）・承認（④）・送信の手順の表示（⑤）・送信の確認は実装済みである。しかし次の 3 つが欠けていて、ループとして回らない。

| 欠け | 今の状態 |
|---|---|
| 作成のジョブが動かない | `cycle-campaign`・`campaign-asset-upload` が `enabled: false`。`cycle-campaign` の 04:00 は本番の Mautic の夜間停止（0:00〜7:50。`cloud/README.md` の 4.11）と重なる |
| 送り先が無い | `email_optin = true` のセグメントが開発・本番のどちらにも無い（setup が作るのは `mql` だけ） |
| 送った結果が戻らない | 開封・クリック・配信停止・UTM 付きの流入を観測する経路が無い。`proposal-writer` の `email_campaign` の `expectation.metric` は「Mautic の開封・クリックなど」と書いてあるが、DA-02 にその指標が無い |

加えて、**送信（Mautic でメールとキャンペーンを公開すること）を人が Mautic の管理画面で行う**設計（ADR-31）を、**「改善ループ」画面の OK を押せば、条件がそろった時点で監視アプリが送る**形に改める。

## 2. 目標・非目標・反目標

### 目標

1. `email_campaign` の E-13 から、作成 → OK → 送信 → 送信の確認 → 結果の観測（E-12）→ 次の `email_campaign` の E-13 の根拠、が 1 周で通る。
2. 人の操作は「作成のジョブを日中に手動で起動する」「OK を押す」「記事を公開して配信する」（記事の公開と配信は今のまま人）だけ。**Mautic の管理画面を開かずに送信まで進む。**
3. 送った結果（送信数・開封率・クリック率・配信停止率・バウンス率・UTM 付きの流入・流入からの CV）が E-12 になり、`proposal-writer` が次の提案の根拠と歯止めに使う。

### 非目標

- 記事の公開・配信（S3 への同期）を自動にすること。今のまま人が行う（ADR-31 は記事と配信について変えない）。
- エージェントに送信（公開）の権限を渡すこと。送るのは監視アプリのサーバー側（control-plane）の決まった処理だけ。
- OK を押さずに送ること（承認なしの自動送信。対話で C 案として退けた）。
- メールの AB テスト（件名の出し分けなど）。ADR-35 で AB テストは保留している。
- 送信の時刻の最適化・コンタクトごとの出し分け・ナーチャリングの多段のステップ（1 キャンペーン 1 通のまま）。

### 反目標（技術的に動いても失敗とみなすもの）

- **OK を押したときに画面で見た内容と、実際に送られる内容が違う。**（OK の後にメール・キャンペーン・セグメントが変わっても送ってしまう）
- **お知らせメールを希望していない人、配信停止した人に届く。**（特定電子メール法。BA-04 の「`email_optin = true` の人だけ」）
- エージェント（Claude Code）が送信の資格情報に届く、またはそれを使える。
- 同じセグメントへ短い間隔で何通も届く。配信停止が増えているのに次の提案が止まらない。
- 送信が夜間（Mautic の停止中）に試みられて失敗し続ける、または失敗が画面に出ずに黙って残る。
- 結果の E-12 に個人情報（メールアドレス・氏名・個々のコンタクトの行動）が書かれる（E-12・E-13 は GitHub に越境する。DA-05）。

## 3. 制約（既存の決定で、変えないもの）

- **エージェントの権限**: 公開・送信・配信の資格情報をエージェントに渡さない。新しい資格情報は監視アプリのサーバー側にだけ置き、エージェントの実行環境に引き継がない（TA-07 の 7 節、`backend/control-plane/src/runner/hooks.ts`）。`campaign-planner` のトークンとフックは、メールとキャンペーンの未公開の作成だけに絞ったまま変えない。
- **E-13 を書けるのは `proposal-writer` だけ**（起票の主体を 1 つに集める）。観測は E-12、実行の記録は E-15。
- **本番の Mautic は 0:00〜7:50 に止まる**（`cloud/README.md` の 4.11）。Mautic に触る処理は日中に動かす。
- **Mautic の更新は PATCH 相当だけ**（PUT は存在しない ID で新規作成するため使わない。`.claude/CLAUDE.md`）。
- メールは `emailType: "template"` で、送信先はキャンペーンの `lists` だけで決まる。**メールを公開しただけでは送られず、キャンペーンを公開した瞬間が送信の開始**（`campaign-planner.md` の「3. Mautic のメール」）。
- 画面・E-12・E-13・SUMMARY に個人情報を出さない。送信先は件数とセグメント名だけ（周の設計の 5.5、`src/pii.ts`）。
- 周の項目の「反映」の数え方（周の設計の 5.10）: `campaign` は送信が確かめられた（`confirmed`）時点で反映済み。反映した日が属する周に数える。

## 4. 手法（Approaches）

### 4.1 送信を誰が始めるか（ユーザーが B を選んだ）

| 案 | 送信を始めるもの | トレードオフ |
|---|---|---|
| A. 今のまま | 人が Mautic の管理画面でメールとキャンペーンを公開する | 送信の部分は変わらない。Mautic を開く手間が残り、「自動送信」にならない |
| **B. 承認の OK で送る（採用）** | 「改善ループ」画面の OK の後、監視アプリのサーバー側が Mautic の API で公開する | 送ってよいかの判断は人に残し、操作だけを自動にする。公開の資格情報を control-plane に置く。ADR の改訂が要る。誤った OK はそのまま送られる |
| C. 承認なしで送る | 作成から送信まですべてシステム | 取り消せない送信が人の確認（送信先の件数・特定電子メール法）を通らない。AA-04 の承認ゲート（`R3`）を外すことになる |

### 4.2 B の中で、送信がいつ始まるか（ユーザーが B1 を選んだ）

OK の時点では記事がまだ公開されていない（メールのリンク先が 200 を返すのは、人が記事を公開し、配信した後）。

| 案 | 内容 | トレードオフ |
|---|---|---|
| **B1. OK で送信を予約する（採用）** | OK は「条件がそろったら送ってよい」という意味になる。監視アプリは、配信の項目が `confirmed` になった直後と、毎日の運用の `campaign-send` を手動で起動したときに条件を確かめ、そろっていれば送る | クリックは OK の 1 回だけ。OK から送信まで時間が空くので、その間の変化を送信の直前に確かめる必要がある（6.3 の「指紋」） |
| B2. 送信のボタンを別に出す | OK は今のまま。リンク先が 200 になったら「送信する」ボタンを出し、押すと送る | 送る直前にもう一度見られるが、クリックが 2 回になる |

## 5. ユーザーが決めたこと（この形で作る）

1. 送信は B1（OK で予約し、条件がそろったら監視アプリが送る）。
2. `cycle-campaign`・`campaign-asset-upload` は**日中に手動で起動する**。監視アプリの「毎日の運用」に並べる。**`enabled: false` ＋ `daily_manual: true`**（毎日の運用のほかのジョブと同じ。7.1）。
3. 送信先にする `email_optin = true` のセグメントを作る。
4. 送った後の結果（開封・クリック・配信停止・UTM 付きの流入）を観測し、次の提案の根拠にする経路を作る。
5. **クリックは Mautic で数える。** 本番の Mautic の「Disable trackable urls」を No に戻し、メールのリンクを Mautic の `/r/` で中継する（2026-11-25 に夜間の停止に合わせて Yes にしていた）。**夜間（0:00〜7:50）はメールのリンクが 503 になることを受け入れる**（7.8）。
6. **SES のメールの種類を `MARKETING` に変える**（いまは本番アクセスの申請のときの `TRANSACTIONAL`。2026-12-24 に AWS で確かめた: 本番アクセスは承認済み〈`GRANTED`〉、送信は有効）。変更はユーザーが行う。
7. **バウンスと苦情を Mautic の配信停止に返す処理（ADR-30 の `ses-feedback`）をこの計画で作る**（7.9）。**`ses-feedback` が本番で動くまで、`campaign-send` は送らない**（6.2 の 0 番）。

## 6. 全体の形

```mermaid
flowchart LR
    OBS["① 観測<br/>analytics-reporter<br/>（メールの結果も）"] --> E12["E-12<br/>source: analytics"]
    E12 --> PW["② proposal-writer<br/>email_campaign の E-13"]
    PW --> CC["③ cycle-campaign → campaign-asset-upload<br/>（毎日の運用。日中に手動）"]
    CC --> OK["④ 改善ループの画面で OK<br/>（指紋を記録＝送信の予約）"]
    OK --> HUMAN["人: 記事を公開・配信<br/>（今のまま）"]
    HUMAN --> DEP["deploy の項目が confirmed"]
    DEP --> SEND["⑤ campaign-send<br/>条件を確かめて Mautic で公開"]
    MANUAL["毎日の運用:<br/>campaign-send を手動で起動"] --> SEND
    SEND --> CONF["送信の確認<br/>isPublished・sentCount → confirmed"]
    CONF --> OBS
```

### 6.1 周の項目（`campaign`）の状態

今の状態の名前（コードでは `preparing` → `awaiting_review` → `approved` → `executed` → `confirmed` / `failed_check`。この設計書の「draft」「pending_approval」はそれぞれ `preparing`・`awaiting_review`）は変えない。変わるのは `approved` から `executed` へ進める主体だけである。

| 状態 | 今 | この設計の後 |
|---|---|---|
| `approved`（OK 済み） | 画面に ①②③ の手順を出し、人が Mautic で公開してから「実行した」を押す | 画面に ①②（記事の公開・配信）の手順と、**「送信の予約中」と、そろっていない条件の一覧**を出す。③（Mautic で公開）は出さない |
| `executed` | 人が「実行した」を押した | **`campaign-send` が Mautic で公開を終えたとき**に、監視アプリが進める |
| `confirmed` | 確認の処理（`confirm.ts`）で、メールとキャンペーンが `isPublished` | 同じ。`campaign-send` の直後に確認の処理を続けて走らせる |

`campaign` の項目では、人の「実行した」を受け付けない（押せるのは他の種類の項目だけ）。**差し戻し**（OK の取り消し）は今のまま `approved` のあいだ押せる。差し戻せば予約は消え、送られない。

### 6.2 送信の条件（すべてそろったときだけ送る）

`campaign-send` は、`approved` の `campaign` の項目それぞれについて、次をこの順に確かめる。1 つでも欠ければ、その項目は送らず、欠けた条件を項目の理由（画面の「そろっていない条件」）に書いて `approved` のまま残す。**失敗ではなく「待ち」**として扱い、次のきっかけでまた確かめる。ただし **5・6・9 番**（内容が変わった・送り先が違う）は時間が経っても直らないので、待ちではなく `failed_check` にする。

| # | 条件 | 確かめ方 |
|---|---|---|
| 0 | 前提がそろっている | `ses-feedback` が本番で動いている、SES のメールの種類が `MARKETING`、Mautic のクリックの追跡が有効（7.8）、の 3 つが setup で済みと記録されている。監視アプリの設定 `CONTROL_CAMPAIGN_SEND_READY=yes` で受け取る（`frontend/next-js/setup/prod/index.mjs`〈`setup/frontend.mjs` が呼ぶ〉が、本番の setup の状態の 3 つがすべて済みのときだけ書く。値の正本は setup の状態）。無ければ `campaign-send` は見送り（skipped）、画面に「送信の前提（バウンスと苦情の処理・メールの種類・クリックの追跡）が済んでいない」と出す |
| 1 | 送信の時間帯の中 | JST の**毎日 8:00〜23:00**（ユーザーの決定。2026-12-24 に 9:00〜23:00 と決め、2026-12-25 に始まりを 8 時に改めた〈毎日の運用を始める 8 時に合わせる。Mautic は 7:50 に起動している〉。曜日は問わない。夜間停止〈0:00〜7:50〉の外で、23 時より後に送り始めると Mautic の定期処理が停止までに送り終えない恐れがあるため 23 時で切る） |
| 2 | 記事と配布ファイルが公開サイトに出ている | 記事の URL と配布ファイルの URL が `SITE_URL` で 200（今の `confirm.ts` の `campaign` の検査と、`urls.ts` の「確かめ済みの deploy に含まれる記事の URL」と同じ判定を使う） |
| 3 | Mautic に届く | 公開の資格情報でトークンが取れ、メールとキャンペーンが読める |
| 4 | メールとキャンペーンがまだ未公開 | どちらも `isPublished: false`。どちらかが既に公開済みなら、送らずに確認の処理へ回す（人が管理画面で公開した場合を含む） |
| 5 | キャンペーンが送るのは作ったメールだけ | `email.send` のイベントの `properties.email` が項目のメールの ID と同じ（今の `previews.ts` の I4 と同じ検査） |
| 6 | 送信先がお知らせ希望のセグメントだけ | キャンペーンの `lists` が `email-optin`（7.2）の 1 つだけ。**セグメントのフィルターに `email_optin = true` と配信停止の除外が今も入っていて、セグメントが公開（`isPublished`）・全体向け（`isGlobal`）である**ことを API で読んで確かめる（公開・全体向けは 2026-12-25 の実装のレビューで足した。未公開だと cron がセグメントを更新しない）。**`email_campaign` の送り先は `email-optin` だけ**とし、提案（7.7）と作成（`campaign-planner`）の段階でも、ほかのセグメントを指すものは通さない |
| 7 | 送信先が 1 件以上 | セグメントのコンタクトの件数が 1 以上（件数だけを読む。個票は読まない） |
| 8 | 送りすぎていない | 同じセグメントに、直近 14 日以内に `campaign-send` が送った記録（E-15）が無い |
| 9 | OK のときから変わっていない | 6.3 の指紋が、OK のときに記録したものと同じ |

9 番が違ったら、項目を `failed_check`（理由「OK の後にメール・キャンペーン・セグメントのどれかが変わった」）にし、送らない。この理由の `failed_check` の項目は、次の `cycle-collect` が Mautic から中身と指紋を作り直し、「承認待ち」に戻す。人はもう一度 OK を押す（Claude の判断。2026-12-24 の計画づくりで、差し戻し〈`rejected`〉は終わりの状態で、その E-13 は選び直されないと分かったため、差し戻しを経ずに作り直す形にした。差し戻しは今のまま取り消しの意味）。

### 6.3 指紋（OK のときに画面で見たものと、送るものが同じであること）

**指紋は、画面の中身（preview）を組み立てるとき（`cycle-collect` が Mautic から読むとき）に一緒に作り、中身と同じ項目に記録する。** OK は今の仕組みで、その版の中身（`expectedUpdatedAt`）に結ぶ。こうすると、OK のときに Mautic を読まずに済み（夜間でも OK を押せる）、画面に出した中身と指紋が必ず同じ時点のものになる。画面には、指紋に入れた欄のうち人が判断に使うもの（件名・差出人・本文・送信先のセグメントと件数）を出す（今の画面に無い差出人などは足す）。

指紋は次の値から作る（SHA-256）。

- メール: `id`・`name`・`subject`・`fromName`・`fromAddress`・`replyToAddress`・`customHtml`・`plainText`・`emailType`
- キャンペーン: `id`・`events`（種類・`properties.email`・トリガーの設定）・`lists`（セグメントの ID）
- セグメント: `id`・`filters`
- 画面に出した送信先の件数（記録はするが、指紋には含めない。件数はフォームの送信で日々変わるため）

送信の直前（6.2 の 9 番）に同じ値から指紋を作り直し、比べる。指紋に入れる欄の正確な一覧は、作る人が Mautic の API の応答を見て決める（7 節）。ただし**本文・件名・差出人・送信先・送るメールの対応が変わったら必ず違う指紋になる**ことは守る。

2026-12-25 の実装のレビューで、上の不変条件を守るために次を決めた（正本は `backend/control-plane/src/cycle/fingerprint.ts` の型のコメント）。

- 指紋の欄を広げた: メールの `preheaderText`・`sendToDnc`・`useOwnerAsMailer`・`dynamicContent`・`bccAddress`・`assetAttachments`（ID）・`headers`・`lists`・`publishUp`/`publishDown`・`utmTags`・`unsubscribeForm`・`language`・`template`、キャンペーンの `publishUp`/`publishDown`・`allowRestart`・`republishBehavior`、イベントの送る日時の欄・`properties.email_type`・`decisionPath`・`parent`、セグメントのフィルターの `glue`。
- **指紋を作らない（OK できない）メール**: A/B・翻訳の子メールを持つもの、自分が A/B・翻訳の子であるもの、配信の設定のページ（`preferenceCenter`）を設定したもの（API がページの ID を返さず、差し替えを見られないため）。画面には「OK できない」と原因の一覧を出す。
- 添付は ID だけを見る。同じアセットの中身の差し替えは指紋に出ない（限界）。

### 6.4 送る処理（公開の順番）

1. メールを公開する（PATCH で `isPublished: true`）。`template` のメールは、公開しても単独では送られない。
2. キャンペーンを公開する（PATCH で `isPublished: true`）。**ここで送信が始まる。**
3. 項目を `executed` にし、E-15 に送信の記録（項目の ID・`proposal_id`・メールとキャンペーンの ID・セグメントの名前と件数・時刻）を残す。**この時刻（キャンペーンを公開した時刻）を `sent_at` とし、14 日の間隔（6.2 の 8 番）と観測（7.6）の起点にする。**
4. 続けて確認の処理（`confirm.ts`）を走らせ、`confirmed` にする。**`confirmed`（＝反映済み）の判定は今のまま `isPublished` だけ**で、`sentCount` は待たない（公開の直後は 0 で、実際の送信は Mautic の定期処理が行うため）。`sentCount` は画面に出すだけにし、送った件数は観測（7.6 の `EMAIL-sent`）で数える。

1 が成功して 2 が失敗したときは、送られていない（`template` のメールだけが公開済み）。項目は `approved` のまま、理由に「キャンペーンの公開に失敗した」を書き、次のきっかけで 2 からやり直す（4 番の条件は「キャンペーンが未公開」で判定する）。この場合だけ、メールが公開済みでも 4 番を満たすとみなす。

キャンペーンを公開した後、Mautic が実際にメールを送るのは、Mautic 側の定期処理（キャンペーンの更新・起動）が動いたときである。本番の Mautic でこの定期処理がどう動いているか（間隔・夜間停止との関係）は、作る人が `cloud/` を見て確かめ、送信の開始から実際に届くまでの遅れを `ops/README.md` に書く。

### 6.5 きっかけ

| きっかけ | 内容 |
|---|---|
| 配信の項目が `confirmed` になった直後 | 配信の確認の処理（`confirm.ts` の `deploy`）が `confirmed` にした後、続けて `campaign-send` の判定を走らせる。配信を確かめるのは人の操作の後なので日中になる |
| 毎日の運用の `campaign-send` の手動の起動 | 新しい builtin のジョブ `campaign-send`（7.4）を、監視アプリの「毎日の運用」から人が起動する。条件のどれか（時間帯・送りすぎ）で待っていた項目を送るため |

**定期実行（cron）では起動しない**（`enabled: false`。夜間に動かすと Mautic が止まっているため。毎日の運用のほかのジョブと同じ扱い）。

## 7. 各部分

### 7.1 作成のジョブを「毎日の運用」に並べる

- `ops/schedules/cycle-campaign.yaml`・`campaign-asset-upload.yaml` に `daily_manual: true` を足し、**`enabled: false` のままにする**（ユーザーの決定。`enabled: true` にすると定期実行も登録され、Mautic の停止中に起動して失敗する。手動の起動は `enabled` に関係なく動く〈`scheduler.ts`〉。毎日の運用のほかのジョブと同じ）。`overview` と冒頭のコメントを、日中に手動で起動する運用に書き直す。
- `cycle-campaign` を手動で起動したときは、`cycle_days` を見ない（`engine.ts` の今の動き）。1 回の起動で 1 件の E-13 を扱うのは今のまま。

### 7.2 送信先のセグメント `email-optin`

- 名前と alias: `email-optin`（`proposal-writer` が `segment:email-optin#<テーマ>` と書くため、英小文字とハイフンだけにする）。説明: 「お知らせメールを希望した方（`email_optin = true`）。配信停止の方を除く」。
- フィルター: `email_optin` が true、**かつ** メールの配信停止（Do Not Contact）が無い。Mautic は送信のときにも配信停止の人を除くが、セグメントの件数（画面に出す送信先の件数）を実際に届く人数に合わせるため、フィルターでも除く。フィルターの書き方（Mautic のフィルターの `field` の名前など）は作る人が開発環境で確かめる。
- 作る場所: `backend/mautic-system/dev/setup/index.mjs` に `SEGMENT_EMAIL_OPTIN` を足し、`ensureSegment` を `mql` とこのセグメントの 2 つに対応させる。状態のキーは `MAUTIC_SEGMENT_ID_EMAIL_OPTIN`。本番のモジュール（`dev/setup/prod/index.mjs`）も同じ関数で作り、`--check` の確認に足す。
- `isGlobal: true`・`isPublished: true`（`mql` と同じ）。
- 介護・障がい福祉の法人・事業所という読み手（周の設計の 5.8.1）は、無料相談の申込者そのものなので、業種で絞るセグメントは作らない（Claude の判断）。

### 7.3 送信の資格情報

- **Mautic の API の資格情報は、だれのものでも上流の権限が管理者になる**（`onprem/README.md`。client_credentials は管理者が作ったときだけ付き、Mautic 側のロールで絞れない）。そのため送信の資格情報も管理者の権限になることを受け入れ、**絞りは呼ぶ側（control-plane）で行う**（Claude の判断）:
  - 送信の資格情報を使うクライアントは別のモジュールにし、呼べる API を固定の許可リストにする: メール・キャンペーン・セグメントの 1 件の読み取り（GET）、セグメントの件数の読み取り、メールとキャンペーンの PATCH（本文は `{"isPublished": true}` だけ）。それ以外のパス・メソッド・本文はクライアントの中で拒否する。テストで固定する。
  - 送信の資格情報は、送信の処理（`campaign-send`）からだけ使う。画面の中身の組み立て・確認の処理は、今の参照専用の資格情報のまま。
- API の資格情報は Mautic の管理画面でしか作れない。本番の setup（`dev/setup/prod/index.mjs`）は、作り方の手順を出して止まる（今の API 資格情報と同じ扱い）。用途ごとに分けるので、`ses-feedback` 用（7.9）とも別に作る。
- 監視アプリの設定に `CONTROL_MAUTIC_PUBLISH_CLIENT_ID`・`CONTROL_MAUTIC_PUBLISH_CLIENT_SECRET` を足す（URL は今の `CONTROL_MAUTIC_URL` を共用）。今の参照専用の `CONTROL_MAUTIC_CLIENT_*` とは**分ける**（片方を失効しても、もう片方を止めないため。`mautic-prod` と `mautic-prod-ro` を分けたのと同じ理由）。設定に無ければ `campaign-send` は見送り（skipped）、画面の項目に「送信の資格情報が無い」と出す。
- この 2 つの変数をエージェントの実行環境に渡さないこと、エージェントのファイルツールから届かないことを、今の守り（TA-07 の 7 節・`hooks.ts`）で確かめ、テストで固定する。
- `frontend/next-js/setup/prod/index.mjs`（`setup/frontend.mjs` が呼ぶ。監視アプリの環境の用意）と `frontend/next-js/.env.example` に変数を足す。

### 7.4 `campaign-send`（新しい builtin）

- `ops/schedules/campaign-send.yaml`: `kind: builtin`・`builtin: campaign-send`・`enabled: false`・`daily_manual: true`・`stage`（送信の段。周の設計の段の名前に合わせて作る人が決める）。cron は形のために置く（使われない）。
- 処理: 6.2〜6.4。対象は `approved` の `campaign` の項目すべて（古い順）。1 回の起動で送るのは**最大 1 件**（Claude の判断。同じ日に複数のキャンペーンが届かないようにする。8 番の条件は同じセグメントだけを見るため、別の歯止めとして置く）。
- 配信の確認の直後（6.5）にも、同じ関数を呼ぶ。
- 実行記録（E-15）: 送った・待ち（条件の番号）・失敗、を項目ごとに 1 行。SUMMARY は「PRP-xxxx を送った（セグメント email-optin、N 件）」「送れる項目は無い（待ち 2 件: 条件 1）」の形。個人情報を書かない。
- 送信を始めたことの通知は足さない。画面と実行記録で見る（Claude の判断）。

### 7.5 画面（「改善ループ」）

- `campaign` の項目の OK の確認に「OK を押すと、記事の公開と配信の後に、監視アプリがこの内容を送ります（毎日 8:00〜23:00）。送信は取り消せません」を出す。送信先のセグメント名と件数は今のまま出す。
- `approved` の `campaign` の項目に、「送信の予約中」と、6.2 のそろっていない条件（番号と文）を出す。送った後は送信の時刻と `sentCount` を出す。
- 手順（`commands.ts` の `campaignSteps`）から ③（Mautic で公開）を外し、①（記事を公開）②（配信を待つ）だけにする。
- `campaign` の項目の「実行した」を出さない。
- `stage-guide.ts` の説明を新しい流れに直す。

### 7.6 結果の観測（`analytics-reporter` に「メール」を足す）

**だれが**: 今の `analytics-reporter`（毎日の運用にある `daily-observe-analytics`）に、メールの節を足す（Claude の判断。新しいエージェントを作らない。Mautic の参照専用の MCP と GA4 をすでに持っている）。

**どのメールを見るか**: エージェントは E-15（周の項目）を読めない。監視アプリが `daily-observe-analytics` のプロンプトの末尾に、直近 35 日に送った（`confirmed` の）キャンペーンを 1 行ずつ渡す（今の `PRP:`・`SITE_URL:` の行と同じ仕組み）。

```
SENT: proposal_id=PRP-2026-0007 email_id=12 campaign_id=5 segment=email-optin sent_at=2026-12-24T10:12:00+09:00 article_path=/blog/xxx/
```

行が無ければメールの節は「送ったキャンペーンが無い」として何も書かない（`fetch.outcome` は `empty_but_ok`）。

**指標**（DA-02 に足す。定義の詳しい式は作る人が DA-02 の形で書く）:

| 指標 ID | 定義 | 出どころ |
|---|---|---|
| `EMAIL-sent` | 送った件数 | Mautic の `email_stats`（`email_id` ごと） |
| `EMAIL-open-rate` | 開封した件数 / 送った件数 | `email_stats.is_read`。**参考値**（端末の自動読み込みで実際より高く出る。判断の主には使わない） |
| `EMAIL-click-rate` | メールのリンクを押した人の数（重複を除く） / 送った件数 | Mautic のリンクの追跡の記録（7.8 で追跡を有効に戻した後の送信だけ。`page_hits` の `email_id` か、リンクの追跡の記録のどちらを使うかは作る人が開発環境で確かめる）。**夜間（0:00〜7:50）に押されたリンクは 503 になり数えられない**ことを本文に書く |
| `EMAIL-unsubscribe-rate` | そのメールから配信停止した件数（理由「配信停止」。`ses-feedback` が苦情で付けたものを含む） / 送った件数 | `lead_donotcontact`（`channel = email`・`channel_id = email_id`、理由 `1`） |
| `EMAIL-bounce-rate` | 届かなかった件数 / 送った件数 | `email_stats.is_failed` と、`ses-feedback` が付けた理由「バウンス」（`2`）の配信停止。`ses-feedback` が DNC にメールの ID（`channel_id`）を付けられるか（SES のイベントから送ったメールを特定できるか）は作る人が確かめる。付けられなければ、送信日から 7 日のあいだに `email-optin` のコンタクトに付いた理由 `2` の件数で数え、その旨を本文に書く |
| `EMAIL-sessions` | `utm_campaign = <proposal_id>` のセッション数 | GA4（OpenSEO の `get_google_analytics_traffic_acquisition` のキャンペーンの内訳。取れなければ、キャンペーンの記事のランディングと `source_medium = mautic / email` の組み合わせで代える。どちらで取れるかは作る人が確かめる） |
| `EMAIL-cv` | 送信から 30 日のあいだの、キャンペーンの記事の CTA から来た無料相談のフォーム送信（畳み込み後） | Mautic のフォーム送信の `page_url` がキャンペーンの記事のパス（DD-02 の 5.3。CTA を押したページが入る） |

- 期間は送信日から 30 日（`judge_after` と同じ）。30 日に満たないあいだは、その日までの値を書き、`measured_at` と「送信から N 日」を本文に書く。
- `target_ref` は `mautic_email:<email_id>`、本文に `proposal_id` とセグメント名を書く。
- **個票を読まない・書かない**。`email_stats` などは件数の集計だけに使う（`mautic_query_stats` の応答に個人の行が入るときも、数えるのに使うだけで書かない）。`analytics-reporter.md` の禁止事項に、メールの節の分を足す。
- `analytics-reporter` のツールは今の `mautic_query_stats`・`mautic_run_report`・GA4 で足りる見込み。足りなければ作る人が最小のツールを足す（書き込みのツールは足さない）。

### 7.7 次の提案に戻す（`proposal-writer`）

- 根拠: `email_campaign` を起票するとき、同じセグメントの直近の `EMAIL-*` の E-12 があれば `evidence[]` に入れ、本文の「背景」に前回の結果（クリック率・配信停止率・流入・CV）と、今回変えること（テーマ・件名・記事の切り口）を書く。開封率は参考値として扱い、判断の主にしない。
- `expectation.metric` は `EMAIL-click-rate`（主）。CV に結びつけたい提案では `EMAIL-cv`。`baseline` は同じセグメントの直近の値（無ければ `null` と書き、初回であると本文に書く）。
- **歯止め（新しい検査 16。「止める」）**: 同じセグメントの直近 14 日以内の `EMAIL-*` の E-12（`measured_at` が最新の 1 件）で、次のどれかに当たるとき、そのセグメントへの `email_campaign` を起票しない（Claude の判断。しきい値は運用の後で見直す。根拠は DA-02 に書く）。`SUMMARY:` に「検査 16 で止めた」と書く。
  - `EMAIL-sent` が 50 以上で、`EMAIL-unsubscribe-rate` が **1% を超える**、または `EMAIL-bounce-rate` が **5% を超える**
  - `EMAIL-sent` が 50 未満で、配信停止が **2 件以上**、またはバウンスが **3 件以上**（母数が小さいうちは率ではなく件数で見る）
  - **解除**: 観測は送信から 30 日（期間の終わり。`measured_at` はデータが表す時刻）まで続き（7.6。`SENT:` の行は 35 日まで渡すが、30 日を過ぎた観測の `measured_at` は 30 日の終わりのまま）、検査 16 は `measured_at` が 14 日以内の E-12 だけを見るので、送信から約 44 日（30 日の観測の終わり + 14 日）で止めが解ける（2026-12-24 に「約 49 日」から直した。Ruling R24）。それより早く解く手段は作らない（Claude の判断。配信停止が増えたセグメントには間を空けるのが安全側）。
- 送りすぎ: 同じセグメントの `EMAIL-*` の E-12 で、送信日が 14 日以内のものがあれば、そのセグメントへの `email_campaign` を起票しない（「止める」。送信の側の 6.2 の 8 番と二重にする）。
- セグメント名: 「`E-12` や既存の `E-13` に出てくるセグメントの名前だけを使う」に、**`email-optin` は使ってよい**ことを書き足す。
- 「公開（送信）は人が行う」の段落を、「OK の後、記事の公開と配信が済むと監視アプリが送る」に改める。`rollback.procedure` は「送信の前は、改善ループの画面で差し戻すか、Mautic の管理画面で未公開のメールとキャンペーンを削除する。送信の後は取り消せない」とする。
- `docs/proposals/README.md` の `email_campaign` の説明も同じに直す。

### 7.8 クリックの追跡を有効に戻す（本番の Mautic）

- 本番の Mautic の Configuration → Email Settings → Message Settings の「Disable trackable urls」を **No** に戻す（ユーザーの決定。2026-11-25 に Yes にしていた）。設定は EFS の `config/local.php` にあり外から確かめられないので、今と同じく申告制にする。
- **夜間（0:00〜7:50）は、メールのリンクが `/r/` の中継で 503 になる。** これを受け入れる（ユーザーの決定）。配信停止の文言（`{unsubscribe_text}`）の夜間の案内と、返信での配信停止の受付（2026-11-25）は変えない。
- リンクの UTM（`utm_source=mautic`・`utm_medium=email`・`utm_campaign=<proposal_id>`）は今のまま付ける（Mautic の中継は行き先の URL のクエリを保つ。開発環境で確かめる）。
- 直すもの:
  - `backend/mautic-system/dev/setup/prod/index.mjs` の `nightEmailSteps`: 「Disable trackable urls を Yes にする」の手順を外す。代わりに新しい申告 `MAUTIC_PROD_TRACKABLE_URLS_DONE`（「Disable trackable urls を No に戻した」）と、その手順を足す。既存の `MAUTIC_PROD_NIGHT_EMAIL_DONE` は配信停止の文言だけの申告に意味を狭める（文言を直す）。
  - `setup/setup.conf.example`・`setup/status/steps.mjs`（設定の状況の画面）に新しい申告を足す。
  - `cloud/README.md` の 4.11 の「夜間の影響」: ①の「リンクを中継しない（Mautic のクリックの数はどこでも使っていない）」を、「2026-12-24 に中継を戻した。夜間はメールのリンクが 503 になる。クリックの数は `EMAIL-click-rate` に使う」に改める。
  - `.claude/agents/campaign-planner.md`: メールの本文の注意（夜間はリンクが開けない旨を本文に書くかどうか）。書くかは作る人が文面の規則（`01-content-spec.md`）を見て決める。

### 7.9 バウンスと苦情を Mautic の配信停止に返す（`ses-feedback`。ADR-30 の実装）

ADR-30（2026-10-28 決定済み・未実装）のとおりに作る。決定の中身は変えない。

- **流れ**: SES の設定セット `comegin-<env>`（`cloud/stacks/ses.yaml`）に EventBridge（既定のバス）の送り先を足し、`BOUNCE` と `COMPLAINT` だけを出す → EventBridge のルール → Lambda `ses-feedback`（VPC の外。ADR-26） → Mautic の REST API（公開のホスト `MktHost` の ALB の機械向けのルール。faq-bot と同じ経路）。
- **付ける状態**: 恒久的なバウンス（`Permanent`）は理由 `2`（バウンス）、苦情は理由 `1`（配信停止）で、`POST /api/contacts/{id}/dnc/email/add`。一時的なバウンスは何もしない。Mautic にそのアドレスのコンタクトが無ければ何もしない。送ったメールの ID を SES のイベントから特定できれば、DNC の `channelId` に付ける（7.6 の `EMAIL-bounce-rate` のため。作る人が確かめる）。
- **夜間の停止との関係**（ADR-30 の後に決まった夜間の停止〈2026-11-25〉への対応。この設計で足す）: 0:00〜7:50 は Mautic が止まり ALB が 503 を返す。**EventBridge → Lambda の直結では夜間に取りこぼす**（2026-12-24 に AWS の文書で確かめた: EventBridge は Lambda を非同期で呼び、関数のエラーの再試行は最大 2 回、イベントの保持は最大 6 時間）。そのため **EventBridge のルールのターゲットを SQS のキュー（`ses-feedback-queue`。SSE-SQS・保持 4 日）にし、Lambda はイベントソースマッピングで取りに行く**（ADR-30 の流れに 1 段足す。Claude の判断）。
  - 可視性タイムアウト 1,800 秒・`maxReceiveCount` 24（約 12 時間、夜間をまたぐ）。超えたら置き場（DLQ の SQS。SSE-SQS・保持 14 日）に移す。
  - Lambda は失敗したメッセージだけを返す（`ReportBatchItemFailures`。バッチの大きさ 10）。Mautic の 503・接続の失敗は失敗として返し、キューに残す。**401・403・408・429 とトークンの取得の失敗も失敗として返す**（権限や Secret の誤り・一時的な制限は直せば通るため。直すまでの分はキューに残り、24 回で置き場に移ってアラームが鳴る。2026-12-25 の実装のレビューで決めた）。それ以外の 4xx（コンタクトが無い以外）はログに件数と種別・状態コードだけを出して成功として扱う（何度やっても同じ結果になるため）。苦情のうち `complaintFeedbackType` が `not-spam` のものは何もしない。
  - 置き場にメッセージが入ったら CloudWatch のアラームで `ops` に知らせる（アラームの文にアドレスを載せない）。EventBridge のルールのターゲット（SQS への送り込み）の失敗にも同じ置き場を付ける。
  - ADR-30 の帰結の「宛先のアドレスは EventBridge・Lambda・置き場を通る」に、キュー（保持 4 日）が加わる。
- **認証**: この Lambda 専用の Mautic の API 資格情報（管理者が作る）を Secrets Manager の `comegin/<env>/ses-feedback/MAUTIC_CLIENT_ID`・`MAUTIC_CLIENT_SECRET` に人が入れる。
- **個人情報**: ログに宛先のアドレスを出さない（件数・種別・Mautic のコンタクト ID だけ）。SES のイベントを社内の通知に流さない。
- **作るもの**: `backend/ses-feedback`（自作の Lambda。`backend/faq-bot` と同じ形で、処理の本体と入口を分ける。Node・TypeScript・pnpm）、`cloud/stacks/services/ses-feedback.yaml`（関数・キュー・イベントソースマッピング・ルール・置き場・アラーム）、`ses.yaml` のイベントの送り先、`secrets.yaml` の Secret 2 つ、`cloud/deploy.mjs` の対象への追加（デプロイは人が行う）。`.claude/CLAUDE.md` の「自作」の表に行を足す。
- **開発環境**: 開発には SES が無い。処理の本体を単体テストで確かめ、Mautic の API を呼ぶ部分は開発の Mautic（本物）に向けた結合テストで確かめる（`integration-test-conventions` に従う。SES・EventBridge のイベントは作った値を入れる）。
- **setup**: 本番の setup に、`ses-feedback` の Secret が入っていること・スタックがあることの確認と、Mautic の API 資格情報の作り方の手順を足す。済んだら `MAUTIC_PROD_SES_FEEDBACK_DONE` を状態に置く（6.2 の 0 番の材料）。
- **順番**: `ses-feedback` を先に作る（6.2 の 0 番の前提で、送信の機能より前に本番で動いている必要がある）。

### 7.10 SES のメールの種類を `MARKETING` にする（人の作業）

- ユーザーが SES のアカウントの詳細（`MailType`）を `MARKETING` に変える（コンソールか `sesv2 put-account-details`。審査がやり直しになることがある）。
- `cloud/README.md` の 4.9.2 に、変更の手順と、2026-12-24 に `TRANSACTIONAL` から変えた理由（ナーチャリングメールは宣伝のメールにあたる）を書く。
- 本番の setup に、`MailType` が `MARKETING` であることの確認（`sesv2 get-account` を読むだけ）を足し、済んだら `SES_PROD_MAIL_TYPE_MARKETING` を状態に置く（6.2 の 0 番の材料。読めなければ申告にする）。

## 8. 文書の更新

| 文書 | 直すこと |
|---|---|
| `docs/RequirementDefinition/AA/05-application-decisions.md` | **ADR-36** を足す: 「`email_campaign` に限り、OK を送信の予約とし、条件がそろったら監視アプリが Mautic で公開する」。ADR-31 の該当の記述に注記（キャンペーンだけ改めた）。末尾の一覧表にも行を足す |
| `docs/RequirementDefinition/AA/04-recursive-improvement-loop.md` | 2.2 の `email_campaign` の行（適用の主体）、4 節の承認の表（「Mautic からのメール送信・キャンペーン開始」は `R3` の承認＝改善ループの OK）、2026-11-09 の注記の後に 2026-12-24 の注記 |
| `docs/RequirementDefinition/DA/02-metrics-and-kpi.md` | `EMAIL-*` の指標の定義と、検査 16 のしきい値の根拠 |
| `docs/RequirementDefinition/BA/04-business-processes.md` | トスアップ条件の無料相談の行の「ナーチャリングのキャンペーンに投入する」に、セグメント `email-optin` と送信の流れを書き足す |
| `docs/RequirementDefinition/TA/07-onprem-control-plane.md` | 7 節（資格情報）に送信の資格情報、3.5 に `campaign-send` |
| `docs/superpowers/specs/2026-11-09-improvement-cycle-design.md` | 非目標・反目標・5.3・5.11 の 3 に「2026-12-24 にキャンペーンだけ改めた。この設計書を参照」の注記（本文は書き換えず、注記を足す） |
| `ops/README.md` | 定期実行の表に `campaign-send`、`cycle-campaign`・`campaign-asset-upload` を手動に。送信の時間帯と Mautic の定期処理の遅れ |
| `cloud/README.md` | 4.9（SES）に `ses-feedback` の作り方・Secret・メールの種類の変更、4.11 にクリックの追跡を戻したこと（7.8）、送信の API 資格情報の作り方 |
| `onprem/README.md` | 監視アプリの変数（送信の資格情報・`CONTROL_CAMPAIGN_SEND_READY`）、本番の最初の 1 通の確かめ方 |
| `docs/RequirementDefinition/TA/06-aws-runtime.md` | 1 節・6 節の SES の状態（本番アクセス承認済み・`MARKETING`）、11 節の「バウンス・苦情を Mautic に返す経路」を実装済みに |
| `docs/RequirementDefinition/AA/05-application-decisions.md` の ADR-30 | 状態を「実装済み」にし、夜間の停止への対応（EventBridge と Lambda のあいだに SQS のキューを挟んだこと・その理由）を決定と帰結に足す |
| `setup/00-setup-overview.md` | 本番の手順に「`ses-feedback` の API 資格情報と Secret」「送信の API 資格情報」「メールの種類を `MARKETING` に」「クリックの追跡を戻す」「セグメント `email-optin`（setup が作る）」 |
| `.claude/agents/campaign-planner.md` | 「公開は人が行う」の SUMMARY の説明を「OK の後に監視アプリが送る」に。送信先は `email-optin` を指すことが多い旨 |
| `.claude/agents/analytics-reporter.md`・`proposal-writer.md` | 7.6・7.7 |
| `backend/control-plane/README.md` | `campaign-send` と送信の資格情報 |

## 9. テストと検証

- 単体テスト（control-plane）: 6.2 の条件を 1 つずつ欠いたときに送らないこと、指紋が変わったら `failed_check` になること、メールの公開だけ成功してキャンペーンで失敗したときのやり直し、1 回 1 件、送信の資格情報がエージェントの環境に渡らないこと、送信のクライアントが許可リストの外の API を拒否すること。既存のテストの書き方（`unit-test-conventions`）に従う。
- 単体テスト・結合テスト（`ses-feedback`）: 恒久的なバウンス・苦情・一時的なバウンス・コンタクトが無い・Mautic が 503 を返す（失敗として返し、再試行に任せる）・ログにアドレスが出ないこと。
- 結合テスト: 開発の Mautic（本物）で、`email-optin` のセグメント・未公開のメールとキャンペーンを作り、OK → `campaign-send` → 公開 → `confirmed` までを通す（`backend/control-plane/integration/improvement-cycle.test.ts` に足す。開発の Mautic の送信は MailHog に届く）。
- 本番での最初の 1 通: 送信先が少ないうちに、画面の件数と実際の `sentCount` が合うことを確かめる手順を `onprem/README.md` に書く。

## 10. 作る人に任せること

- 指紋に入れる欄の正確な一覧（6.3。守る条件は書いた）。
- セグメントのフィルターの書き方（7.2）と、送信のロールの最小の権限（7.3）。
- クリック・流入の取り方（7.6 の表の「どちらを使うか」）。
- `campaign-send` の段（stage）の名前と、画面の文言の細部。
- 7.4 の E-15 の記録の形（既存の周の項目・kv の使い方に合わせる）。

## 11. Claude の判断（ユーザーが読んで違えば直す）

1. （ユーザーの決定で置き換え）送信の時間帯は毎日 8:00〜23:00（6.2 の 1。2026-12-25 に 9 時から改めた）。
2. 1 回の起動で送るのは最大 1 件、同じセグメントには 14 日に 1 通まで（6.2 の 8、7.4）。
3. セグメントは `email-optin` の 1 つだけ。業種では絞らない（7.2）。
4. 観測は `analytics-reporter` に足す。新しいエージェントを作らない（7.6）。
5. 開封率は参考値。判断の主はクリック率（7.6・7.7）。
6. 検査 16 のしきい値は、50 通以上なら配信停止率 1%・バウンス率 5%、50 通未満なら配信停止 2 件・バウンス 3 件。早く解く手段は作らない（7.7）。
7. 送信を始めたことの通知は足さない（7.4）。
8. 送信の資格情報は管理者の権限になるので、呼べる API を control-plane のクライアントで固定の許可リストにする（7.3）。
9. 指紋は画面の中身を組み立てるときに作り、OK はその版に結ぶ（6.3）。
10. 反映済みは `isPublished` で判定し、`sent_at`（14 日の間隔と観測の起点）はキャンペーンを公開した時刻（6.4）。
11. `email_campaign` の送り先は `email-optin` だけ（6.2 の 6）。
12. 送信の前提（`ses-feedback`・`MARKETING`・クリックの追跡）がそろうまで送らない（6.2 の 0）。

## 12. 作る順番

1. `ses-feedback`（7.9）と、クリックの追跡・メールの種類の setup（7.8・7.10）。デプロイと画面の操作は人。
2. セグメント `email-optin`（7.2）と、作成のジョブの毎日の運用（7.1）。
3. 送信（6 節・7.3〜7.5）。
4. 観測と次の提案（7.6・7.7）。
5. 文書（8 節）。
