/** M5 lane AG: the colour of a blank clip (Details, above Fit / Fill): nine swatches, black first. A pick asks the app for that colour's blank
 *  picture (`BLANK_COLOUR_EVENT`, handled in App with the media bin), one undo step. 44 px targets, keyboard and touch. */
import type { ReactNode } from "react";
import { useI18n } from "../i18n";
import { BLANK_COLOURS, BLANK_COLOUR_EVENT, type BlankColour, type BlankColourRequest } from "./blank";

export function BlankSwatches({ clip, current, disabled }: { clip: string; current: BlankColour; disabled?: boolean }): ReactNode {
  const { t } = useI18n();
  const pick = (colour: BlankColour) => {
    if (colour === current) return;
    window.dispatchEvent(new CustomEvent<BlankColourRequest>(BLANK_COLOUR_EVENT, { detail: { clip, colour } }));
  };
  return (
    <div className="insp-row blank-colours" role="radiogroup" aria-label={t("blank.colour.label")} data-testid="blank-colours">
      <span className="blank-colours-title">{t("blank.colour.label")}</span>
      <div className="bg-colours">
        {BLANK_COLOURS.map((c) => (
          <button key={c.id} type="button" className="swatch" role="radio" aria-checked={c.id === current} aria-label={t(`blank.colour.${c.id}`)} title={t(`blank.colour.${c.id}`)}
            disabled={disabled} data-testid={`blank-colour-${c.id}`} onClick={() => pick(c.id)}>
            <span className="swatch-dot" style={{ background: c.hex }} />
          </button>
        ))}
      </div>
    </div>
  );
}
