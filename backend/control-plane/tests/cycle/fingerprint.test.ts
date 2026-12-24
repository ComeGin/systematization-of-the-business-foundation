import { describe, expect, it } from "vitest";
import { campaignFingerprint, snapshotFrom } from "../../src/cycle/fingerprint.js";

type Raw = Record<string, unknown>;

/** Mautic の GET /api/emails/:id の email の下（使う欄だけ） */
function email(): Raw {
  return {
    id: 12,
    name: "PRP-2026-0003 のお知らせ",
    subject: "運営指導に備える記録の電子化",
    fromName: "ComeGin",
    fromAddress: "info@example.com",
    replyToAddress: null,
    customHtml: "<p>本文</p>",
    plainText: "本文",
    emailType: "template",
    isPublished: false,
    sentCount: 0,
    preheaderText: "記録の電子化の要点",
    sendToDnc: false,
    useOwnerAsMailer: false,
    bccAddress: null,
    dynamicContent: [{ tokenName: "Dynamic Content 1", content: "", filters: [] }],
    variantChildren: [],
    translationChildren: [],
    assetAttachments: [],
    headers: [],
    lists: [],
    publishUp: null,
    publishDown: null,
    utmTags: { utmSource: "mautic", utmMedium: "email", utmCampaign: "PRP-2026-0003", utmContent: null },
    unsubscribeForm: null,
    preferenceCenter: null,
    variantParent: null,
    translationParent: null,
    language: "ja",
    template: "blank",
  };
}

/** GET /api/campaigns/:id の campaign の下 */
function campaign(): Raw {
  return {
    id: 5,
    name: "PRP-2026-0003",
    isPublished: false,
    publishUp: null,
    publishDown: null,
    allowRestart: false,
    republishBehavior: null,
    lists: [{ id: 3, name: "お知らせ希望", alias: "email-optin" }],
    events: [
      {
        id: 7,
        type: "email.send",
        eventType: "action",
        order: 1,
        properties: { email: 12, email_type: "marketing" },
        channel: "email",
        channelId: 12,
        triggerMode: "immediate",
        triggerInterval: 0,
        triggerIntervalUnit: "d",
        triggerDate: null,
        triggerHour: null,
        triggerRestrictedStartHour: null,
        triggerRestrictedStopHour: null,
        triggerRestrictedDaysOfWeek: [],
        decisionPath: null,
        parent: null,
      },
    ],
  };
}

/** GET /api/segments/:id の list の下 */
function segment(): Raw {
  return {
    id: 3,
    name: "お知らせ希望",
    alias: "email-optin",
    isPublished: true,
    isGlobal: true,
    filters: [
      { glue: "and", field: "email_optin", object: "lead", type: "boolean", operator: "=", properties: { filter: 1 } },
      { glue: "and", field: "dnc_unsubscribed", object: "lead", type: "boolean", operator: "=", properties: { filter: 0 } },
      { glue: "and", field: "dnc_bounced", object: "lead", type: "boolean", operator: "=", properties: { filter: 0 } },
    ],
  };
}

const fingerprintOf = (e: Raw, c: Raw, s: Raw): string => {
  const snapshot = snapshotFrom(e, c, s);
  expect(snapshot).not.toBeNull();
  return campaignFingerprint(snapshot!);
};

const events = (c: Raw) => c.events as Raw[];
const filters = (s: Raw) => s.filters as Raw[];

