// 配布ファイルのある記事の登録の枠（改定のお知らせのメール。Mautic のフォーム optin。2026-12-28）。
// 状態は 通常／入力エラー／送信中／送信失敗〈エラー応答・10 秒の無応答〉／二重送信／受付時間外／完了。
// 送信の順・二重送信の印・受付時間外の判定・読み上げの分担は ContactForm と同じ（理由はそちらのコメント）。違うのは次の 3 つ:
// - 入力はメールアドレスだけ。同意のチェックボックスは無く、ボタンのすぐ上の同意の文がその代わり
// - 完了してもページを移らない。入力欄とボタンを消し、見出しにフォーカスを移す（押したボタンが無くなり、フォーカスが行き先を失うため）。
//   完了の文は常に置いてある role="status" の領域が読む（見出しのフォーカスと合わせて、どちらも 1 回だけ読まれる）
// - 配信を停止した人の再開はここでは行わない。確認のメールのリンクを本人が開いたときに Mautic が停止を外す（完了の文で伝える）
// 見出しは p にする（外側の枠〈ArticleDownloads〉の見出しと同じ理由。h2 にすると記事の本文がこの枠の見出しの下に入る）。
// 状態は根の data-form-state に出す（e2e が見る）。
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import { CircleAlert, Info } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getDistinctId } from "@/modules/analytics/client";
import { SendStatusAnnouncer, SendStatusMark } from "@/modules/motion/client";
import { isOutsideServiceHours } from "@/modules/service-hours";
import { NewTabNotice } from "@/modules/a11y/client";
import { NEW_TAB_NOTICE } from "@/modules/site-content/a11y";
import { markSent, unmarkSent, wasSentToday } from "../lib/dedupe";
import { createFormEvents, dispatchFormSuccess } from "../lib/events";
import { jstIsoString } from "../lib/jst";
import { OPTIN_CTA_ID, optinFields, submitToMautic } from "../lib/mautic";
import { OPTIN_TEXT } from "../lib/messages";
import { validateEmail } from "../lib/validate";
import FormField from "./FormField";

type Status =
  | "idle"
  | "submitting"
  | "failed"
  | "timeout"
  | "duplicate"
  | "closed"
  | "done";

interface OptinFormProps {
  /** MAUTIC_FORM_ID_OPTIN（未設定なら OptinFormBlock がこの枠を出さない） */
  formId: number;
  /** CONSENT_POLICY_VERSION（privacy_consent_version に送る） */
  policyVersion: string;
}

