import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  actions,
  categories,
  dailyLimit,
  isSanction,
  validThreshold,
  type Branch,
  type Desk,
  type Locale,
} from "../shared";
import { translator } from "./copy";

const ruleLabels = {
  scam: "ruleScam",
  solicitation: "solicitation",
  invite: "ruleInvite",
  repeat: "ruleRepeat",
} as const;
const heading = "text-[17px] font-semibold tracking-tight";
const footnote = "text-sm text-muted-foreground";

export function Controls({
  data,
  language,
  onSave,
}: {
  data: Desk;
  language: Locale;
  onSave: (settings: Branch) => void;
}) {
  const t = translator(language);
  const id = useId();
  const [branch, setBranch] = useState(data.branch);
  const [threshold, setThreshold] = useState(String(data.branch.threshold));
  const value = Number(threshold.replace(",", "."));
  const valid = validThreshold(value) && /^\d{1,3}([.,]\d)?$/.test(threshold);
  const dirty =
    branch.observe !== data.branch.observe ||
    branch.ai !== data.branch.ai ||
    value !== data.branch.threshold ||
    !valid ||
    categories.some((key) => branch.rules[key] !== data.branch.rules[key]);
  // Keep the edited field visible when the save bar appears over the page.
  useEffect(() => {
    if (dirty) document.activeElement?.scrollIntoView({ block: "nearest" });
  }, [dirty, valid]);
  const chosen = Object.values(branch.rules);
  const usage = Math.min(1, data.spent / dailyLimit);
  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && dirty) onSave({ ...branch, threshold: value });
      }}
    >
      <fieldset aria-describedby={`${id}-mode`}>
        <legend className={`mb-2 px-4 ${heading}`}>{t("mode")}</legend>
        <div className="grid h-11 grid-cols-2 rounded-xl bg-muted p-1">
          {(["enforce", "observe"] as const).map((mode) => (
            <label
              key={mode}
              className="relative grid cursor-pointer place-items-center rounded-lg before:absolute before:-inset-y-1 before:inset-x-0 text-sm font-medium text-muted-foreground transition-colors has-checked:bg-card has-checked:text-foreground has-checked:shadow-sm has-focus-visible:ring-[3px] has-focus-visible:ring-ring dark:has-checked:bg-segment"
            >
              <input
                type="radio"
                name="mode"
                className="sr-only"
                checked={!!branch.observe === (mode === "observe")}
                onChange={() =>
                  setBranch({ ...branch, observe: Number(mode === "observe") })
                }
              />
              {t(mode)}
            </label>
          ))}
        </div>
        <p id={`${id}-mode`} className={`mt-2 px-4 ${footnote}`}>
          {t(branch.observe ? "observeInfo" : "enforceInfo")}
        </p>
      </fieldset>

      <section>
        <h2 className={`mb-2 px-4 ${heading}`}>{t("rules")}</h2>
        <div className="divide-y rounded-[20px] bg-card px-4">
          {categories.map((key) => (
            <div
              key={key}
              className="flex min-h-14 flex-wrap items-center justify-between gap-x-2 py-1.5"
            >
              <span>{t(ruleLabels[key])}</span>
              <Select
                value={branch.rules[key]}
                onValueChange={(choice) =>
                  setBranch({
                    ...branch,
                    rules: { ...branch.rules, [key]: choice },
                  })
                }
              >
                <SelectTrigger
                  aria-label={t(ruleLabels[key])}
                  className="ml-auto h-11! border-0 bg-transparent! px-0 text-primary shadow-none"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end" position="popper">
                  {actions
                    .filter(
                      (action) => branch.supergroup || !isSanction(action),
                    )
                    .map((action) => (
                      <SelectItem value={action} key={action}>
                        {t(action)}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          ))}
        </div>
        <div className={`mt-2 space-y-2 px-4 ${footnote}`}>
          <p>{t(branch.supergroup ? "ruleInfo" : "basicRuleInfo")}</p>
          {!!branch.supergroup && chosen.includes("adaptive") && (
            <p>{t("adaptiveInfo")}</p>
          )}
          {chosen.includes("ban") && (
            <p className="text-red-700 dark:text-red-300">{t("banInfo")}</p>
          )}
        </div>
      </section>

      <section>
        <h2 className={`mb-2 px-4 ${heading}`}>{t("ai")}</h2>
        <div className="divide-y rounded-[20px] bg-card px-4">
          <label className="flex min-h-14 items-center justify-between gap-4 py-3">
            <span>
              {t("aiSwitch")}
              <span className={`mt-0.5 block ${footnote}`}>{t("details")}</span>
            </span>
            <Switch
              checked={!!branch.ai}
              aria-label={t("aiSwitch")}
              onCheckedChange={(next) =>
                setBranch({ ...branch, ai: Number(next) })
              }
            />
          </label>
          <div className="py-3">
            <div className="flex items-center justify-between gap-4">
              <label htmlFor={`${id}-threshold`}>{t("threshold")}</label>
              <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
                <Input
                  id={`${id}-threshold`}
                  inputMode="decimal"
                  value={threshold}
                  aria-invalid={!valid}
                  aria-describedby={`${id}-hint`}
                  onChange={(event) => setThreshold(event.target.value)}
                  className="h-11 w-20 scroll-mt-20 scroll-mb-36 rounded-xl text-right text-foreground tabular-nums md:text-base"
                />
                %
              </span>
            </div>
            <p
              id={`${id}-hint`}
              aria-live="polite"
              className={
                valid
                  ? `mt-1 ${footnote}`
                  : "mt-1 text-sm text-red-700 dark:text-red-300"
              }
            >
              {t(valid ? "thresholdInfo" : "invalidThreshold")}
            </p>
          </div>
        </div>
      </section>

      <section className="px-4">
        <div className="mb-3 flex items-baseline justify-between gap-4">
          <h2 className={heading}>{t("budget")}</h2>
          <span className={`${footnote} tabular-nums`}>
            {usage.toLocaleString(language, {
              style: "percent",
              maximumFractionDigits: 0,
            })}
          </span>
        </div>
        <Progress aria-label={t("budget")} value={usage * 100} />
        <p className={`mt-2 ${footnote}`}>{t("budgetInfo")}</p>
      </section>

      {dirty && (
        <div className="sticky bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-10 grid grid-cols-2 gap-2 rounded-[20px] border bg-card p-2 shadow-lg">
          <Button
            variant="secondary"
            className="h-11 rounded-xl"
            onClick={() => {
              setBranch(data.branch);
              setThreshold(String(data.branch.threshold));
            }}
          >
            {t("discard")}
          </Button>
          <Button type="submit" disabled={!valid} className="h-11 rounded-xl">
            {t("save")}
          </Button>
        </div>
      )}
    </form>
  );
}
