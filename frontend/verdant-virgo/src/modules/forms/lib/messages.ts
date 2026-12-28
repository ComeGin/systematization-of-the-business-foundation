// フォームの文言。01-content-spec.md §5.1・§5.2 から一字一句写す。

export const VALIDATION = {
  companyRequired: '会社名を入力してください',
  companyTooLong: '会社名は 100文字以内で入力してください',
  lastnameRequired: '姓を入力してください',
  firstnameRequired: '名を入力してください',
  nameTooLong: '姓・名はそれぞれ 50文字以内で入力してください',
  emailRequired: 'メールアドレスを入力してください',
  emailInvalid: 'メールアドレスの形式が正しくありません（例: name@example.com）',
  messageRequired: 'ご相談内容を入力してください',
  messageTooLong: 'ご相談内容は 2,000文字以内で入力してください',
  privacyRequired: 'プライバシーポリシーへの同意が必要です',
} as const;

export const CONSULT_TEXT = {
  companyLabel: '会社名',
  employeeLabel: '従業員数',
  employeePlaceholder: '選択してください',
  employeeOptions: [
    { value: '1-5', label: '1〜5人' },
    { value: '6-20', label: '6〜20人' },
    { value: '21-50', label: '21〜50人' },
    { value: '51-100', label: '51〜100人' },
    { value: '101+', label: '101人以上' },
  ],
  itDepartmentLabel: '社内の IT の担当部署',
  itDepartmentOptions: [
    { value: 'yes', label: 'ある' },
    { value: 'no', label: 'ない' },
    { value: 'unknown', label: 'わからない' },
  ],
  nameLabel: '氏名',
  // 各欄の上の見えるラベル（2026-10-18。プレースホルダは置かない。§5.1 の項目 4）
  lastnameLabel: '姓',
  firstnameLabel: '名',
  emailLabel: 'メールアドレス',
  emailPlaceholder: 'name@example.com',
  emailHelper: 'ご連絡はこのメールアドレスにお送りします。',
  // 項目 8（任意。2026-10-20 に無料 DL のフォームから移した。§5.1）
  optinLabel: 'ComeGin からのお知らせメールを受け取る（いつでも配信を停止できます）',
  messageLabel: 'ご相談内容',
  messagePlaceholder: 'ご検討中のサービスや、いまお困りのことを自由にお書きください。',
  submit: '無料相談を申し込む',
  submitting: '送信中…',
  noteBelowButton:
    '送信後の画面で、オンライン面談の日時をお選びいただけます。日程が決まらない場合も、通常 3営業日以内に担当者からメールでご連絡します。',
  errorSummary: '入力内容に誤りがあります。各項目の下のメッセージをご確認ください。',
  failedTitle: '送信できませんでした',
  timeoutTitle: '応答がありませんでした',
  failedBody:
    '一時的な障害の可能性があります。入力内容はそのまま残っています。時間をおいて、もう一度「無料相談を申し込む」を押してください。解決しない場合は kamegin4@comegin.com までメールでご連絡ください。',
  // 受付時間外（2026-11-25。ユーザーの決定。0〜8 時は Mautic を止める。§5.1）
  closedTitle: '受付時間外です',
  closedBody:
    '0時から8時までは受け付けを停止しています。8時以降にお送りください。お急ぎの場合は kamegin4@comegin.com までメールでご連絡ください。',
  duplicateBody:
    'このブラウザから本日すでに送信いただいています。追加でお伝えしたいことは、担当者からのメールにご返信ください。',
} as const;

/** 同意のチェックボックスのラベル（「プライバシーポリシー」は /legal/privacy へのリンク。新しいタブ） */
export const PRIVACY_CONSENT = {
  linkText: 'プライバシーポリシー',
  rest: 'に同意する',
  href: '/legal/privacy/',
} as const;

const OPTIN_BUTTON = 'メールで受け取る';

/**
 * 配布ファイルのある記事の登録の枠（フォーム optin。2026-12-28。
 * docs/superpowers/specs/2026-12-28-distributable-plugins-design.md の 6.7 と、計画書の「この計画で決めたこと」）。
 * 住所の入力だけでは配信の停止を解かない（再開は確認のメールのリンク。done の文がそれを伝える）
 */
export const OPTIN_TEXT = {
  heading: '新しい版が出たら、メールでお知らせします',
  description: '制度の改定などで Plugin を直したときと、ComeGin からのお知らせをお送りします。いつでも停止できます。',
  emailLabel: CONSULT_TEXT.emailLabel,
  emailPlaceholder: CONSULT_TEXT.emailPlaceholder,
  /** ボタンのすぐ上の同意の文（before ＋ リンク ＋ after） */
  consent: {
    before: `「${OPTIN_BUTTON}」を押すと、`,
    linkText: PRIVACY_CONSENT.linkText,
    href: PRIVACY_CONSENT.href,
    after: 'に同意し、お知らせメールの受信を希望したことになります。',
  },
  button: OPTIN_BUTTON,
  submitting: CONSULT_TEXT.submitting,
  done: '登録を受け付け、確認のメールをお送りしました。新しい版が出たら、メールでお知らせします。以前に配信を停止された方は、確認のメールのリンクを開くと再開します。',
  duplicateBody: 'このメールアドレスは、今日すでに登録を受け付けています。',
  closedBody: '0時〜8時は登録を受け付けていません。8時以降にお試しください。ダウンロードは今もご利用いただけます。',
  /** JavaScript が無効なとき（ボタンは押せないまま）に、<noscript> で出す理由 */
  noscript: '登録するには、ブラウザの設定で JavaScript を有効にしてください。',
  failedTitle: CONSULT_TEXT.failedTitle,
  timeoutTitle: CONSULT_TEXT.timeoutTitle,
  // 失敗の文は無料相談と同じ。押し直すボタンの名前だけをこの枠のものにする
  failedBody: CONSULT_TEXT.failedBody.replace(CONSULT_TEXT.submit, OPTIN_BUTTON),
} as const;

export const BADGE = { required: '必須', optional: '任意' } as const;
