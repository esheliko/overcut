/**
 * Plain words for an edit the engine refused (W5-2). The engine's error is its Rust `Debug` text (`OutOfRange`,
 * `Batch { index: 0, cause: OutOfRange }`, `Overlap { with: "…" }`); the person sees a sentence instead, never that text.
 * `editErrorKey` unwraps every `Batch` to the step that failed and maps its variant to `timeline.err.<variant>`; anything unknown reads
 * as `timeline.err.other`. `tests/unit/timeline-edit-error.test.ts` checks every `OpError` variant of `crates/timeline/src/apply.rs`.
 */

/** Every engine edit error with its own sentence (`timeline.err.<name>` in `i18n/en/timeline.json`). */
export const EDIT_ERRORS = [
  "UnknownClip", "UnknownTrack", "UnknownMedia", "UnknownMediaId", "MediaInUse", "UnknownSequence", "BadFormat", "BadMediaRef", "BadTags",
  "BadTransform", "NoKeyframe", "BadAudio", "BadText", "BadEffect", "NoEffect", "BadMask", "BadRamp", "NoMask", "KeyframeOccupied", "IdInUse", "TrackLocked", "KindMismatch", "Overlap", "EmptyClip", "OutOfRange",
  "BeyondMedia", "SplitOutside", "InexactSpeed", "BadSpeed", "BadTrack", "TooManyTracks", "BadTrackIndex", "NotAdjacent", "NotInGap", "NoSound",
  "NotInSync", "UnknownMarker", "BadMarker", "TooManyMarkers", "BadRange", "BadBackground", "BadNesting", "SequenceInUse",
] as const;
const KNOWN = new Set<string>(EDIT_ERRORS);

/** The i18n key for an engine edit error (an `Error`, its message, or anything else). */
export const editErrorKey = (e: unknown): string => `timeline.err.${editErrorName(e)}`;

/** The engine variant that failed (`OutOfRange`...), or `other` when it is not one with its own sentence. */
export function editErrorName(e: unknown): string {
  const text = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  // `Batch { index: 0, cause: Batch { index: 2, cause: OutOfRange } }`: the innermost cause is the step that failed.
  const causes = [...text.matchAll(/cause:\s*([A-Za-z]+)/g)];
  const name = causes.length ? causes[causes.length - 1]![1]! : (/^\s*(?:[A-Za-z]+Error:\s*)?([A-Za-z]+)/.exec(text)?.[1] ?? "");
  return KNOWN.has(name) ? name : "other";
}
