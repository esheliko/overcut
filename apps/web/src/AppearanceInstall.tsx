/** Menu pieces for the accent picker (UX-05) and the install affordance (PM-12). Kept out of App.tsx; both fail soft. */
import { useEffect, useId, useRef, useState } from "react";
import { announce } from "./a11y/announcer";
import { LANGUAGES, useI18n } from "./i18n";
import { Icon } from "./icons";
import { useInstall } from "./install";
import { loadScrubPrep, saveScrubPrep } from "./preview/strip/setting";
import { loadFullQuality, saveFullQuality } from "./preview/quality";
import { useProxyStatus } from "./media/proxy-state";
import { ACCENTS, ACCENT_SWATCH, applyAccent, loadAccent, saveAccent, type Accent } from "./theme/theme";

/** A group of colour swatches (menuitemradio: it lives inside the app menu, whose only allowed children are menu items and groups) (44 px targets). The choice is stored on this device only. */
export function AccentPicker() {
  const { t } = useI18n();
  const [accent, setAccent] = useState<Accent>(loadAccent);
  const pick = (a: Accent) => {
    setAccent(a);
    saveAccent(a);
    applyAccent(a);
    announce(t("accent.changed", { accent: t(`accent.${a}`) }));
  };
  return (
    <div className="menu-accent" role="group" aria-label={t("accent.label")} data-testid="accent-picker">
      <span className="menu-accent-title" aria-hidden="true">{t("accent.label")}</span>
      <div className="menu-accent-row">
        {ACCENTS.map((a) => (
          <button key={a} role="menuitemradio" aria-checked={accent === a} aria-label={t(`accent.${a}`)} title={t(`accent.${a}`)} className="swatch" data-testid={`accent-${a}`} data-checked={accent === a} onClick={() => pick(a)}>
            <span className="swatch-dot" style={{ background: ACCENT_SWATCH[a] }} aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  );
}

/** M5 lane AN: the Language setting. One row that switches to the other language, named in that language ("עברית" / "English"), so someone who
 *  cannot read the current one still finds theirs. English is the default; the phone's language is not followed (Eshel, 2026-12-14). */
export function LanguageItem({ onDone, className = "menu-row" }: { onDone(): void; className?: string }) {
  const { t, locale, setLocale } = useI18n();
  const other = LANGUAGES.find((l) => l.tag !== locale.split("-")[0]) ?? LANGUAGES[0]!;
  return (
    <button className={className} role="menuitem" lang={other.tag} data-testid="menu-language" aria-label={t("lang.switchTo", { lang: other.name })} onClick={() => { onDone(); setLocale(other.tag === "en" ? null : other.tag); }}>
      <Icon name="globe" size={16} className="menu-ic" /><span>{other.name}</span>
    </button>
  );
}

/** "Install app" (browser prompt) or "Add to Home Screen" (iOS how-to); renders nothing when neither applies. */
export function InstallItem({ desktopApp, onDone }: { desktopApp: boolean; onDone(): void }) {
  const { t } = useI18n();
  const { kind, prompt } = useInstall(desktopApp);
  const [how, setHow] = useState(false);
  if (kind === null) return null;
  return (
    <>
      <button className="menu-row" role="menuitem" data-testid="menu-install" onClick={() => {
        if (kind === "ios") { setHow(true); return; }
        onDone();
        void prompt().then((ok) => { if (ok) announce(t("install.done")); }).catch(() => undefined);
      }}>
        <Icon name="export" size={20} /><span>{t(kind === "ios" ? "install.ios.item" : "install.item")}</span>
      </button>
      {how && <IosHowTo onClose={() => { setHow(false); onDone(); }} />}
    </>
  );
}

function IosHowTo({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} className="install-dialog" aria-labelledby="install-title" data-testid="install-howto" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h2 id="install-title">{t("install.ios.title")}</h2>
      <ol>
        <li>{t("install.ios.step1")}</li>
        <li>{t("install.ios.step2")}</li>
        <li>{t("install.ios.step3")}</li>
      </ol>
      <p className="export-note">{t("install.ios.note")}</p>
      <button className="primary" onClick={onClose} data-testid="install-close">{t("install.ios.close")}</button>
    </dialog>
  );
}

/** "Smooth scrubbing": the background preparation of small stand-in pictures for slow-seeking clips (on by default; off stops the work and the stand-ins). */
export function ScrubPrepItem() {
  const { t } = useI18n();
  const [on, setOn] = useState(loadScrubPrep);
  const hintId = useId();
  return (
    <button className="menu-row menu-switch" role="menuitemcheckbox" aria-checked={on} aria-describedby={hintId} data-testid="menu-scrub-prep" onClick={() => { const v = !on; setOn(v); saveScrubPrep(v); announce(t(v ? "scrub.on" : "scrub.off")); }}>
      <Icon name="film" size={16} className="menu-ic" />
      <span className="menu-text">
        <span className="menu-line"><span>{t("scrub.menu.label")}</span><span className="menu-state">{t(on ? "scrub.menu.on" : "scrub.menu.off")}</span></span>
        <span className="menu-hint" id={hintId}>{t("scrub.menu.hint")}</span>
      </span>
    </button>
  );
}

/** "Full-quality stills" (PV-02): paused frames from the original file instead of the lighter copy. It was a "Full quality" chip in the player bar
 *  (it changed width and wrapped over five rounds, B-08 / UX-31); the full UX pass (2026-12-11) moved it here, next to the other preview setting.
 *  `whenUsed`: the short phone menu lists it only while a lighter copy is in use, so the menu still fits in 60% of a 640 px screen. */
export function FullQualityItem({ whenUsed = false }: { whenUsed?: boolean }) {
  const { t } = useI18n();
  const [on, setOn] = useState(loadFullQuality);
  const hintId = useId();
  const status = useProxyStatus();
  // The short phone menu shows it only while a lighter copy is in use (as the old chip did); elsewhere it has no effect.
  if (whenUsed && !status?.items.some((i) => i.source === "proxy")) return null;
  return (
    <button className="menu-row menu-switch" role="menuitemcheckbox" aria-checked={on} aria-describedby={hintId} data-testid="menu-quality-full" onClick={() => { const v = !on; setOn(v); saveFullQuality(v); }}>
      <Icon name="film" size={16} className="menu-ic" />
      <span className="menu-text">
        <span className="menu-line"><span>{t("media.quality.full.menu")}</span><span className="menu-state">{t(on ? "scrub.menu.on" : "scrub.menu.off")}</span></span>
        <span className="menu-hint" id={hintId}>{t("media.quality.full.tip")}</span>
      </span>
    </button>
  );
}
