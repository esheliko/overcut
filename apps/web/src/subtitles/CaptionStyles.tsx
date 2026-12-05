import type { ReactNode } from "react";
import type { TextContent } from "@app/engine-client";
import { useI18n } from "../i18n";
import { ColourField } from "../text/ColourField";
import { hexOf } from "../text/textModel";
import { CAPTION_STYLES, captionStyleOf, type CaptionStyle } from "./captionStyles";

/**
 * The caption style picker of a subtitle cue's Text tab (M3 T1-06): Clean, Bold box, Outline, Karaoke, each one tap for the whole track
 * (one undo step). With Karaoke on, the colour of the word being spoken.
 */
export function CaptionStyles({ style, readOnly, onStyle, onHighlight, onEnd }: {
  style: TextContent;
  readOnly: boolean;
  onStyle: (s: CaptionStyle) => void;
  onHighlight: (hex: string) => void;
  onEnd: () => void;
}): ReactNode {
  const { t } = useI18n();
  const current = captionStyleOf(style);
  const sample = t("text.preset.sample");
  return (
    <div className="caption-styles" data-testid="caption-styles">
      <span className="caption-styles-label" id="caption-styles-label">{t("subtitles.styles")}</span>
      <div className="caption-style-row" role="group" aria-labelledby="caption-styles-label">
        {CAPTION_STYLES.map((id) => (
          <button key={id} type="button" className={`caption-style caption-style-${id}`} aria-pressed={current === id} disabled={readOnly} data-testid={`caption-style-${id}`} onClick={() => onStyle(id)}>
            <span className="caption-style-sample" aria-hidden="true">{id === "karaoke" ? <><b>{sample}</b>{" "}{sample}</> : sample}</span>
            <span>{t(`subtitles.style.${id}`)}</span>
          </button>
        ))}
      </div>
      {style.highlight && <ColourField label={t("subtitles.highlight")} value={hexOf(style.highlight)} disabled={readOnly} testid="caption-highlight" onEnd={onEnd} onPick={onHighlight} />}
      {style.highlight && <p className="text-hint">{t("subtitles.karaoke.hint")}</p>}
    </div>
  );
}
