import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import en from "./en";
import { createTranslator, DEFAULT_LOCALE, negotiateLocale, pseudoLocalize, type Catalog, type Translator, type Values } from "./core";

export const EN: Catalog = en;
/** Shipped catalogs. Real translations load on demand (a chunk of their own), so English users download none of them. */
const CATALOGS: Record<string, Catalog> = { en: EN };
const LOADERS: Record<string, () => Promise<Catalog>> = { he: () => import("./he").then((m) => m.HE) };
/** The Language setting's choices, each named in its own language (M5 lane AN). */
export const LANGUAGES: readonly { tag: string; name: string }[] = [{ tag: "en", name: "English" }, { tag: "he", name: "עברית" }];
/** The test-only pseudo-locales are built on first use (a click in the language menu), not at startup. */
const PSEUDO: Record<string, "accent" | "bidi"> = { "en-XA": "accent", "en-XB": "bidi" };
const catalogOf = (l: string): Catalog => CATALOGS[l] ?? (PSEUDO[l] ? (CATALOGS[l] = pseudoLocalize(EN, PSEUDO[l]!)) : EN);
/** Pseudo-locales are for testing layout; they are never picked by negotiation, only by an explicit override. */
export const LOCALES = ["en", ...Object.keys(LOADERS), ...Object.keys(PSEUDO)];
/** Eshel 2026-12-14: English is what everyone sees until someone picks another language in the menu; the phone's language is not followed. */
const NEGOTIABLE = ["en"];
const STORE_KEY = "overcut.locale";

function readOverride(): string | null {
  try {
    const v = localStorage.getItem(STORE_KEY);
    return v && LOCALES.includes(v) ? v : null;
  } catch {
    return null;
  }
}

/** Override (persisted locally) first, then the browser's language list, then English. */
export function initialLocale(): string {
  return readOverride() ?? negotiateLocale(typeof navigator === "undefined" ? [] : navigator.languages ?? [navigator.language], NEGOTIABLE);
}

/** Loads a translation's chunk before it is shown. Fails soft: offline before the chunk was ever loaded, the app stays in English. */
export async function loadLocale(locale: string): Promise<void> {
  const load = LOADERS[locale];
  if (!load || CATALOGS[locale]) return;
  try {
    CATALOGS[locale] = await load();
  } catch { /* stays English */ }
}

const isLoaded = (l: string): boolean => !LOADERS[l] || !!CATALOGS[l];

export function applyLocale(locale: string, root: HTMLElement = document.documentElement): void {
  if (!isLoaded(locale)) locale = DEFAULT_LOCALE; // not loaded (yet): English, left to right
  const tr = createTranslator(locale, catalogOf(locale), EN);
  root.lang = locale;
  root.dir = tr.dir;
}

type Ctx = Translator & { setLocale: (l: string | null) => void };
const I18nContext = createContext<Ctx>({ ...createTranslator(DEFAULT_LOCALE, EN), setLocale: () => undefined });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLoc] = useState(() => { const l = initialLocale(); return isLoaded(l) ? l : DEFAULT_LOCALE; });
  useEffect(() => applyLocale(locale), [locale]);
  const setLocale = useCallback((l: string | null) => {
    try {
      if (l) localStorage.setItem(STORE_KEY, l);
      else localStorage.removeItem(STORE_KEY);
    } catch { /* private mode: the choice just lasts this session */ }
    const next = l ?? initialLocale();
    void loadLocale(next).then(() => setLoc(isLoaded(next) ? next : DEFAULT_LOCALE));
  }, []);
  const value = useMemo<Ctx>(() => ({ ...createTranslator(locale, catalogOf(locale), EN), setLocale }), [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): Ctx {
  return useContext(I18nContext);
}
export type { Values };
