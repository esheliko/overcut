// Hebrew catalogue (M5 lane AN), loaded on demand by the Language setting (i18n/index.tsx). Same keys as en/<area>.json; an area not translated
// yet, or a missing key, shows English (createTranslator's fallback). Written for a Hebrew-speaking grandparent: short, plain, not literal.
import { HE_PARTS } from "./he-parts";

// A value dropped into a Hebrew sentence (a file name, "1.0 MB", "00:00:12", "9:16") is wrapped in first-strong isolates, so its own
// direction holds and it does not swap places with the words around it ("MB 1.0"). Names that are SAVED (a new project's name, the sample
// project, a captions track) keep plain placeholders, so no invisible marks end up in stored names or exported file names.
const PLAIN = /^(projects\.auto$|sample\.|captions\.track$|subtitles\.track$|nested\.clip\.default$)/;
// A placeholder glued to a Hebrew letter ("ב{what}") stays plain: it is a translated word, and an isolate would split the word wherever the
// field around it is not RTL (an empty search box with dir="auto").
export const isolateArgs = (m: string): string => m.replace(/(?<![\w=]\s*|[\u05D0-\u05EA])\{(\w+)\}(?![\u05D0-\u05EA])/g, "\u2068{$1}\u2069");

export const HE: Record<string, string> = Object.fromEntries(
  Object.entries(Object.assign({}, ...Object.values(HE_PARTS)) as Record<string, string>).map(([k, v]) => [k, PLAIN.test(k) ? v : isolateArgs(v)]),
);
