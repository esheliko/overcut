import { currentShell, type MediaRef, type Op, type Sequence } from "@app/engine-client";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { BACKGROUND_MODES, BACKGROUND_SWATCHES, FPS_CHOICES, IMAGE_FITS, QUALITIES, SHAPES, backgroundOf, backgroundPictures, backgroundReady, canvasDialogOps, choiceOf, fpsLabel, frameRateOf, hexOf, resolutionOf, rgbOf, type BackgroundChoice, type CanvasChoice } from "./canvas";
import { rememberFocus } from "./a11y/restoreFocus";
import { useI18n } from "./i18n";
import { Icon } from "./icons";
import { useReturnFocus } from "./a11y/returnFocus";
import { useBackClose } from "./layout/backStack";
import { NetworkLog } from "./privacy/NetworkLog";
import { openModels } from "./models/manager";
import { Chips } from "./export/Chips";
import { useTouchSlide } from "./inspector/touchSlide";
import "./effects/effects.css"; // the restyled .fx-slider (the blur amount shares it)

/** A modal `<dialog>` that closes on Esc and starts focused on its title. Shared by the canvas settings and the confirmations. */
export function Modal({ title, titleId, testId, onClose, children, role }: { title: string; titleId: string; testId: string; onClose(): void; children: ReactNode; role?: "alertdialog" }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  useReturnFocus();
  useBackClose(true, onClose); // Back / swipe-back closes the dialog before anything else
  useEffect(() => {
    const d = ref.current;
    const back = rememberFocus();
    if (d && !d.open) d.showModal();
    head.current?.focus({ preventScroll: true });
    return () => { d?.close(); back(); };
  }, []);
  return (
    <dialog ref={ref} className="pj-dialog" role={role} aria-labelledby={titleId} data-testid={testId} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header className="export-head">
        <h2 id={titleId} ref={head} tabIndex={-1}>{title}</h2>
        <button className="icon-btn" onClick={onClose} aria-label={t("export.close")} data-testid="dialog-close"><Icon name="close" size={20} /></button>
      </header>
      <div className="export-body">{children}</div>
    </dialog>
  );
}

/** "New project" / "Open project": replacing the project asks first when the open one has changes that were never saved to a file. */
/** `danger`: the confirm button throws something away (e.g. New project replaces the open one), so it gets the danger style, not the safe one. */
export function ConfirmDialog({ title, body, confirm, onConfirm, onClose, busy, danger = false }: { title: string; body: string; confirm: string; onConfirm(): void; onClose(): void; busy?: boolean; danger?: boolean }) {
  const { t } = useI18n();
  return (
    <Modal title={title} titleId="confirm-title" testId="confirm-dialog" onClose={onClose} role="alertdialog">
      <p className="export-note">{body}</p>
      <div className="export-actions">
        <button className="export-secondary" onClick={onClose} data-testid="confirm-cancel">{t("project.cancel")}</button>
        <button className={danger ? "export-go confirm-danger" : "export-go"} onClick={onConfirm} disabled={busy} data-testid="confirm-ok">{confirm}</button>
      </div>
    </Modal>
  );
}

/**
 * A file picked to bring back a missing one that is not that file (Android audit 2026-12-31: the person thought "Choose file" imported a new video).
 * Says which file was picked and which one the project looks for, and offers both ways on: pick again, or add the picked file as a new clip.
 */
export function WrongPickDialog({ wanted, picked, kind, onAgain, onAdd, onClose }: { wanted: string; picked: string; kind: string; onAgain(): void; onAdd(): void; onClose(): void }) {
  const { t } = useI18n();
  return (
    <Modal title={t("media.wrongPick.title", { kind })} titleId="wrong-pick-title" testId="wrong-pick" onClose={onClose} role="alertdialog">
      <p className="export-note">{t("media.wrongPick.body", { picked, wanted })}</p>
      <div className="export-actions">
        <button className="export-secondary" onClick={onAdd} data-testid="wrong-pick-add">{t("media.wrongPick.add")}</button>
        <button className="export-go" onClick={onAgain} data-testid="wrong-pick-again">{t("media.wrongPick.again", { kind })}</button>
      </div>
    </Modal>
  );
}

/**
 * The project canvas: shape, resolution, frame rate. "Match first clip" is the zero-question default (the first import sets the size and rate);
 * choosing a shape or rate here fixes it. Applying is one `set_canvas` edit, so Undo takes it back.
 */
