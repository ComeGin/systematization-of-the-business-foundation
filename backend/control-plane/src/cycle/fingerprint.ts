// campaign の項目の指紋（設計書 6.3）。OK のときに画面で見たものと、送るものが同じであることを確かめる。
// - 画面の中身を組み立てるとき（cycle-collect）に作って中身と一緒に記録し、送信の直前（campaign-send。6.2 の 9 番）に
//   同じ欄から作り直して比べる。どちらも Mautic の 1 件の読み取りの応答の中身（email・campaign・list の下）から作る
//   （MauticReader.getRaw・MauticPublisher.getRaw のどちらの値でもよい）。
// - 本文・件名・差出人・送信先・送るメールの対応のどれが変わっても違う指紋になる。isPublished は指紋に入れない
//   （公開の前後で比べるため）。送信先の件数は日々変わるので入れない。
// - 欄の名前は Mautic の API の直列化（EmailBundle/Entity/Email.php・CampaignBundle/Entity/Campaign.php・Event.php・
//   LeadBundle/Entity/LeadList.php の loadApiMetadata）に合わせた。
// - 欄は設計書 6.3 の一覧より多い（受信箱に出る文・送り方・添付・差し替えの本文・送る期間と日時など。型のコメント）。
import { createHash } from "node:crypto";

/** campaign-send が failed_check の理由に使い、cycle-collect が作り直しの目印に使う（理由はこの文で始まる） */
export const FINGERPRINT_CHANGED = "OK の後にメール・キャンペーン・セグメントのどれかが変わった";

export interface CampaignSnapshot {
  email: {
    id: number;
    name: string;
    subject: string;
    fromName: string;
    fromAddress: string;
    replyToAddress: string;
    customHtml: string;
    plainText: string;
    emailType: string;
    isPublished: boolean;
    // ここから下は設計書 6.3 の一覧より多い欄（2026-12-25 のレビューの修正 1 回目）。「本文・件名・差出人・送信先・送るメールの対応の
    // どれが変わっても指紋が変わる」を守るため、受信箱に出る文・送り方・送り先・添付・差し替えの本文・送る期間も入れた。
    // 欄が無い応答（Mautic の版の違い）では null か [] にそろえる（同じ版なら読むたびに同じ値になる）
    /** 受信箱で件名の後に出る文 */
    preheaderText: string | null;
    /** 配信停止の人にも送るか・担当者を差出人にするか */
    sendToDnc: boolean | null;
    useOwnerAsMailer: boolean | null;
    bccAddress: string | null;
    /** 差し替えの本文（コンタクトの条件で本文を変える）。キーを並べ替えた JSON */
    dynamicContent: string | null;
    /**
     * 本文の差し替えになる A/B の子・翻訳の子のメールの ID（昇順）。子の中身は画面に出さず指紋でも見ないので、
     * 1 件でもあれば snapshotFrom は null にする（OK できない。修正 2 回目・R13）。指紋に入るのは常に []
     */
    variantChildren: number[];
    translationChildren: number[];
    /**
     * 添付ファイル（Mautic のアセット）の ID（昇順）。限界: ID だけを見るので、同じアセットのファイルの中身を
     * 差し替えても指紋は変わらない（アセットの中身は読まない）
     */
    assetAttachments: number[];
    /** 追加のヘッダー。キーを並べ替えた JSON */
    headers: string | null;
    /** list 型のメールの送信先のセグメントの ID（昇順） */
    lists: number[];
    /** 送れる期間 */
    publishUp: string | null;
    publishDown: string | null;
    // ここから下は修正 2 回目（R13）で足した欄
    /** リンクに付ける UTM。キーを並べ替えた JSON */
    utmTags: string | null;
    /**
     * 配信停止のフォーム（フォームの ID）。配信の設定のページ（preferenceCenter）は欄に持たない: メールの API の直列化
     * （EmailApiController の serializerGroups に pageList が無い）では ID の無いオブジェクトで返り、どのページかを確かめられないので、
     * 設定されていれば snapshotFrom は null にする（OK できない。修正 3 回目）
     */
    unsubscribeForm: number | null;
    language: string | null;
    /** テーマ（本文の組み立てに使う） */
    template: string | null;
  };
  campaign: {
    id: number;
    isPublished: boolean;
    // 次の 4 つは修正 2 回目（R13）で足した欄。動く期間と、同じコンタクトがもう一度通るか（もう一度送られるか）
    publishUp: string | null;
    publishDown: string | null;
    allowRestart: boolean | null;
    republishBehavior: string | null;
    /** 送信元のセグメントの ID（昇順） */
    lists: number[];
    /** order の順（同じ order はイベントの ID の順） */
    events: {
      type: string;
      email: number | null;
      triggerMode: string;
      triggerInterval: number | null;
      triggerIntervalUnit: string | null;
      // ここから下は設計書 6.3 の一覧より多い欄（修正 1 回目）。送る日時・送り方・木の形が変われば送るものが変わるため
      triggerDate: string | null;
      triggerHour: string | null;
      triggerRestrictedStartHour: string | null;
      triggerRestrictedStopHour: string | null;
      /** 送ってよい曜日。キーを並べ替えた JSON */
      triggerRestrictedDaysOfWeek: string | null;
      /** email.send の送り方（properties.email_type。transactional／marketing） */
      emailType: string | null;
      /** 判断のイベントの後の枝（yes／no） */
      decisionPath: string | null;
      /** 親のイベントの ID */
      parent: number | null;
    }[];
  };
  segment: {
    id: number;
    alias: string;
    /**
     * 並びは Mautic の順のまま（つなぎ glue の意味が並びで決まる）。filter は properties.filter を文字列にそろえたもの。
     * glue は設計書 6.3 の一覧に無いが、and を or に変えると送信先が変わるので入れた（2026-12-25 の実装の判断）
     */
    filters: { glue: string; field: string; operator: string; filter: string }[];
  };
}