describe("snapshotFrom・campaignFingerprint（正常系）", () => {
  it("入力: 応答から指紋に使う欄だけを取り出す", () => {
    expect(snapshotFrom(email(), campaign(), segment())).toEqual({
      email: {
        id: 12,
        name: "PRP-2026-0003 のお知らせ",
        subject: "運営指導に備える記録の電子化",
        fromName: "ComeGin",
        fromAddress: "info@example.com",
        replyToAddress: "",
        customHtml: "<p>本文</p>",
        plainText: "本文",
        emailType: "template",
        isPublished: false,
        preheaderText: "記録の電子化の要点",
        sendToDnc: false,
        useOwnerAsMailer: false,
        bccAddress: null,
        dynamicContent: '[{"content":"","filters":[],"tokenName":"Dynamic Content 1"}]',
        variantChildren: [],
        translationChildren: [],
        assetAttachments: [],
        headers: "[]",
        lists: [],
        publishUp: null,
        publishDown: null,
        utmTags: '{"utmCampaign":"PRP-2026-0003","utmContent":null,"utmMedium":"email","utmSource":"mautic"}',
        unsubscribeForm: null,
        language: "ja",
        template: "blank",
      },
      campaign: {
        id: 5,
        isPublished: false,
        publishUp: null,
        publishDown: null,
        allowRestart: false,
        republishBehavior: null,
        lists: [3],
        events: [
          {
            type: "email.send",
            email: 12,
            triggerMode: "immediate",
            triggerInterval: 0,
            triggerIntervalUnit: "d",
            triggerDate: null,
            triggerHour: null,
            triggerRestrictedStartHour: null,
            triggerRestrictedStopHour: null,
            triggerRestrictedDaysOfWeek: "[]",
            emailType: "marketing",
            decisionPath: null,
            parent: null,
          },
        ],
      },
      segment: {
        id: 3,
        alias: "email-optin",
        filters: [
          { glue: "and", field: "email_optin", operator: "=", filter: "1" },
          { glue: "and", field: "dnc_unsubscribed", operator: "=", filter: "0" },
          { glue: "and", field: "dnc_bounced", operator: "=", filter: "0" },
        ],
      },
    });
  });

  it("入力: 同じ値なら同じ指紋（SHA-256 の 16 進 64 文字）", () => {
    const first = fingerprintOf(email(), campaign(), segment());
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprintOf(email(), campaign(), segment())).toBe(first);
  });

  it("入力: isPublished だけ違っても同じ指紋（公開の前後で比べるため）", () => {
    const before = fingerprintOf(email(), campaign(), segment());
    expect(fingerprintOf({ ...email(), isPublished: true }, { ...campaign(), isPublished: true }, segment())).toBe(before);
  });

  it("入力: 指紋に入れない欄（送信数・名前・件数・公開の範囲）が変わっても同じ指紋", () => {
    const before = fingerprintOf(email(), campaign(), segment());
    expect(fingerprintOf({ ...email(), sentCount: 30 }, { ...campaign(), name: "別の名前" }, { ...segment(), name: "別名", isGlobal: false })).toBe(before);
  });

  it("入力: 応答の書き方の違い（lists の数・ID をキーにした events・文字の数・イベントの並び）は同じ指紋にそろえる", () => {
    const before = fingerprintOf(email(), campaign(), segment());
    const second = { ...events(campaign())[0], id: 8, type: "email.open", order: 2, properties: [], channel: null, channelId: null, triggerMode: null };
    const withTwo = fingerprintOf(email(), { ...campaign(), events: [events(campaign())[0], second] }, segment());
    // ID をキーにしたオブジェクト・逆の並び・数の文字列でも、order の順に並べて同じ指紋
    const keyed = { ...campaign(), lists: [3], events: { 8: second, 7: { ...events(campaign())[0], properties: { email: "12", email_type: "marketing" } } } };
    expect(fingerprintOf(email(), keyed, segment())).toBe(withTwo);
    const stringFilters = { ...segment(), filters: filters(segment()).map((f) => ({ ...f, properties: { filter: String((f.properties as Raw).filter) } })) };
    expect(fingerprintOf(email(), campaign(), stringFilters)).toBe(before);
  });

  it("入力: オブジェクトのキーの並び・ID の一覧の並びの違いは同じ指紋にそろえる", () => {
    const e = { ...email(), lists: [{ id: 4 }, { id: 3 }], assetAttachments: [{ id: 5 }, { id: 4 }], headers: { "X-B": "2", "X-A": "1" } };
    const reordered = { ...email(), lists: [3, 4], assetAttachments: [4, 5], headers: { "X-A": "1", "X-B": "2" } };
    const s1 = { ...segment(), filters: [{ glue: "and", field: "tags", operator: "in", properties: { filter: { b: 2, a: 1 } } }] };
    const s2 = { ...segment(), filters: [{ glue: "and", field: "tags", operator: "in", properties: { filter: { a: 1, b: 2 } } }] };
    expect(fingerprintOf(e, campaign(), s1)).toBe(fingerprintOf(reordered, campaign(), s2));
  });

  it("入力: 足した欄が無い応答（Mautic の版の違い）でも null か [] にそろえて指紋を作る", () => {
    const e = email();
    for (const key of ["preheaderText", "sendToDnc", "useOwnerAsMailer", "dynamicContent", "variantChildren", "headers", "lists", "publishUp", "utmTags", "language", "template"]) delete e[key];
    const c = campaign();
    for (const key of ["publishUp", "allowRestart", "republishBehavior"]) delete c[key];
    const snapshot = snapshotFrom(e, c, segment());
    expect(snapshot?.email).toMatchObject({ preheaderText: null, sendToDnc: null, dynamicContent: null, variantChildren: [], lists: [], publishUp: null, utmTags: null, language: null, template: null });
    expect(snapshot?.campaign).toMatchObject({ publishUp: null, allowRestart: null, republishBehavior: null });
  });

  it("入力: properties.email が無いイベントは channelId を送るメールにする", () => {
    const c = { ...campaign(), events: [{ ...events(campaign())[0], properties: {}, channelId: "12" }] };
    expect(snapshotFrom(email(), c, segment())?.campaign.events[0]?.email).toBe(12);
  });
});