export function CanvasDialog({ sequence, media = [], hasPicture, onApply, onClose }: { sequence: Sequence; media?: readonly MediaRef[]; hasPicture: boolean; onApply(ops: Op[]): void; onClose(): void }) {
  const { t } = useI18n();
  const [c, setC] = useState<CanvasChoice>(() => choiceOf(sequence));
  const edit = (patch: Partial<CanvasChoice>) => setC((cur) => ({ ...cur, ...patch }));
  const [bg, setBg] = useState<BackgroundChoice>(() => backgroundOf(sequence));
  const editBg = (patch: Partial<BackgroundChoice>) => setBg((cur) => ({ ...cur, ...patch }));
  // M5P-4: on touch the blur slider moves only on a sideways drag (a vertical swipe scrolls the dialog), like the effect sliders.
  const blurSlide = useTouchSlide({ begin: () => {}, set: (x) => editBg({ blur: Math.min(100, Math.max(0, Math.round(x))) }), end: () => {} });
  // T3-02: the project's pictures. Choosing "Image" with none chosen yet takes the first one, so Apply works in one tap.
  const pictures = useMemo(() => backgroundPictures(media), [media]);
  const pickMode = (mode: BackgroundChoice["mode"]) => editBg(mode === "image" && !bg.image && pictures[0] ? { mode, image: pictures[0].id } : { mode });
  const ops = canvasDialogOps(sequence, c, bg);
  const size = resolutionOf(c, sequence.resolution);
  const rate = frameRateOf(c, sequence.frame_rate);
  // With a picture in the project "match" would have to look at that picture again: offer it only where it is what the project already does.
  const matchOk = !hasPicture || c.shape === "match";
  const matchRateOk = !hasPicture || c.fps === "match";
  const sizeText = `${size.width} × ${size.height}`;
  const num = (v: string): number => (v === "" ? 0 : Number(v.replace(/\D/g, "")) || 0);
  return (
    <Modal title={t("canvas.title")} titleId="canvas-title" testId="canvas-dialog" onClose={onClose}>
      {/* UX r17 (M2.1-UX-18): the shape is ONE control, a row of tiles (the r15 ratio tiles), with Match first clip and Custom beside the ratios.
          Choosing stages it like every other field here; Apply makes it one undo step. */}
      <div className="export-fields">
        <Chips tiles label={t("canvas.shape")} testid="canvas-shape" rowTestid="canvas-ratios" value={c.shape} onChange={(v) => edit({ shape: v })}
          options={[
            { value: "match", label: t("canvas.match"), disabled: !matchOk, glyph: <Icon name="link" size={24} /> },
            ...SHAPES.map((sh) => ({ value: sh.id, label: t(`canvas.shape.${sh.id}`), glyph: <span className="ratio-glyph" aria-hidden="true" style={{ aspectRatio: `${sh.w} / ${sh.h}`, inlineSize: sh.w >= sh.h ? 28 : undefined, blockSize: sh.w < sh.h ? 28 : undefined }} /> })),
            { value: "custom", label: t("canvas.shape.custom"), glyph: <Icon name="crop" size={24} /> },
          ]} />
        {c.shape !== "custom" && c.shape !== "match" && (
          <Chips label={t("canvas.resolution")} testid="canvas-resolution" value={c.short} onChange={(v) => edit({ short: v })}
            options={QUALITIES.map((q) => ({ value: q, label: t(`canvas.res.${q}`) }))} />
        )}
        {c.shape === "custom" && (
          <>
            <label>{t("canvas.width")}
              <input inputMode="numeric" value={c.custom.width || ""} onChange={(e) => edit({ custom: { ...c.custom, width: num(e.target.value) } })} data-testid="canvas-width" />
            </label>
            <label>{t("canvas.height")}
              <input inputMode="numeric" value={c.custom.height || ""} onChange={(e) => edit({ custom: { ...c.custom, height: num(e.target.value) } })} data-testid="canvas-height" />
            </label>
          </>
        )}
        <Chips label={t("canvas.fps")} testid="canvas-fps" value={c.fps} onChange={(v) => edit({ fps: v })}
          options={[{ value: "match", label: t("canvas.match"), disabled: !matchRateOk }, ...FPS_CHOICES.map((f) => ({ value: String(f), label: t("canvas.fps.value", { fps: f }) })),
            ...(c.fps === "custom" ? [{ value: "custom", label: t("canvas.fps.value", { fps: fpsLabel(sequence.frame_rate) }) }] : [])]} />
      </div>
      <div className="export-fields bg-fields" role="group" aria-label={t("canvas.bg")}>
        <Chips label={t("canvas.bg")} testid="canvas-bg-mode" value={bg.mode} onChange={pickMode}
          options={BACKGROUND_MODES.map((m) => ({ value: m, label: t(`canvas.bg.${m}`) }))} />
        {bg.mode === "image" && pictures.length > 0 && (
          <>
            <Chips label={t("canvas.bg.picture")} testid="canvas-bg-image" value={bg.image ?? ""} onChange={(v) => editBg({ image: v || null })}
              options={[...(bg.image && !pictures.some((m) => m.id === bg.image) ? [{ value: bg.image, label: bg.image.slice(0, 8), disabled: true }] : []), ...pictures.map((m) => ({ value: m.id, label: m.name }))]} />
            <Chips label={t("canvas.bg.fit")} testid="canvas-bg-fit" value={bg.imageFit} onChange={(v) => editBg({ imageFit: v })}
              options={IMAGE_FITS.map((f) => ({ value: f, label: t(`canvas.bg.fit.${f}`) }))} />
          </>
        )}
        {(bg.mode === "blur" || (bg.mode === "image" && bg.imageFit === "blur" && pictures.length > 0)) && (
          <label className="bg-blur" {...blurSlide}>{t("canvas.bg.amount", { value: bg.blur })}
            <input type="range" min={0} max={100} step={1} value={bg.blur} className="bg-range fx-slider" style={{ "--p": `${bg.blur}%` } as CSSProperties} onChange={(e) => editBg({ blur: Number(e.target.value) })} data-testid="canvas-bg-blur" />
          </label>
        )}
      </div>
      {bg.mode === "colour" && (
        <div className="bg-colours" role="radiogroup" aria-label={t("canvas.bg.colour")} data-testid="canvas-bg-colours">
          {BACKGROUND_SWATCHES.map((hex) => (
            <button key={hex} type="button" className="swatch" role="radio" aria-checked={hexOf(bg.colour) === hex} data-checked={hexOf(bg.colour) === hex} aria-label={t("canvas.bg.pick", { colour: hex })} data-testid={`canvas-bg-colour-${hex.slice(1)}`} onClick={() => editBg({ colour: rgbOf(hex)! })}>
              <span className="swatch-dot" style={{ background: hex }} />
            </button>
          ))}
          <label className="bg-custom">{t("canvas.bg.custom")}
            <input type="color" value={hexOf(bg.colour)} onChange={(e) => { const rgb = rgbOf(e.target.value); if (rgb) editBg({ colour: rgb }); }} data-testid="canvas-bg-custom" />
          </label>
        </div>
      )}
      <p className="export-note" data-testid="canvas-bg-note">{t(bg.mode === "image" && pictures.length === 0 ? "canvas.bg.noImage" : "canvas.bg.note")}</p>
      <p className="export-estimate" data-testid="canvas-result" aria-live="polite">
        {c.shape === "match" ? t(hasPicture ? "canvas.result.matched" : "canvas.result.match", { size: sizeText, fps: fpsLabel(rate) }) : t("canvas.result", { size: sizeText, fps: fpsLabel(rate) })}
      </p>
      <div className="export-actions export-footer">
        <button className="export-secondary" onClick={onClose} data-testid="canvas-cancel">{t("canvas.cancel")}</button>
        <button className="export-go" disabled={ops.length === 0 || !backgroundReady(bg)} onClick={() => onApply(ops)} data-testid="canvas-apply">{t("canvas.apply")}</button>
      </div>
    </Modal>
  );
}