/** 形が合わないことを表す（snapshotFrom の中だけで使う） */
class ShapeError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new ShapeError();
  return value;
}

/** 数（数の文字列も許す）。無い・数でなければ undefined */
function num(value: unknown): number | undefined {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

function id(value: unknown): number {
  const n = num(value);
  if (n === undefined || !Number.isInteger(n) || n <= 0) throw new ShapeError();
  return n;
}

/** 欄があって文字か null（null は ""）。欄が無い・ほかの型は形の違い（API の形が変わったのに気づくため） */
function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null) return "";
  throw new ShapeError();
}

// 足した欄の読み方: 欄が無い・null は null（一覧は []）として許す（Mautic の版の違い）。欄があって型が想定と違うときは
// 形の違い（指紋 null）にする（型が変わった値を黙って null にそろえると、その欄の変更を見落とすため。修正 2 回目）
const absent = (value: unknown): value is null | undefined => value === undefined || value === null;

function strOrNull(value: unknown): string | null {
  if (absent(value)) return null;
  if (typeof value !== "string") throw new ShapeError();
  return value;
}

function boolOrNull(value: unknown): boolean | null {
  if (absent(value)) return null;
  if (typeof value !== "boolean") throw new ShapeError();
  return value;
}

/** 配列・オブジェクトをキーを並べ替えた JSON に */
function jsonOrNull(value: unknown): string | null {
  if (absent(value)) return null;
  if (typeof value !== "object") throw new ShapeError();
  return canonicalJson(value);
}

/** 別の行への参照（{id,…} か ID の数）の ID */
function refOrNull(value: unknown): number | null {
  if (absent(value)) return null;
  return id(isRecord(value) ? value.id : value);
}

/** 一覧の行（数か {id,…}）の ID の昇順。欄が無い・null は []。ID の読めない行があれば形の違い */
function idList(value: unknown): number[] {
  if (absent(value)) return [];
  return rows(value)
    .map((row) => id(isRecord(row) ? row.id : row))
    .sort((a, b) => a - b);
}

function bool(value: unknown): boolean {
  if (typeof value !== "boolean") throw new ShapeError();
  return value;
}

/** Mautic の一覧の値（配列か、ID をキーにしたオブジェクト）の行 */
function rows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (isRecord(value)) return Object.values(value);
  throw new ShapeError();
}

/** properties（空のときは PHP の空配列 [] が来る）。無ければ {} */
function propertiesOf(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/** フィルターの値を文字列にそろえる（真偽は 1・0 の数で来る。複数の値は JSON） */
function filterText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return canonicalJson(value);
}

function emailOf(raw: unknown): CampaignSnapshot["email"] {
  const e = record(raw);
  return {
    id: id(e.id),
    name: text(e.name),
    subject: text(e.subject),
    fromName: text(e.fromName),
    fromAddress: text(e.fromAddress),
    replyToAddress: text(e.replyToAddress),
    customHtml: text(e.customHtml),
    plainText: text(e.plainText),
    emailType: text(e.emailType),
    isPublished: bool(e.isPublished),
    preheaderText: strOrNull(e.preheaderText),
    sendToDnc: boolOrNull(e.sendToDnc),
    useOwnerAsMailer: boolOrNull(e.useOwnerAsMailer),
    bccAddress: strOrNull(e.bccAddress),
    dynamicContent: jsonOrNull(e.dynamicContent),
    variantChildren: idList(e.variantChildren),
    translationChildren: idList(e.translationChildren),
    assetAttachments: idList(e.assetAttachments),
    headers: jsonOrNull(e.headers),
    lists: idList(e.lists),
    publishUp: strOrNull(e.publishUp),
    publishDown: strOrNull(e.publishDown),
    utmTags: jsonOrNull(e.utmTags),
    unsubscribeForm: refOrNull(e.unsubscribeForm),
    language: strOrNull(e.language),
    template: strOrNull(e.template),
  };
}

