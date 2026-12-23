import { useState, type ReactNode } from "react";
import { Check, ChevronDown, ExternalLink, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  sanctions,
  type Incident,
  type Locale,
  type ReviewAction,
} from "../shared";
import { preview, telegram } from "./api";
import { translator, type Copy, type Label } from "./copy";

const avatars = [
  "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  "bg-pink-500/10 text-pink-700 dark:text-pink-300",
  "bg-orange-500/15 text-orange-800 dark:text-orange-300",
];

type Choice = Exclude<ReviewAction, "allowed">;
type Decide = (action: ReviewAction) => void;
const consequences: Record<Choice, Label[]> = {
  delete: ["deleteInfo"],
  delete_all: ["purgeInfo"],
  delete_and_mute_1h: ["muteInfo"],
  delete_and_mute_24h: ["muteInfo"],
  delete_all_and_eject: ["purgeInfo", "ejectInfo"],
  delete_all_and_ban: ["purgeInfo", "banInfo"],
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2">
      <dt>{label}</dt>
      <dd className="max-w-[60%] text-right font-medium text-foreground tabular-nums">
        {children}
      </dd>
    </div>
  );
}

function Details({ item, language }: { item: Incident; language: Locale }) {
  const t = translator(language);
  const { activity, profile, recommendation } = item;
  const considered = recommendation && [
    ...(recommendation.context ? [t("context")] : []),
    ...(recommendation.avatar ? [t("avatar")] : []),
  ];
  return (
    <details className="group mt-2 text-sm text-muted-foreground">
      <summary className="flex min-h-11 list-none items-center gap-2 rounded-lg">
        {t("behavior")}
        <span className="ml-auto shrink-0 tabular-nums">
          <b className="font-semibold text-foreground">{profile.score}</b>/100
        </span>
        <ChevronDown
          size={16}
          aria-hidden
          className="shrink-0 transition-transform group-open:rotate-180"
        />
      </summary>
      <dl className="mb-3 divide-y rounded-xl bg-background px-3 py-1">
        {activity && (
          <>
            <Row label={t("joined")}>
              {activity.joined
                ? new Date(activity.joined * 1000).toLocaleDateString(
                    language,
                    { dateStyle: "medium" },
                  )
                : t("unknown")}
            </Row>
            <Row label={t("priorMessages")}>
              {activity.priorMessages.toLocaleString(language)}
            </Row>
            <Row label={t("automatic")}>{activity.automaticDeletes}</Row>
          </>
        )}
        <Row label={t("penalties")}>
          {profile.removed}
          {!!profile.penalty && ` (+${profile.penalty})`}
        </Row>
        <Row label={t("credits")}>
          {profile.cleared}
          {!!profile.credit && ` (−${profile.credit})`}
        </Row>
        {!!profile.repeat && <Row label={t("repeat")}>+{profile.repeat}</Row>}
        {recommendation && (
          <Row label={t("suggested")}>{t(recommendation.choice)}</Row>
        )}
        {!!considered?.length && (
          <Row label={t("considered")}>
            {considered.map((source) => (
              <span key={source} className="block">
                {source}
              </span>
            ))}
          </Row>
        )}
      </dl>
    </details>
  );
}

