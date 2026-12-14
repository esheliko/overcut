import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { rememberFocus } from "../a11y/restoreFocus";
import { useReturnFocus } from "../a11y/returnFocus";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { useBackClose } from "../layout/backStack";
import { buildKeymap, chordLabel, commandById } from "../commands/registry";
import { useKeymapSettings } from "../commands/useKeymap";
import bundled from "./articles/en.json";
import { cheatSheet, fillKeys, searchArticles, type Article } from "./model";
import "./help.css";

const ARTICLES: readonly Article[] = (bundled as { articles: Article[] }).articles;
const isApple = (): boolean => typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
/** Groups the shortcuts dialog names; the rest have a label of their own here. */
const OWN_GROUP_LABEL = new Set(["media", "record"]);
type Tab = "articles" | "keys";

/**
 * Help (M3 T3-07, UX-13): short task articles bundled with the app and a keyboard cheat sheet read from the live keymap. A side panel on
 * desktop, a full-height sheet on a phone (CSS). One search field filters both tabs. Esc, Back or the close button closes it.
 */
export function HelpPanel({ onClose, onShortcuts, initialTab = "articles" }: { onClose(): void; onShortcuts(): void; initialTab?: Tab }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const articleHead = useRef<HTMLHeadingElement>(null);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const lastOpened = useRef<string | null>(null);
  const settings = useKeymapSettings();
  const apple = isApple();
  const keymap = useMemo(() => buildKeymap(settings), [settings]);
  const keyOf = (id: string): string => { const k = (keymap.get(id) ?? commandById(id)?.keys ?? [])[0]; return k ? chordLabel(k, apple) : ""; };
  useReturnFocus();
  useBackClose(true, onClose);
  useEffect(() => {
    const d = ref.current;
    const back = rememberFocus();
    if (d && !d.open) d.showModal();
    search.current?.focus({ preventScroll: true });
    return () => { d?.close(); back(); };
  }, []);
  useEffect(() => {
    if (open) articleHead.current?.focus({ preventScroll: true });
    else if (lastOpened.current) ref.current?.querySelector<HTMLElement>(`[data-testid="help-article-${lastOpened.current}"]`)?.focus({ preventScroll: true });
  }, [open]);

  const found = searchArticles(ARTICLES, query, keyOf);
  const sheet = cheatSheet(keymap, (id) => t(`cmd.${id}`), apple, query);
  const article = open ? ARTICLES.find((a) => a.id === open) ?? null : null;
  const fill = (s: string) => fillKeys(s, keyOf, t("help.noKey"));
  const pick = (next: Tab) => { setTab(next); setOpen(null); lastOpened.current = null; };
  const onTabKey = (e: ReactKeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next: Tab = e.key === "Home" ? "articles" : e.key === "End" ? "keys" : tab === "articles" ? "keys" : "articles";
    pick(next);
    ref.current?.querySelector<HTMLElement>(`#help-tab-${next}`)?.focus();
  };

  return (
    <dialog ref={ref} className="help-panel" aria-labelledby="help-title" data-testid="help-panel" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header className="help-head">
        <h2 id="help-title">{t("help.title")}</h2>
        <button className="icon-btn" onClick={onClose} aria-label={t("export.close")} data-testid="help-close"><Icon name="close" size={20} /></button>
      </header>
      <div className="help-search">
        <Icon name="search" size={20} />
        <input dir="auto" ref={search} type="search" value={query} placeholder={t("help.search")} aria-label={t("help.search")} aria-describedby="help-count" data-testid="help-search" onChange={(e) => { setQuery(e.target.value); setOpen(null); lastOpened.current = null; }} />
      </div>
      <div className="help-tabs" role="tablist" aria-label={t("help.title")}>
        {(["articles", "keys"] as const).map((id) => (
          <button key={id} id={`help-tab-${id}`} role="tab" aria-selected={tab === id} aria-controls="help-tabpanel" tabIndex={tab === id ? 0 : -1} data-testid={`help-tab-${id}`} onClick={() => pick(id)} onKeyDown={onTabKey}>
            <Icon name={id === "articles" ? "info" : "keyboard"} size={20} /><span>{t(`help.tab.${id}`)}</span>
          </button>
        ))}
      </div>
      <p id="help-count" className="sr-only" aria-live="polite">{tab === "articles" ? t("help.results", { count: found.length }) : t("help.keyResults", { count: sheet.reduce((n, g) => n + g.rows.length, 0) })}</p>
      <div className="help-body" id="help-tabpanel" role="tabpanel" aria-labelledby={`help-tab-${tab}`}>
        {tab === "articles" && !article && (found.length === 0 ? <p className="help-empty" data-testid="help-empty">{t("help.none", { query: query.trim() })}</p> : (
          <ul className="help-list">
            {found.map((a) => (
              <li key={a.id}>
                <button className="help-item" data-testid={`help-article-${a.id}`} onClick={() => { lastOpened.current = a.id; setOpen(a.id); }}>
                  <strong>{a.title}</strong><span>{fill(a.intro)}</span>
                </button>
              </li>
            ))}
          </ul>
        ))}
        {tab === "articles" && article && (
          <article className="help-article" data-testid="help-article" data-article={article.id}>
            <button className="help-back chip-btn" onClick={() => setOpen(null)} data-testid="help-back"><Icon name="chevronLeft" size={20} /><span>{t("help.back")}</span></button>
            <h3 ref={articleHead} tabIndex={-1}>{article.title}</h3>
            <p>{fill(article.intro)}</p>
            <ol>{article.steps.map((s, i) => <li key={i}>{fill(s)}</li>)}</ol>
            {article.tips && article.tips.length > 0 && (<><h4>{t("help.tips")}</h4><ul>{article.tips.map((s, i) => <li key={i}>{fill(s)}</li>)}</ul></>)}
          </article>
        )}
        {tab === "keys" && (
          <div className="help-keys" data-testid="help-cheatsheet">
            <div className="help-keys-top">
              <p>{t("help.keys.hint")}</p>
              <button className="chip-btn" data-testid="help-change-keys" onClick={onShortcuts}><Icon name="keyboard" size={20} /><span>{t("help.changeKeys")}</span></button>
            </div>
            {sheet.length === 0 && <p className="help-empty">{t("help.keys.none", { query: query.trim() })}</p>}
            {sheet.map((g) => (
              <section key={g.group} aria-labelledby={`help-g-${g.group}`}>
                <h3 id={`help-g-${g.group}`}>{OWN_GROUP_LABEL.has(g.group) ? t(`help.group.${g.group}`) : t(`shortcuts.group.${g.group}`)}</h3>
                <ul>
                  {g.rows.map((r) => (
                    <li key={r.id} className="help-key-row" data-testid={`help-key-${r.id}`}>
                      <span>{r.name}</span>
                      <span className="help-kbds">{r.keys.map((k) => <kbd key={k}>{k}</kbd>)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
      <p className="help-foot">{t("help.offline")}</p>
    </dialog>
  );
}
