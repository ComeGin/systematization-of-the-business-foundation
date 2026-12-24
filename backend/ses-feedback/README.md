# ses-feedback（SES のバウンスと苦情を Mautic に返す）

Amazon SES が知らせる**恒久的なバウンス**と**苦情**を受けて、Mautic の該当するコンタクトに「連絡しない（DNC）」を付ける Lambda。届かない宛先や、迷惑メールと報告した人に、次のキャンペーンを送らないようにする。

- 決定: AA-05 の ADR-30
- 仕様: `docs/superpowers/specs/2026-12-24-campaign-auto-send-design.md` の 7.9
- 本番: **Lambda（VPC の外。ADR-26）**。SQS のキューから取りに行く
- 開発: 入口は無い（開発には SES が無い）。処理の本体を単体テストと結合テストで確かめる
- **データの置き場を持たない。**

## 本番の流れ

```
SES（設定セットのイベントの送り先。BOUNCE・COMPLAINT）
  → EventBridge（既定のバス）
  → SQS（ses-feedback のキュー）
  → Lambda（このパッケージ）
  → Mautic の REST API
```

間にキューを置くのは、本番の Mautic が夜間（0:00〜7:50）に止まるため。失敗として返したメッセージはキューに残り、後で届き直す。

## 動き

| 受け取ったもの | すること |
|---|---|
| 恒久的なバウンス（`bounceType: Permanent`） | 宛先に一致するコンタクトに DNC（理由 2＝バウンス） |
| 苦情（`Complaint`） | 同じく DNC（理由 1＝配信停止） |
| 苦情のうち `complaintFeedbackType` が `not-spam` のもの | 何もしない |
| 一時的なバウンス・判定できないバウンス | 何もしない |
| `aws.ses` でないもの・読めない本文 | 何もしない |
| 一致するコンタクトが無い | 何もしない |

- 宛先が `名前 <アドレス>` の形なら、`<>` の中だけを使う。
- 一致は、Mautic の検索の結果のうち、メールアドレスが大文字小文字を無視して完全に同じもの。
- Mautic が送ったメールはヘッダー `X-EMAIL-ID` を持つ。あれば DNC の `channelId` に付ける（どのメールで起きたかが残る）。
- 同じ DNC は付け直しても害が無いので、やり直しで二重になってよい。
- **バウンスの後に同じ宛先の苦情が来ても、DNC の理由は 2（バウンス）のまま変わらない**（`X-EMAIL-ID` があって `channelId` を付けるとき。上流の `app/bundles/LeadBundle/Model/DoNotContact.php` の 112 行目で、配列になったチャンネルが既存の DNC のチャンネル〈文字列〉と一致せず、書き換えない。本番の Mautic が送るメールには `X-EMAIL-ID` が付く。開発の Mautic で確かめた）。そのため、この苦情は観測の `EMAIL-unsubscribe-rate`（理由 1 だけを数える。DA-02 の 4.2）には入らない。DNC は付いたままなので、送信は止まる。

### 失敗したとき

| 失敗 | 扱い |
|---|---|
| 5xx・接続の失敗・タイムアウト（1 回 10 秒）・JSON でない応答 | 失敗として返す（キューに残る） |
| **トークンが取れない**（4xx を含む） | 失敗として返す。Secret の誤りでメッセージを捨てないため |
| API の 401・403・408・429 | 失敗として返す。権限の誤りや一時的な制限は、直せば（待てば）通るため。401 はトークンを 1 回取り直してから判断する |
| API のそのほかの 4xx | 成功として扱う（何度やっても同じ）。ログに `outcome: "rejected"` と状態を残す |

失敗として返し続けたメッセージは、24 回で置き場（DLQ）に移り、アラームが鳴る。ログの `status` が 400・401・403 なら（Secret の誤りでトークンが取れないときは 400）、Mautic の API の資格情報とそのユーザーのロールを確かめる。

## モジュール

| パス | 責務 |
|---|---|
| `src/events.ts` | SQS の本文（EventBridge のイベント）の解釈（副作用なし） |
| `src/mautic.ts` | OAuth2 client_credentials と、コンタクトの検索・DNC の追加 |
| `src/handler.ts` | メッセージごとの処理・失敗の返し方・ログ |
| `src/config.ts` | 環境変数の検証（値は出さない） |
| `src/lambda.ts`・`Makefile` | 本番の入口（コールドスタートで Secrets Manager から資格情報を読む）と SAM のビルド |

## 使い方

```bash
pnpm install
pnpm test               # 単体テスト（外部はモック）
pnpm typecheck
pnpm test:integration   # 結合テスト（開発の Mautic を本物として使う）
```

結合テストの前提は、開発の Mautic が `127.0.0.1:8000` で動いていること（`backend/mautic-system/dev/serve.sh`）と、API の資格情報があること（`node setup/setup.mjs --target dev --only mautic`）。テスト用のコンタクト（`it-ses-feedback-<乱数>@example.com`）は作って、最後に消す。

環境変数は `.env.example` を見る。本番の資格情報は Secrets Manager の `comegin/<env>/ses-feedback/MAUTIC_CLIENT_ID`・`MAUTIC_CLIENT_SECRET`（この Lambda 専用の Mautic の API 資格情報）。

## ログに出すもの

1 メッセージにつき 1 行の JSON を標準エラーに出す。**宛先のアドレスは出さない。**

| キー | 中身 |
|---|---|
| `messageId` | SQS のメッセージの ID |
| `kind` | `dnc` か `ignore` |
| `reason` | DNC の理由（1 か 2） |
| `recipients` | 宛先の件数 |
| `contactIds` | 対象にした Mautic のコンタクトの ID |
| `emailId` | Mautic のメールの ID（分からなければ `null`） |
| `outcome` | `dnc`・`no_contact`・`rejected`・`unavailable`・`error`（想定していない例外。失敗として返す）。`ignore` のときは `transient`・`not_spam`・`not_ses`・`invalid` |
| `status` | `rejected`・`unavailable` のときの HTTP の状態（応答が無ければ出さない） |
| `errorName` | `error` のときの例外の名前（例外の文は出さない） |
