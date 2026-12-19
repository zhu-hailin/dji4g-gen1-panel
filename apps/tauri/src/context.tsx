import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { dictionaries } from "./i18n";
import type { Lang, Theme } from "./bridge/types";

interface I18n { lang: Lang; copy: (typeof dictionaries)[Lang]; }
const I18nContext = createContext<I18n | null>(null);
export function I18nProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  const value = useMemo(() => ({ lang, copy: dictionaries[lang] }), [lang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
export function useI18n(): I18n {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("I18nProvider missing");
  return ctx;
}
export type Density = "comfortable" | "compact";
export function useTheme(theme: Theme, systemDark: boolean) {
  useEffect(() => {
    const root = document.documentElement;
    const resolved = theme === "system" ? (systemDark ? "dark" : "light") : theme;
    root.dataset.theme = resolved;
    root.style.colorScheme = resolved;
  }, [theme, systemDark]);
}
export function useSystemDark(): boolean {
  const query = "(prefers-color-scheme: dark)";
  const [dark, setDark] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && !!window.matchMedia(query)?.matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query); if (!mq) return;
    const on = () => setDark(mq.matches);
    on(); mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return dark;
}
