import { useRef, useState, type ReactNode } from "react";
import { newId, type Shape, type ShapeKind } from "@app/engine-client";
import { useI18n } from "../i18n";
import { useProjectStore, useStore } from "../store/projectStore";
import { announce } from "../a11y/announcer";
import { requestDetails } from "../layout/toolStrip";
import { addTextOps, textTicks } from "../text/textModel";
import { graphicContent, newShape, SHAPE_KINDS, svgAspect, svgFileProblem, svgShape } from "./shapeModel";
import "./shapes.css";

const TICKS = 705_600_000;

/** A small picture of each kind for its button. */
function Glyph({ kind }: { kind: ShapeKind }): ReactNode {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const };
  return (
    <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
      {kind === "rect" && <rect x="3" y="3" width="22" height="14" {...common} />}
      {kind === "rounded_rect" && <rect x="3" y="3" width="22" height="14" rx="5" {...common} />}
      {kind === "ellipse" && <ellipse cx="14" cy="10" rx="11" ry="7" {...common} />}
      {kind === "line" && <line x1="3" y1="10" x2="25" y2="10" {...common} />}
      {kind === "arrow" && <path d="M3 10H24M18 4l6 6-6 6" {...common} />}
    </svg>
  );
}

/**
 * The Text tool's Shapes (M3 T3-02): add a rectangle, rounded rectangle, ellipse, line or arrow at the playhead, or import an SVG picture. A
 * graphic lands on a text track like a title, is selected and Details opens on its Shape fields. An SVG the engine refuses (scripts, links to
 * other files, text, anything it cannot draw safely) is not added and the panel says why.
 */
export function ShapesPanel(): ReactNode {
  const { t } = useI18n();
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const readOnly = useProjectStore((s) => s.readOnly);
  const file = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const add = async (shape: Shape, label: string): Promise<boolean> => {
    const st = store.getState();
    const p = st.project;
    const rate = p?.sequences[0]?.frame_rate;
    if (!p || !rate) return false;
    const at = Math.round((st.playhead * TICKS * rate.den) / rate.num);
    const { ops, clip } = addTextOps(p, at, textTicks(rate), graphicContent(shape), newId, (n) => t("text.track", { n: String(n) }));
    try {
      await store.apply(ops, undefined, label);
    } catch {
      return false;
    }
    store.setSelection(new Set([clip]));
    announce(t("shapes.added"));
    requestDetails({ tab: "text" });
    return true;
  };
  const importSvg = async (f: File) => {
    setError(null);
    let text = "";
    try {
      text = f.size > 2 * 1024 * 1024 ? "" : await f.text();
    } catch {
      text = "";
    }
    const problem = svgFileProblem(f.name, f.size, text);
    if (problem) { setError(t(`shapes.svg.${problem}`)); return; }
    if (!(await add(svgShape(text, svgAspect(text)), t("shapes.svg.undo")))) setError(t("shapes.svg.unsafe"));
  };
  const disabled = !project || readOnly;
  return (
    <section className="shapes-panel" aria-labelledby="shapes-label" data-testid="shapes-panel">
      <div className="shapes-label" id="shapes-label">{t("shapes.title")}</div>
      <div className="shapes-kinds">
        {SHAPE_KINDS.map((k) => (
          <button key={k} type="button" className="shape-add" disabled={disabled} data-testid={`shape-add-${k}`} aria-label={t("shapes.addKind", { kind: t(`shapes.kind.${k}`) })} onClick={() => void add(newShape(k), t("shapes.undo"))}>
            <Glyph kind={k} />
            <span>{t(`shapes.kind.${k}`)}</span>
          </button>
        ))}
        <button type="button" className="shape-add" disabled={disabled} data-testid="shape-import-svg" onClick={() => file.current?.click()}>
          <span className="shape-svg-badge" aria-hidden="true">{t("shapes.svg.badge")}</span>
          <span>{t("shapes.svg.import")}</span>
        </button>
        <input ref={file} type="file" accept=".svg,image/svg+xml" hidden data-testid="shape-svg-input"
          onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void importSvg(f); }} />
      </div>
      {error && <p className="shapes-error" role="alert" data-testid="shape-svg-error">{error}</p>}
    </section>
  );
}
