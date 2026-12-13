/**
 * The Audio tool (full UX pass, 2026-12-11): what a person opens Audio for comes first, like CapCut's Audio bar: Add music (sound files go
 * straight onto the timeline at a free audio track, M2 r16) and Voice-over (the recorder, which was its own rail entry), then the track levels
 * (the mixer, M3 AU-02), which were the whole panel before. A first-time user looking for "add music" no longer lands on faders.
 */
import { useRef } from "react";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { Mixer } from "../mixer/Mixer";
import { fromFileList, type Source } from "../media/sources";
import "./audio-tool.css";

export function AudioTool({ onImport, onVoiceOver }: { onImport(s: Source[]): void; onVoiceOver(): void }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="audio-tool" data-testid="audio-tool">
      <div className="audio-acts">
        <button type="button" className="audio-act" data-testid="audio-add-music" onClick={() => input.current?.click()}>
          <Icon name="audio" size={22} /><span>{t("audiotool.music")}</span>
        </button>
        <button type="button" className="audio-act" data-testid="audio-voiceover" onClick={onVoiceOver}>
          <Icon name="mic" size={22} /><span>{t("tool.record.label")}</span>
        </button>
        <input ref={input} type="file" multiple accept="audio/*" hidden data-testid="audio-input"
          onChange={(e) => { onImport(fromFileList(e.target.files)); e.target.value = ""; }} />
      </div>
      <h3 className="audio-sub">{t("audiotool.levels")}</h3>
      <Mixer />
    </div>
  );
}
