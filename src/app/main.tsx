import "@fontsource-variable/inter";
import "./style.css";
import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { createRoot } from "react-dom/client";
import { Globe, Monitor, Moon, Sun, ShieldCheck } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import { chat, ticket, preview, telegram } from "./api";
import { locales, localeFor, type Locale } from "../shared";
import { translator } from "./copy";
import { Checkpoint } from "./checkpoint";
import { Moderation } from "./moderation";

const themes = { system: Monitor, light: Sun, dark: Moon };
type Theme = keyof typeof themes;
const names = {
  "en-US": "🇺🇸 English (United States)",
  "en-GB": "🇬🇧 English (United Kingdom)",
  "zh-CN": "🇨🇳 中文（中国）",
  "zh-TW": "🇹🇼 中文（臺灣）",
  ja: "🇯🇵 日本語",
};
const media = matchMedia("(prefers-color-scheme: dark)");

function prefersDark() {
  const scheme = telegram?.initData ? telegram.colorScheme : undefined;
  return scheme ? scheme === "dark" : media.matches;
}

function subscribeScheme(notify: () => void) {
  media.addEventListener("change", notify);
  telegram?.onEvent?.("themeChanged", notify);
  return () => {
    media.removeEventListener("change", notify);
    telegram?.offEvent?.("themeChanged", notify);
  };
}

function App() {
  const [language, setLanguage] = useState<Locale>(() => {
    const stored = localStorage.getItem("language") as Locale;
    if (String(stored) === "en") return "en-US";
    return locales.includes(stored)
      ? stored
      : localeFor(telegram?.initDataUnsafe.user?.language_code);
  });
  const [mode, setMode] = useState<Theme>(() => {
    const saved = localStorage.getItem("theme");
    return saved === "dark" || saved === "light" ? saved : "system";
  });
  const systemDark = useSyncExternalStore(subscribeScheme, prefersDark);
  const dark = mode === "system" ? systemDark : mode === "dark";
  const t = translator(language);
  const Icon = themes[mode];
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  useEffect(() => localStorage.setItem("theme", mode), [mode]);
  useEffect(() => {
    document.documentElement.lang = language;
    localStorage.setItem("language", language);
  }, [language]);

  const publicPage =
    !preview && (!telegram?.initData || (!ticket && chat >= 0));
  return (
    <>
      <header className="bg-background/90 sticky top-0 z-10 backdrop-blur-xl">
        <div className="mx-auto flex flex-wrap max-w-3xl items-center justify-between gap-1 px-4 min-h-14 sm:h-18 sm:px-6">
          <div className="flex gap-2 items-center font-bold tracking-tight text-[19px] sm:text-xl">
            <span className="grid place-items-center size-8 rounded-[10px] bg-blue-600 text-white dark:bg-blue-500">
              <ShieldCheck size={22} />
            </span>
            Judgment
          </div>
          <div className="ml-auto flex items-center sm:gap-1.5">
            <Select value={mode} onValueChange={(v) => setMode(v as Theme)}>
              <SelectTrigger
                aria-label={t("theme")}
                className="h-11! w-11 justify-center p-0 border-transparent shadow-none hover:bg-muted [&>svg:last-child]:hidden"
              >
                <Icon className="size-4.5 text-foreground" />
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                {(Object.keys(themes) as Theme[]).map((key) => {
                  const ModeIcon = themes[key];
                  return (
                    <SelectItem key={key} value={key}>
                      <ModeIcon />
                      {t(key)}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
            <Select
              value={language}
              onValueChange={(v) => setLanguage(v as Locale)}
            >
              <SelectTrigger
                aria-label={t("language")}
                className="h-11! border-transparent bg-transparent! shadow-none hover:bg-muted! max-sm:w-11 max-sm:justify-center max-sm:p-0 max-sm:[&>svg:last-child]:hidden"
              >
                <Globe className="size-4.5 text-foreground sm:hidden" />
                <span className="max-sm:sr-only">{names[language]}</span>
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                {locales.map((l) => (
                  <SelectItem key={l} value={l}>
                    {names[l]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-4 pt-1 sm:px-6 sm:pt-4">
        {publicPage ? (
          <p className="mx-auto mt-16 max-w-sm text-center text-muted-foreground">
            {t("public")}
          </p>
        ) : ticket ? (
          <Checkpoint language={language} dark={dark} />
        ) : (
          <Moderation language={language} />
        )}
      </main>
    </>
  );
}
telegram?.ready();
telegram?.expand();
createRoot(document.getElementById("root")!).render(<App />);