export default function OptinForm({ formId, policyVersion }: OptinFormProps) {
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const events = useMemo(
    () => createFormEvents("optin", formId, OPTIN_CTA_ID),
    [formId],
  );

  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  // 水和の前は送信ボタンを押せなくする（素のフォームとして送られるのを防ぐ）。JavaScript が無効なら押せないままなので、理由を OptinFormBlock の <noscript> で出す
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  // 受付時間外（0〜8 時）。水和の後にだけ判定し、1 分ごとと、タブが表示に戻ったときに更新する。
  // 時刻で切り替わったことは role="status" の領域で読み上げ、送信を押して分かったときは案内にフォーカスを移して読ませる（2 回読まれないように分ける）
  const [closed, setClosed] = useState(false);
  const [closedAnnouncement, setClosedAnnouncement] = useState("");
  const announcedByFocusRef = useRef(false);
  useEffect(() => {
    const update = () => {
      const outside = isOutsideServiceHours();
      setClosed(outside);
      if (outside) {
        if (!announcedByFocusRef.current)
          setClosedAnnouncement(OPTIN_TEXT.closedBody);
      } else {
        announcedByFocusRef.current = false;
        setClosedAnnouncement("");
        setStatus((prev) => (prev === "closed" ? "idle" : prev));
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") update();
    };
    update();
    const timer = window.setInterval(update, 60_000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const headingRef = useRef<HTMLParagraphElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const closedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (status === "failed" || status === "timeout" || status === "duplicate")
      alertRef.current?.focus();
    if (status === "closed") closedRef.current?.focus();
    if (status === "done") headingRef.current?.focus();
  }, [status]);

  const submitting = status === "submitting";
  const done = status === "done";

  const onSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    // 何も触れずに押すと、ここまでにフォーカスが入っていない（ボタンの onMouseDown）。誤りのイベントより先に、始めたことを送る（2 回目からは送らない）
    events.started();

    const invalid = validateEmail(email);
    setError(invalid);
    if (invalid) {
      setStatus("idle");
      events.validationFailed(["email"]);
      emailRef.current?.focus();
      return;
    }

    // 送信の直前にも判定し直す（1 分ごとの更新を待たない）。送らず、二重送信の印もイベントも付けない
    if (isOutsideServiceHours()) {
      announcedByFocusRef.current = true;
      setClosed(true);
      setStatus("closed");
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (wasSentToday(formId, normalizedEmail)) {
      // 案内が出たままもう一度押されると status が変わらず、上の effect は動かない。ここで案内にフォーカスを戻して、もう一度読ませる
      if (status === "duplicate") alertRef.current?.focus();
      setStatus("duplicate");
      events.failed("duplicate");
      return;
    }

    setStatus("submitting");
    markSent(formId, normalizedEmail);
    const outcome = await submitToMautic(
      formId,
      "optin",
      optinFields({
        email: normalizedEmail,
        policyVersion,
        now: jstIsoString(),
        // 記事のパスだけ（クエリは入れない）
        pageUrl: location.pathname,
        distinctId: getDistinctId() || null,
      }),
    );
    if (outcome.ok) {
      events.submitted();
      dispatchFormSuccess("optin");
      setStatus("done");
      return;
    }
    unmarkSent(formId, normalizedEmail);
    events.failed(outcome.kind);
    setStatus(outcome.kind === "timeout" ? "timeout" : "failed");
  };

  return (
    <div
      data-form-state={status === "idle" && error ? "invalid" : status}
      className="grid w-full gap-4 border-t border-border pt-6"
    >
      <p
        id={id("heading")}
        ref={headingRef}
        tabIndex={-1}
        className="phrase text-base leading-6 font-semibold text-text-heading"
      >
        {OPTIN_TEXT.heading}
      </p>
      {/* 完了の文。領域は先に置き、文字は完了したときだけ入れる（4.1.3） */}
      <p
        role="status"
        className={done ? "phrase text-base leading-7" : "sr-only"}
      >
        {done ? OPTIN_TEXT.done : ""}
      </p>
      {!done && (
        <form
          method="post"
          noValidate
          aria-labelledby={id("heading")}
          aria-describedby={id("description")}
          onSubmit={onSubmit}
          onFocusCapture={() => events.started()}
          className="grid gap-4"
        >
          <p id={id("description")} className="phrase type-small">
            {OPTIN_TEXT.description}
          </p>
          <p role="status" className="sr-only">
            {closedAnnouncement}
          </p>
          <fieldset disabled={submitting} className="grid min-w-0">
            <FormField
              label={OPTIN_TEXT.emailLabel}
              requirement="required"
              htmlFor={id("email")}
              error={error}
              errorId={id("email-error")}
            >
              <Input
                id={id("email")}
                ref={emailRef}
                type="email"
                name="email"
                autoComplete="email"
                inputMode="email"
                required
                placeholder={OPTIN_TEXT.emailPlaceholder}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  // エラーが出ている間だけ、入力のたびに検証し直す（直したのに赤字が残らないように）
                  if (error) setError(validateEmail(e.target.value));
                }}
                // 記事の途中の任意の枠なので、空のまま通り過ぎただけでは誤りにしない（空の誤りは送信のとき）
                onBlur={() => {
                  if (email.trim()) setError(validateEmail(email));
                }}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? id("email-error") : undefined}
              />
            </FormField>
          </fieldset>

          {(status === "failed" || status === "timeout") && (
            <Alert
              variant="destructive"
              ref={alertRef}
              tabIndex={-1}
              role="group"
              aria-labelledby={id("alert-title")}
              aria-describedby={id("alert-body")}
            >
              <CircleAlert aria-hidden="true" />
              <AlertTitle id={id("alert-title")}>
                {status === "timeout"
                  ? OPTIN_TEXT.timeoutTitle
                  : OPTIN_TEXT.failedTitle}
              </AlertTitle>
              <AlertDescription id={id("alert-body")}>
                {OPTIN_TEXT.failedBody}
              </AlertDescription>
            </Alert>
          )}
          {status === "duplicate" && (
            <Alert
              ref={alertRef}
              tabIndex={-1}
              role="group"
              aria-labelledby={id("alert-body")}
            >
              <Info aria-hidden="true" />
              <AlertDescription id={id("alert-body")}>
                {OPTIN_TEXT.duplicateBody}
              </AlertDescription>
            </Alert>
          )}
          {closed && (
            <Alert
              ref={closedRef}
              tabIndex={-1}
              role="group"
              aria-labelledby={id("closed-body")}
            >
              <Info aria-hidden="true" />
              <AlertDescription id={id("closed-body")}>
                {OPTIN_TEXT.closedBody}
              </AlertDescription>
            </Alert>
          )}
          {/* 同意の文はボタンのすぐ上に置く（押すことが同意と受信の希望になるため）。リンクは、入力を失わないよう無料相談と同じく新しいタブで開く */}
          <p id={id("consent")} className="phrase type-small">
            {OPTIN_TEXT.consent.before}
            <a
              href={OPTIN_TEXT.consent.href}
              target="_blank"
              rel="noopener"
              className="text-text-link underline underline-offset-4 hover:text-text-link-hover"
            >
              {OPTIN_TEXT.consent.linkText}
              <NewTabNotice text={NEW_TAB_NOTICE} />
            </a>
            {OPTIN_TEXT.consent.after}
          </p>
          <SendStatusAnnouncer
            state={submitting ? "sending" : "idle"}
            sendingText={OPTIN_TEXT.submitting}
          />
          <Button
            type="submit"
            size="lg"
            variant="outline"
            disabled={submitting || !hydrated || closed}
            // 押した瞬間に入力欄のフォーカスを外さない。外れると onBlur の検証でエラーの文が入り、ボタンが下へずれて click が起きない
            // （誤ったメールで 1 回目に押したことが無視される）。フォーカスの移し先は onSubmit と上の effect が決める
            onMouseDown={(e) => e.preventDefault()}
            className="h-11 w-full md:h-10 md:w-fit"
            aria-describedby={
              closed ? `${id("closed-body")} ${id("consent")}` : id("consent")
            }
          >
            <SendStatusMark state={submitting ? "sending" : "idle"} />
            {submitting ? OPTIN_TEXT.submitting : OPTIN_TEXT.button}
          </Button>
        </form>
      )}
    </div>
  );
}
