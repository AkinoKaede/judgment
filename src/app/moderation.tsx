import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  CircleCheck,
  History,
  Inbox,
  LoaderCircle,
  RefreshCw,
  Settings2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Desk, Locale, ReviewAction } from "../shared";
import { api, failure, preview } from "./api";
import { Controls } from "./controls";
import { translator, type Label } from "./copy";
import { Report } from "./report";

export type Action = "open" | ReviewAction | "settings";
const notices = {
  settings: "saved",
  allowed: "allowed",
  delete: "deleted",
  delete_all: "purged",
  delete_and_mute_1h: "deleted",
  delete_and_mute_24h: "deleted",
  delete_all_and_eject: "removed",
  delete_all_and_ban: "banned",
} as const satisfies Record<Exclude<Action, "open">, Label>;
const tabs = { queue: Inbox, history: History, settings: Settings2 };

async function request(action: Action, payload: object = {}): Promise<Desk> {
  if (import.meta.env.DEV && preview)
    return (await import("./preview")).respond(action, payload);
  return api<Desk>("desk", action, payload);
}

function focusPanel(root: HTMLElement | null) {
  root
    ?.querySelector<HTMLElement>('[role="tabpanel"][data-state="active"]')
    ?.focus({ preventScroll: true });
}

export function Moderation({ language }: { language: Locale }) {
  const t = translator(language);
  const [data, setData] = useState<Desk>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<Label>();
  const [notice, setNotice] = useState<Label>();
  const timer = useRef<number>(undefined);
  const lock = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);

  useEffect(() => {
    request("open")
      .then(setData, (reason: unknown) => setError(failure(reason)))
      .finally(() => setBusy(false));
    return () => clearTimeout(timer.current);
  }, []);

  // A decision or save removes the focused control, so move focus to its panel.
  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    focusPanel(root.current);
  }, [busy]);

  async function update(action: Action, payload?: object) {
    if (lock.current) return;
    lock.current = true;
    refocus.current = action !== "open";
    clearTimeout(timer.current);
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const next = await request(action, payload);
      setData(next);
      if (next.unconfirmed) setError("unconfirmed");
      else if (action !== "open") {
        setNotice(next.emptyPurge ? "emptyPurge" : notices[action]);
        timer.current = window.setTimeout(() => setNotice(undefined), 2500);
      }
    } catch (reason) {
      const label = failure(reason);
      setError(label);
      if (label === "expired") setData(undefined);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  if (!data)
    return (
      <div
        role="status"
        className="mt-16 flex flex-col items-center gap-4 text-center text-sm text-muted-foreground"
      >
        {!error && <LoaderCircle className="animate-spin" aria-hidden />}
        <p>{t(error ?? "loading")}</p>
        {error && error !== "expired" && (
          <Button
            className="h-11 rounded-xl px-6"
            onClick={() => void update("open")}
          >
            {t("retry")}
          </Button>
        )}
      </div>
    );

  const { branch } = data;
  const observing = !!branch.observe;
  return (
    <>
      {preview && (
        <a
          className="mb-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary"
          href="/?ticket=test"
        >
          {t("verify")} ({t("preview")})
          <ArrowUpRight size={14} aria-hidden />
        </a>
      )}
      <div className="mb-5 flex items-center justify-between gap-3">
        <div>
          <h1 className="text-[clamp(1.5rem,6vw,2.125rem)] leading-tight font-bold tracking-tight wrap-anywhere">
            {branch.title}
          </h1>
          {observing && (
            <Badge variant="secondary" className="mt-2">
              {t("observe")}
            </Badge>
          )}
        </div>
        <Button
          aria-label={t("refresh")}
          variant="ghost"
          size="icon-lg"
          className="size-11 rounded-full bg-card text-primary"
          disabled={busy}
          onClick={() => void update("open")}
        >
          <RefreshCw className={busy ? "animate-spin" : ""} />
        </Button>
      </div>
      <Tabs
        ref={root}
        defaultValue={observing || !data.pending ? "history" : "queue"}
        className="gap-4"
      >
        <TabsList className="h-11! w-full rounded-xl p-1">
          {(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => {
            const Icon = tabs[key];
            return (
              <TabsTrigger
                key={key}
                value={key}
                className="before:absolute before:-inset-y-1 before:inset-x-0"
              >
                <Icon />
                {t(key)}
                {key === "queue" && !!data.pending && (
                  <span className="rounded-md bg-accent px-1.5 text-xs font-semibold text-primary tabular-nums">
                    {data.pending}
                  </span>
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>
        {(["queue", "history"] as const).map((tab) => {
          const rows = tab === "queue" ? data.incidents : data.history;
          const note: Label | false =
            tab === "history"
              ? "recent"
              : observing
                ? "reviewPaused"
                : data.pending > rows.length && "newest";
          return (
            <TabsContent
              key={tab}
              value={tab}
              inert={busy}
              className="space-y-3"
            >
              {!!rows.length && note && (
                <p className="px-4 text-sm text-muted-foreground">{t(note)}</p>
              )}
              {rows.map((item) => (
                <Report
                  key={item.revision}
                  item={item}
                  language={language}
                  observing={observing}
                  canSanction={!!branch.supergroup && data.canRestrict}
                  onDecide={(action) =>
                    void update(action, {
                      message: item.message,
                      revision: item.revision,
                      version: branch.version,
                    })
                  }
                />
              ))}
              {!rows.length && (
                <div className="grid justify-items-center gap-3 rounded-[20px] bg-card px-4 py-12 text-center text-sm text-muted-foreground">
                  <CircleCheck className="text-primary" size={30} aria-hidden />
                  {t(tab === "queue" ? "empty" : "noHistory")}
                </div>
              )}
            </TabsContent>
          );
        })}
        <TabsContent
          value="settings"
          forceMount
          className="data-[state=inactive]:hidden"
          inert={busy}
        >
          <Controls
            key={branch.version}
            data={data}
            language={language}
            onSave={({ ai, observe, rules, version }) =>
              void update("settings", {
                ai: !!ai,
                observe: !!observe,
                rules,
                version,
              })
            }
          />
        </TabsContent>
      </Tabs>
      <div className="toast">
        <div role="status">
          {notice && (
            <p className="rounded-xl bg-foreground px-4 py-3 text-sm font-medium text-background shadow-lg">
              {t(notice)}
            </p>
          )}
        </div>
        <div role="alert">
          {error && (
            <div className="flex items-center gap-1 rounded-xl bg-foreground py-1 pr-1 pl-4 text-sm text-background shadow-lg">
              <p className="py-2">{t(error)}</p>
              <Button
                variant="ghost"
                aria-label={t("close")}
                className="size-11 hover:bg-background/15 hover:text-background dark:hover:bg-background/15"
                onClick={() => {
                  setError(undefined);
                  focusPanel(root.current);
                }}
              >
                <X />
              </Button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
