import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { CircleCheck, ShieldCheck, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { api, failure, preview, telegram, ticket } from "./api";
import { translator, type Label } from "./copy";
import type { Locale } from "../shared";

type Entry =
  | { status: "approved" | "queued" }
  | { status: "ready"; title: string; sitekey: string; ai: number };

type Action = "open" | "queue" | "verify";

const manual = preview || !!telegram?.initDataUnsafe.chat_join_request_query_id;

async function request(action: Action, payload?: object): Promise<Entry> {
  if (!preview) return api<Entry>("checkpoint", action, payload);
  if (action === "open")
    return {
      status: "ready",
      title: "TypeScript Community",
      sitekey: "",
      ai: 1,
    };
  return { status: action === "queue" ? "queued" : "approved" };
}

// Without a consent choice there is nothing to confirm first.
function startsAutomatically(entry: Entry) {
  return entry.status === "ready" && !entry.ai && !preview;
}

async function loadWidget() {
  if (window.turnstile) return;
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src =
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    const timeout = window.setTimeout(() => {
      script.remove();
      reject(new Error("error"));
    }, 10000);
    script.onload = () => {
      clearTimeout(timeout);
      resolve();
    };
    script.onerror = () => {
      clearTimeout(timeout);
      reject(new Error("error"));
    };
    document.head.append(script);
  });
}

export function Checkpoint({
  language,
  dark,
}: {
  language: Locale;
  dark: boolean;
}) {
  const t = translator(language);
  const [entry, setEntry] = useState<Entry>();
  const [error, setError] = useState<Label>();
  const [profile, setProfile] = useState(false);
  const [consent, setConsent] = useState(false);
  const [running, setRunning] = useState(false);
  const [sending, setSending] = useState(true);
  const lock = useRef(false);
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    request("open")
      .then(
        (next) => {
          setEntry(next);
          setRunning(startsAutomatically(next));
        },
        (reason: unknown) => setError(failure(reason)),
      )
      .finally(() => setSending(false));
  }, []);

  useEffect(() => {
    if (entry?.status !== "approved" || preview) return;
    const timer = window.setTimeout(() => telegram?.close(), 1200);
    return () => clearTimeout(timer);
  }, [entry]);

  async function send(action: Action, token?: string) {
    if (lock.current) return;
    lock.current = true;
    setSending(true);
    setError(undefined);
    try {
      const next = await request(action, {
        consent,
        profile: consent && profile,
        token,
      });
      setEntry(next);
      setRunning(startsAutomatically(next));
    } catch (reason) {
      const label = failure(reason);
      setRunning(false);
      // The admin route is only offered once the request has loaded.
      setError(label === "expired" || !entry || !manual ? label : "retryHint");
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  const verify = useEffectEvent((token: string) => void send("verify", token));

  useEffect(() => {
    if (!running || sending || entry?.status !== "ready" || !container.current)
      return;
    const target = container.current;
    let cancelled = false;
    let id: string | null | undefined;
    const retry = () => {
      if (cancelled || lock.current) return;
      setRunning(false);
      setError(manual ? "retryHint" : "error");
    };
    void loadWidget()
      .then(() => {
        if (cancelled) return;
        id = window.turnstile!.render(target, {
          sitekey: entry.sitekey,
          action: "join",
          cData: ticket ?? undefined,
          appearance: "interaction-only",
          size: "flexible",
          language: language.startsWith("en-") ? "en" : language.toLowerCase(),
          theme: dark ? "dark" : "light",
          callback: (value: string) => {
            if (!cancelled) verify(value);
          },
          "error-callback": retry,
          "expired-callback": retry,
          "timeout-callback": retry,
        });
        if (!id) retry();
      })
      .catch(retry);
    return () => {
      cancelled = true;
      if (id) window.turnstile?.remove(id);
    };
  }, [entry, running, sending, language, dark]);
  const done = entry && entry.status !== "ready";
  const title =
    entry?.status === "ready" ? entry.title : entry && t(entry.status);
  const locked = running || sending;
  return (
    <section className="mx-auto mt-4 flex max-w-md flex-col items-center gap-6 rounded-[20px] bg-card px-4 py-8 text-center sm:mt-8 sm:px-7">
      <div className="grid size-14 place-items-center rounded-2xl bg-accent text-primary">
        {done ? <CircleCheck size={31} /> : <ShieldCheck size={31} />}
      </div>
      {entry && title && (
        <div className="space-y-1.5" role={done ? "status" : undefined}>
          <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">
            {title}
          </h1>
          {entry.status !== "approved" && (
            <p className="text-sm text-muted-foreground">
              {t(done ? "queuedInfo" : "joinInfo")}
            </p>
          )}
          {preview && (
            <small className="block text-muted-foreground">
              {t("preview")}
            </small>
          )}
        </div>
      )}
      {entry?.status === "ready" && !!entry.ai && (
        <div className="w-full divide-y rounded-xl bg-background px-4">
          <Consent
            title={t("consentTitle")}
            info={t("consent")}
            checked={consent}
            disabled={locked}
            onChange={(next) => {
              setConsent(next);
              if (!next) setProfile(false);
            }}
          />
          {consent && (
            <Consent
              title={t("profileTitle")}
              info={t("profileConsent")}
              checked={profile}
              disabled={locked}
              onChange={setProfile}
            />
          )}
        </div>
      )}
      {entry?.status === "ready" && manual && consent && (
        <p className="text-sm text-muted-foreground">{t("consentScope")}</p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {t(error)}
        </p>
      )}
      <div className="w-full empty:hidden" ref={container} />
      {done || error === "expired" ? (
        <Button
          className="h-12 w-full rounded-xl text-base"
          onClick={() => (preview ? location.assign("/") : telegram?.close())}
        >
          {t("close")}
        </Button>
      ) : (
        <div className="grid w-full gap-2">
          <Button
            className="h-12 rounded-xl text-base"
            disabled={locked}
            onClick={() => {
              setError(undefined);
              if (!entry) void send("open");
              else if (preview) void send("verify");
              else setRunning(true);
            }}
          >
            {locked && <LoaderCircle className="animate-spin" />}
            {locked
              ? t(entry ? "verifying" : "loading")
              : t(error ? "retry" : "verify")}
          </Button>
          {manual && entry && (
            <Button
              variant="ghost"
              className="h-11 rounded-xl text-primary hover:text-primary"
              disabled={sending}
              onClick={() => void send("queue")}
            >
              {t("manual")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function Consent({
  title,
  info,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  info: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <label className="flex cursor-pointer gap-3 py-4 text-left text-sm">
      <Checkbox
        className="size-5.5 rounded-[6px] border-muted-foreground"
        checked={checked}
        disabled={disabled}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-info`}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <span>
        <span id={`${id}-title`} className="block font-medium">
          {title}
        </span>
        <span
          id={`${id}-info`}
          className="mt-1 block leading-relaxed text-muted-foreground"
        >
          {info}
        </span>
      </span>
    </label>
  );
}