function DeleteDialog({
  author,
  pending,
  t,
  canSanction,
  onConfirm,
}: {
  author: string;
  pending: boolean;
  t: Copy;
  canSanction: boolean;
  onConfirm: Decide;
}) {
  const initial = pending ? "delete" : "delete_all";
  const [choice, setChoice] = useState<Choice>(initial);
  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (open) setChoice(initial);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button className="action-label h-11 rounded-full bg-red-500/10 px-4! text-red-700 hover:bg-red-500/20 max-[460px]:grow dark:text-red-300">
          <Trash2 />
          {t(pending ? "delete" : "delete_all")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            <span className="sr-only">{t(choice)} </span>
            <bdi>{author}</bdi>
          </AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            {consequences[choice].map((key) => (
              <span key={key} className="block">
                {t(key)}
              </span>
            ))}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {pending && (
          <Select
            value={choice}
            onValueChange={(value) => setChoice(value as Choice)}
          >
            <SelectTrigger
              aria-label={t("memberAction")}
              className="h-11! w-full rounded-xl"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {(
                [
                  "delete",
                  "delete_all",
                  ...(canSanction ? sanctions : []),
                ] as const
              ).map((option) => (
                <SelectItem key={option} value={option}>
                  {t(option === "delete" ? "deleteOnly" : option)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => onConfirm(choice)}
          >
            {t(choice)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function outcome(item: Incident, t: Copy, language: Locale) {
  if (!item.removal) return null;
  if (item.removal !== 1) return t("unconfirmed");
  if (item.muteUntil) {
    const until = new Date(item.muteUntil * 1000).toLocaleString(language, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    return `${t("muted")} ${until}`;
  }
  return t(item.sanction === "delete_all_and_ban" ? "banned" : "removed");
}

export function Report({
  item,
  language,
  observing,
  canSanction,
  onDecide,
}: {
  item: Incident;
  language: Locale;
  observing: boolean;
  canSanction: boolean;
  onDecide: Decide;
}) {
  const t = translator(language);
  const created = new Date(item.created * 1000);
  const chat = String(item.chat);
  const link =
    chat.startsWith("-100") &&
    item.status !== "deleted" &&
    item.status !== "purged" &&
    !preview
      ? `https://t.me/c/${chat.slice(4)}/${item.message}`
      : null;
  const pending = item.status === "pending";
  const actionable =
    !observing &&
    !(item.sanction === "delete_all_and_ban" && item.removal === 1);
  const memberOutcome = outcome(item, t, language);
  return (
    <article className="rounded-[20px] bg-card p-4 sm:px-5">
      <div className="flex items-center gap-3">
        <div
          aria-hidden
          className={cn(
            "grid size-10 shrink-0 place-items-center rounded-full font-semibold",
            avatars[(item.author.codePointAt(0) ?? 0) % avatars.length],
          )}
        >
          {Array.from(item.author)[0]}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[17px] leading-snug font-semibold tracking-tight">
            <bdi>{item.author}</bdi>
          </h2>
          <time
            dateTime={created.toISOString()}
            className="text-xs text-muted-foreground tabular-nums"
          >
            {created.toLocaleString(language, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
          </time>
        </div>
        <Badge
          variant="secondary"
          className={cn(
            "max-w-[42%] rounded-md px-2 py-1 whitespace-normal",
            pending && "bg-amber-500/10 text-amber-800 dark:text-amber-300",
            (item.status === "deleted" || item.status === "purged") &&
              "bg-red-500/10 text-red-700 dark:text-red-300",
          )}
        >
          {t(pending ? item.signal : item.status)}
        </Badge>
      </div>
      {!pending && (
        <p className="mt-3 text-sm text-muted-foreground">{t(item.signal)}</p>
      )}
      {memberOutcome && <p className="mt-1 text-sm">{memberOutcome}</p>}
      <Details item={item} language={language} />
      {(link || actionable) && (
        <div className="mt-1 flex flex-wrap items-center justify-end gap-2 border-t pt-3">
          {link && (
            <Button
              variant="link"
              className="mr-auto h-11 gap-1 px-0! max-[460px]:w-full max-[460px]:justify-start"
              onClick={() => telegram?.openTelegramLink(link)}
            >
              {t("view")}
              <ExternalLink />
            </Button>
          )}
          {actionable && (
            <>
              {pending && (
                <Button
                  className="action-label h-11 rounded-full bg-blue-500/10 px-4! text-primary hover:bg-blue-500/20 max-[460px]:grow"
                  onClick={() => onDecide("allowed")}
                >
                  <Check />
                  {t("allow")}
                </Button>
              )}
              <DeleteDialog
                author={item.author}
                t={t}
                pending={pending}
                canSanction={canSanction && !item.removal}
                onConfirm={onDecide}
              />
            </>
          )}
        </div>
      )}
    </article>
  );
}