/** App menu > About OverCut (device run 1, owner: "an about button shows something different" from diagnostics): what the app is, its
 *  version and engine, and the doors to Help, Privacy and the device check. */
export function AboutDialog({ version, onHelp, onPrivacy, onClose }: { version: string; onHelp(): void; onPrivacy(): void; onClose(): void }) {
  const { t } = useI18n();
  const shell = currentShell().kind;
  return (
    <Modal title={t("menu.about")} titleId="about-title" testId="about-dialog" onClose={onClose}>
      <p className="export-note">{t("about.tagline")}</p>
      <p className="export-note" data-testid="about-version">{t("about.version", { version })} · {t(`about.runsOn.${shell}`)}</p>
      <div className="about-links">
        <button className="export-secondary" data-testid="about-help" onClick={() => { onClose(); onHelp(); }}>{t("menu.help")}</button>
        <button className="export-secondary" data-testid="about-privacy" onClick={() => { onClose(); onPrivacy(); }}>{t("menu.privacy")}</button>
        <a className="export-secondary" data-testid="about-check" href="/diagnostics">{t("about.check")}</a>
        <a className="export-secondary" data-testid="about-source" href="https://github.com/esheliko/overcut" target="_blank" rel="noreferrer">{t("about.source")}</a>
      </div>
    </Modal>
  );
}

/** App menu > Privacy: the visible network log (XT-06). */
export function PrivacyDialog({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  return (
    <Modal title={t("net.title")} titleId="privacy-title" testId="privacy-dialog" onClose={onClose}>
      <p className="export-note">{t("net.intro")}</p>
      <button className="export-secondary" data-testid="privacy-models" onClick={() => { onClose(); openModels(); }}>{t("menu.models")}</button>
      <NetworkLog />
    </Modal>
  );
}