describe("snapshotFrom・campaignFingerprint（異常系）", () => {
  const changes: [string, (e: Raw, c: Raw, s: Raw) => void][] = [
    ["件名", (e) => (e.subject = "別の件名")],
    ["本文（HTML）", (e) => (e.customHtml = "<p>別の本文</p>")],
    ["本文（テキスト）", (e) => (e.plainText = "別の本文")],
    ["差出人の名前", (e) => (e.fromName = "別の差出人")],
    ["差出人のアドレス", (e) => (e.fromAddress = "other@example.com")],
    ["返信先", (e) => (e.replyToAddress = "reply@example.com")],
    ["メールの種類", (e) => (e.emailType = "list")],
    ["メールの名前", (e) => (e.name = "別のメール")],
    ["プレヘッダー", (e) => (e.preheaderText = "別のプレヘッダー")],
    ["配信停止の人にも送る", (e) => (e.sendToDnc = true)],
    ["担当者を差出人にする", (e) => (e.useOwnerAsMailer = true)],
    ["BCC", (e) => (e.bccAddress = "bcc@example.com")],
    ["差し替えの本文", (e) => (e.dynamicContent = [{ tokenName: "Dynamic Content 1", content: "<p>別</p>", filters: [] }])],
    ["添付ファイル", (e) => (e.assetAttachments = [{ id: 4 }])],
    ["追加のヘッダー", (e) => (e.headers = { "X-Tag": "a" })],
    ["メールの送信先（list 型）", (e) => (e.lists = [{ id: 3 }])],
    ["送れる期間の始まり", (e) => (e.publishUp = "2026-12-26T09:00:00+09:00")],
    ["送れる期間の終わり", (e) => (e.publishDown = "2026-12-31T23:00:00+09:00")],
    ["リンクの UTM", (e) => (e.utmTags = { ...(e.utmTags as Raw), utmCampaign: "別" })],
    ["配信停止のフォーム", (e) => (e.unsubscribeForm = { id: 2, name: "配信停止" })],
    ["メールの言語", (e) => (e.language = "en")],
    ["メールのテーマ", (e) => (e.template = "brienz")],
    ["キャンペーンの動く期間の始まり", (_e, c) => (c.publishUp = "2026-12-26T09:00:00+09:00")],
    ["キャンペーンの動く期間の終わり", (_e, c) => (c.publishDown = "2026-12-31T23:00:00+09:00")],
    ["もう一度通す（allowRestart）", (_e, c) => (c.allowRestart = true)],
    ["公開し直したときの動き（republishBehavior）", (_e, c) => (c.republishBehavior = "restart")],
    ["lists（セグメントを足す）", (_e, c) => (c.lists = [{ id: 3 }, { id: 4 }])],
    ["lists（別のセグメント）", (_e, c) => (c.lists = [{ id: 4 }])],
    ["送るメールの ID", (_e, c) => (events(c)[0]!.properties = { email: 13 })],
    ["イベントの種類", (_e, c) => (events(c)[0]!.type = "email.send.to.user")],
    ["トリガーの方法", (_e, c) => (events(c)[0]!.triggerMode = "interval")],
    ["トリガーの間隔", (_e, c) => (events(c)[0]!.triggerInterval = 3)],
    ["トリガーの間隔の単位", (_e, c) => (events(c)[0]!.triggerIntervalUnit = "h")],
    ["送る日時", (_e, c) => (events(c)[0]!.triggerDate = "2026-12-26T09:00:00+09:00")],
    ["送る時刻", (_e, c) => (events(c)[0]!.triggerHour = "09:00")],
    ["送ってよい時刻の始まり", (_e, c) => (events(c)[0]!.triggerRestrictedStartHour = "09:00")],
    ["送ってよい時刻の終わり", (_e, c) => (events(c)[0]!.triggerRestrictedStopHour = "18:00")],
    ["送ってよい曜日", (_e, c) => (events(c)[0]!.triggerRestrictedDaysOfWeek = [1, 2])],
    ["送り方（email_type）", (_e, c) => (events(c)[0]!.properties = { email: 12, email_type: "transactional" })],
    ["判断の後の枝", (_e, c) => (events(c)[0]!.decisionPath = "yes")],
    ["親のイベント", (_e, c) => (events(c)[0]!.parent = { id: 6 })],
    ["イベントを足す", (_e, c) => events(c).push({ ...events(c)[0], id: 9, order: 2, properties: { email: 14 } })],
    ["セグメントのフィルターの値", (_e, _c, s) => (filters(s)[0]!.properties = { filter: 0 })],
    ["セグメントのフィルターの欄", (_e, _c, s) => (filters(s)[0]!.field = "email")],
    ["セグメントのフィルターの比べ方", (_e, _c, s) => (filters(s)[0]!.operator = "!=")],
    ["セグメントのフィルターのつなぎ（and → or）", (_e, _c, s) => (filters(s)[1]!.glue = "or")],
    ["セグメントのフィルターを外す", (_e, _c, s) => filters(s).pop()],
    ["セグメントの alias", (_e, _c, s) => (s.alias = "mql")],
  ];

  it.each(changes)("入力: 件名・本文・差出人・lists・送るメールの ID・セグメントのフィルターのどれかが変われば指紋が変わる（%s）", (_label, change) => {
    const before = fingerprintOf(email(), campaign(), segment());
    const [e, c, s] = [email(), campaign(), segment()];
    change(e, c, s);
    expect(fingerprintOf(e, c, s)).not.toBe(before);
  });

  it.each([
    ["A/B の子のメール", { variantChildren: [{ id: 20, name: "B" }] }],
    ["翻訳の子のメール", { translationChildren: [{ id: 21, name: "en" }] }],
    ["A/B の親（自分が A/B の子）", { variantParent: { id: 10, name: "A" } }],
    ["翻訳の親（自分が翻訳の子）", { translationParent: { id: 11, name: "ja" } }],
    // メールの API は pageList のグループを持たないので、配信の設定のページは id の無いオブジェクトで返る
    ["配信の設定のページ（id の無い空のオブジェクト）", { preferenceCenter: {} }],
    ["配信の設定のページ（作成者だけのオブジェクト）", { preferenceCenter: { createdBy: 1, createdByUser: "管理者" } }],
  ])("入力: %s があれば null（画面で見ていない本文・ページが送信に関わるので OK させない）", (_label, extra) => {
    expect(snapshotFrom({ ...email(), ...extra }, campaign(), segment())).toBeNull();
  });

  const wrongTypes: [string, () => [unknown, unknown, unknown]][] = [
    ["プレヘッダーが数", () => [{ ...email(), preheaderText: 1 }, campaign(), segment()]],
    ["sendToDnc が文字", () => [{ ...email(), sendToDnc: "yes" }, campaign(), segment()]],
    ["差し替えの本文が文字", () => [{ ...email(), dynamicContent: "x" }, campaign(), segment()]],
    ["UTM が文字", () => [{ ...email(), utmTags: "x" }, campaign(), segment()]],
    ["配信停止のフォームが ID でない", () => [{ ...email(), unsubscribeForm: "abc" }, campaign(), segment()]],
    ["メールの言語が数", () => [{ ...email(), language: 1 }, campaign(), segment()]],
    ["allowRestart が数", () => [email(), { ...campaign(), allowRestart: 1 }, segment()]],
    ["キャンペーンの publishUp が数", () => [email(), { ...campaign(), publishUp: 0 }, segment()]],
    ["送る日時が数", () => [email(), { ...campaign(), events: [{ ...events(campaign())[0], triggerDate: 20261226 }] }, segment()]],
    ["曜日が文字", () => [email(), { ...campaign(), events: [{ ...events(campaign())[0], triggerRestrictedDaysOfWeek: "1,2" }] }, segment()]],
    ["親のイベントが ID でない", () => [email(), { ...campaign(), events: [{ ...events(campaign())[0], parent: "abc" }] }, segment()]],
    ["送り方が数", () => [email(), { ...campaign(), events: [{ ...events(campaign())[0], properties: { email: 12, email_type: 1 } }] }, segment()]],
  ];

  it.each(wrongTypes)("入力: 足した欄があって型が想定と違えば null（%s）", (_label, make) => {
    expect(snapshotFrom(...make())).toBeNull();
  });

  const broken: [string, () => [unknown, unknown, unknown]][] = [
    ["どれかが null", () => [null, campaign(), segment()]],
    ["配列が来た", () => [[email()], campaign(), segment()]],
    ["メールに件名の欄が無い", () => [{ ...email(), subject: undefined }, campaign(), segment()]],
    ["メールの ID が数でない", () => [{ ...email(), id: "abc" }, campaign(), segment()]],
    ["メールの isPublished が無い", () => [{ ...email(), isPublished: undefined }, campaign(), segment()]],
    ["キャンペーンに events が無い", () => [email(), { ...campaign(), events: undefined }, segment()]],
    ["イベントに type が無い", () => [email(), { ...campaign(), events: [{ ...events(campaign())[0], type: undefined }] }, segment()]],
    ["lists に ID の無い行", () => [email(), { ...campaign(), lists: [{ name: "x" }] }, segment()]],
    ["セグメントに filters が無い", () => [email(), campaign(), { ...segment(), filters: undefined }]],
    ["フィルターに field が無い", () => [email(), campaign(), { ...segment(), filters: [{ operator: "=", properties: { filter: 1 } }] }]],
  ];

  it.each(broken)("空入力: 形が合わない応答は null（%s）", (_label, make) => {
    expect(snapshotFrom(...make())).toBeNull();
  });
});
