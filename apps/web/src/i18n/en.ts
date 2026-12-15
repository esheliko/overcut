// English catalogue, split per area. Add keys to the file of your area (en/<area>.json); shell.json is shared.
// A key that appears in two files fails the import, so a merge or a copy-paste cannot silently shadow one.
import audio from "./en/audio.json";
import captions from "./en/captions.json";
import colour from "./en/colour.json";
import commands from "./en/commands.json";
import diag from "./en/diag.json";
import effects from "./en/effects.json";
import exportJson from "./en/export.json";
import formats from "./en/formats.json";
import help from "./en/help.json";
import inspector from "./en/inspector.json";
import markers from "./en/markers.json";
import masks from "./en/masks.json";
import ramp from "./en/ramp.json";
import media from "./en/media.json";
import models from "./en/models.json";
import nested from "./en/nested.json";
import onboarding from "./en/onboarding.json";
import preview from "./en/preview.json";
import record from "./en/record.json";
import scopes from "./en/scopes.json";
import shell from "./en/shell.json";
import subtitles from "./en/subtitles.json";
import text from "./en/text.json";
import shapes from "./en/shapes.json";
import timeline from "./en/timeline.json";
import transitions from "./en/transitions.json";
import smartcut from "./en/smartcut.json";

export const EN_PARTS: Record<string, Record<string, string>> = { timeline, export: exportJson, media, commands, inspector, diag, effects, shell, formats, audio, text, shapes, subtitles, onboarding, captions, models, record, help, preview, markers, transitions, colour, masks, scopes, nested, ramp, smartcut };

export function mergeParts(parts: Record<string, Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  const owner: Record<string, string> = {};
  for (const [name, part] of Object.entries(parts)) {
    for (const [k, v] of Object.entries(part)) {
      if (k in out) throw new Error(`i18n: duplicate key "${k}" in en/${name}.json (already in en/${owner[k]}.json)`);
      out[k] = v;
      owner[k] = name;
    }
  }
  return out;
}

const en = mergeParts(EN_PARTS);
export default en;
