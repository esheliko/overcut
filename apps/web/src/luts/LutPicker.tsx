import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ClipId, EffectInstance, EffectManifest } from "@app/engine-client";
import { useI18n } from "../i18n";
import { announce } from "../a11y/announcer";
import { checkLut, forgetLut } from "./checker";
import { MAX_LUT_BYTES, deleteLut, listLuts, lutKeyOf, putLut, type LutListing } from "./library";
import "./luts.css";

type Send = (op: { op: "set_effect_lut"; clip: ClipId; effect: string; lut: { key: string; name: string } | null }, undo: string) => void;

/**
 * The LUT row of an effect with a `lut` parameter (T1-08): choose one of the LUTs on this device, import a `.cube` / `.3dl` file, or none. The project keeps
 * the file's hash and name (`EffectInstance.lut`); the file itself stays in this device's library. A LUT the library lacks is shown as missing.
 */
export function LutPicker({ clipId, effect, manifest, readOnly, send, label }: { clipId: ClipId; effect: EffectInstance; manifest: EffectManifest; readOnly: boolean; send: Send; label: string }): ReactNode {
  const { t } = useI18n();
  const [library, setLibrary] = useState<LutListing[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const param = manifest.params.find((p) => p.type === "lut");
  useEffect(() => {
    let live = true;
    void listLuts().then((l) => live && setLibrary(l));
    return () => { live = false; };
  }, []);
  const current = effect.lut ?? null;
  const known = !current || (library ?? []).some((l) => l.key === current.key);
  const choose = (key: string) => {
    setProblem(null);
    if (key === "") return send({ op: "set_effect_lut", clip: clipId, effect: effect.id, lut: null }, label);
    const l = (library ?? []).find((x) => x.key === key);
    if (l) send({ op: "set_effect_lut", clip: clipId, effect: effect.id, lut: { key: l.key, name: l.name } }, label);
  };
  // CI-02: a LUT can leave this device's library. It asks first (it is the only copy this device has); projects that use it keep the name and say it is missing
  // (the note below), and importing the same file again brings it back (the key is the hash of its bytes).
  const remove = async () => {
    if (!current) return;
    const name = current.name;
    setConfirming(false);
    try {
      await deleteLut(current.key);
      forgetLut(current.key);
      setLibrary(await listLuts());
      announce(t("effects.lut.removed", { name }), "polite");
    } catch {
      setProblem(t("effects.lut.removeFailed", { name }));
    }
  };
  const importFile = async (f: File) => {
    setProblem(null);
    if (f.size > MAX_LUT_BYTES) return setProblem(t("effects.lut.tooBig"));
    setBusy(true);
    try {
      const text = await f.text();
      const key = await lutKeyOf(text);
      const res = await checkLut(key, text);
      if (!res.ok) return setProblem(t("effects.lut.bad", { name: f.name, why: res.error ?? "" }));
      if ((param?.dims ?? 3) !== res.dims) return setProblem(t("effects.lut.wrongKind", { name: f.name }));
      await putLut({ key, name: f.name, text, dims: res.dims ?? 3, size: res.size ?? 0, added: Date.now() });
      setLibrary(await listLuts());
      send({ op: "set_effect_lut", clip: clipId, effect: effect.id, lut: { key, name: f.name } }, label);
      announce(t("effects.lut.imported", { name: f.name }), "polite");
    } catch {
      setProblem(t("effects.lut.failed", { name: f.name }));
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  };
  return (
    <div className="lut-pick" data-testid={`fx-lut-${effect.id}`}>
      <label className="fx-field lut-field">
        <span className="fx-label">{param?.name ?? t("effects.lut")}</span>
        <select data-testid={`fx-lut-select-${effect.id}`} disabled={readOnly} value={current?.key ?? ""} onChange={(ev) => choose(ev.currentTarget.value)}>
          <option value="">{t("effects.lut.none")}</option>
          {!known && current && <option value={current.key}>{t("effects.lut.missingOption", { name: current.name })}</option>}
          {(library ?? []).filter((l) => l.dims === (param?.dims ?? 3)).map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}
        </select>
      </label>
      <div className="fx-row">
        <button type="button" className="fx-main" data-testid={`fx-lut-import-${effect.id}`} disabled={readOnly || busy} onClick={() => file.current?.click()}>{t(busy ? "effects.lut.reading" : "effects.lut.import")}</button>
        <input ref={file} type="file" accept=".cube,.3dl,text/plain" hidden data-testid={`fx-lut-file-${effect.id}`} onChange={(ev) => { const f = ev.currentTarget.files?.[0]; if (f) void importFile(f); }} />
      </div>
      {current && known && !readOnly && (confirming ? (
        <div className="fx-row lut-confirm" role="group" aria-label={t("effects.lut.removeAsk", { name: current.name })} data-testid={`fx-lut-confirm-${effect.id}`}>
          <p className="fx-note">{t("effects.lut.removeAsk", { name: current.name })}</p>
          <button type="button" className="fx-main" data-testid={`fx-lut-remove-yes-${effect.id}`} onClick={() => void remove()}>{t("effects.lut.removeYes")}</button>
          <button type="button" data-testid={`fx-lut-remove-no-${effect.id}`} onClick={() => setConfirming(false)}>{t("effects.lut.removeNo")}</button>
        </div>
      ) : (
        <div className="fx-row"><button type="button" data-testid={`fx-lut-remove-${effect.id}`} onClick={() => setConfirming(true)}>{t("effects.lut.remove")}</button></div>
      ))}
      {!known && current && <p className="fx-note" data-testid={`fx-lut-missing-${effect.id}`} role="status">{t("effects.lut.missing", { name: current.name })}</p>}
      {problem && <p className="fx-note lut-problem" role="alert" data-testid={`fx-lut-problem-${effect.id}`}>{problem}</p>}
    </div>
  );
}