function campaignOf(raw: unknown): CampaignSnapshot["campaign"] {
  const c = record(raw);
  const lists = rows(c.lists)
    .map((row) => id(isRecord(row) ? row.id : row))
    .sort((a, b) => a - b);
  const events = rows(c.events).map((row) => {
    const event = record(row);
    if (typeof event.type !== "string") throw new ShapeError();
    const properties = propertiesOf(event.properties);
    return {
      order: num(event.order) ?? 0,
      eventId: num(event.id) ?? 0,
      value: {
        type: event.type,
        email: num(properties.email) ?? num(event.channelId) ?? null,
        triggerMode: text(event.triggerMode ?? null),
        triggerInterval: num(event.triggerInterval) ?? null,
        triggerIntervalUnit: strOrNull(event.triggerIntervalUnit),
        triggerDate: strOrNull(event.triggerDate),
        triggerHour: strOrNull(event.triggerHour),
        triggerRestrictedStartHour: strOrNull(event.triggerRestrictedStartHour),
        triggerRestrictedStopHour: strOrNull(event.triggerRestrictedStopHour),
        triggerRestrictedDaysOfWeek: jsonOrNull(event.triggerRestrictedDaysOfWeek),
        emailType: strOrNull(properties.email_type),
        decisionPath: strOrNull(event.decisionPath),
        parent: refOrNull(event.parent),
      },
    };
  });
  events.sort((a, b) => a.order - b.order || a.eventId - b.eventId);
  return {
    id: id(c.id),
    isPublished: bool(c.isPublished),
    publishUp: strOrNull(c.publishUp),
    publishDown: strOrNull(c.publishDown),
    allowRestart: boolOrNull(c.allowRestart),
    republishBehavior: strOrNull(c.republishBehavior),
    lists,
    events: events.map((event) => event.value),
  };
}

function segmentOf(raw: unknown): CampaignSnapshot["segment"] {
  const s = record(raw);
  const filters = rows(s.filters).map((row) => {
    const f = record(row);
    if (typeof f.field !== "string" || typeof f.operator !== "string") throw new ShapeError();
    const properties = propertiesOf(f.properties);
    return {
      glue: typeof f.glue === "string" ? f.glue : "",
      field: f.field,
      operator: f.operator,
      filter: filterText("filter" in properties ? properties.filter : f.filter),
    };
  });
  return { id: id(s.id), alias: text(s.alias), filters };
}

/**
 * 欄があって null でなければ閉じる（指紋を作らない）関係。
 * - variantParent（自分が A/B の子）・translationParent（自分が翻訳の子。子に対する Mautic の getTranslations(true) は
 *   兄弟の翻訳を返すので、画面で見ていない本文が送られうる）。どちらも emailDetails のグループで id 付きで返る（Email.php の loadApiMetadata）
 * - preferenceCenter（配信の設定のページ）。メールの API では id の無いオブジェクト（{} や作成者だけ）で返り、中身を確かめられない
 */
function hasUnreviewedRelations(e: Record<string, unknown>): boolean {
  return [e.variantParent, e.translationParent, e.preferenceCenter].some((value) => !absent(value));
}

/** メール・キャンペーン・セグメントの応答の中身から、指紋に使う欄を取り出す。形が合わない・A/B か翻訳のメール（親でも子でも）・配信の設定のページがあれば null */
export function snapshotFrom(email: unknown, campaign: unknown, segment: unknown): CampaignSnapshot | null {
  try {
    const snapshot = { email: emailOf(email), campaign: campaignOf(campaign), segment: segmentOf(segment) };
    // 人が画面で見ていない本文やページが送信に関わるメールは、指紋を作らない（OK できない。R13・修正 3 回目）
    if (snapshot.email.variantChildren.length > 0 || snapshot.email.translationChildren.length > 0) return null;
    if (hasUnreviewedRelations(record(email))) return null;
    return snapshot;
  } catch (error) {
    if (error instanceof ShapeError) return null;
    throw error;
  }
}

/** キーを並べ替えた JSON（配列の並びはそのまま） */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isRecord(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** 指紋（isPublished を除いた値を、キーを並べ替えた JSON にした SHA-256 の 16 進） */
export function campaignFingerprint(s: CampaignSnapshot): string {
  const { isPublished: _emailPublished, ...email } = s.email;
  const { isPublished: _campaignPublished, ...campaign } = s.campaign;
  return createHash("sha256").update(canonicalJson({ email, campaign, segment: s.segment })).digest("hex");
}
