// The Hebrew catalogue split per area, like en/<area>.json (tests/unit/i18n-he.test.ts checks keys and placeholders against English).
// diag: the Device check is translated up to the speed-test results; the developer checks (heavy media, captions, effects) stay English.
import diag from "./he/diag.json";
import audio from "./he/audio.json";
import captions from "./he/captions.json";
import colour from "./he/colour.json";
import commands from "./he/commands.json";
import effects from "./he/effects.json";
import exportJson from "./he/export.json";
import help from "./he/help.json";
import inspector from "./he/inspector.json";
import markers from "./he/markers.json";
import media from "./he/media.json";
import onboarding from "./he/onboarding.json";
import preview from "./he/preview.json";
import shell from "./he/shell.json";
import text from "./he/text.json";
import timeline from "./he/timeline.json";
import transitions from "./he/transitions.json";
import masks from "./he/masks.json";
import models from "./he/models.json";
import nested from "./he/nested.json";
import ramp from "./he/ramp.json";
import record from "./he/record.json";
import scopes from "./he/scopes.json";
import shapes from "./he/shapes.json";
import subtitles from "./he/subtitles.json";
import formats from "./he/formats.json";
import smartcut from "./he/smartcut.json";

export const HE_PARTS: Record<string, Record<string, string>> = { shell, timeline, media, text, onboarding, export: exportJson, inspector, commands, markers, audio, effects, transitions, captions, preview, help, colour, masks, models, nested, ramp, record, scopes, shapes, subtitles, formats, diag, smartcut };
