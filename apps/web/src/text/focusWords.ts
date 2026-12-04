/**
 * M3 W1A-2 / W2A-4: after "Add text" or a subtitle import, typing starts at once. The action asks here; the Details Text tab takes the request when it
 * shows that clip (it may mount later, once the panel or the phone sheet opens) and puts focus in the words field. One request, taken once.
 */
export type WordsFocus = { clip: string; select: boolean };
export const WORDS_FOCUS_EVENT = "overcut:text-words-focus";
let pending: WordsFocus | null = null;

/** Ask the Text tab to focus the words of `clip`; `select`: select the words (a placeholder the person replaces by typing). */
export function requestWordsFocus(clip: string, select: boolean): void {
  pending = { clip, select };
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(WORDS_FOCUS_EVENT));
}

/** The request for `clip`, once (null when there is none for it). */
export function takeWordsFocus(clip: string): WordsFocus | null {
  if (pending?.clip !== clip) return null;
  const p = pending;
  pending = null;
  return p;
}
