/**
 * B0-7 (M5 MB-12): is this connection one a 150 MB download should wait on? `navigator.connection` (Chromium, Android) says `cellular` or
 * `saveData`. Safari has no such API, so it never asks. Only a hint: nothing is blocked and the person decides.
 */
interface ConnectionLike { type?: string; saveData?: boolean; effectiveType?: string }

export function isMetered(nav: { connection?: ConnectionLike } = navigator as unknown as { connection?: ConnectionLike }): boolean {
  const c = nav.connection;
  return !!c && (c.type === "cellular" || c.saveData === true);
}

let asked = false;
/** The "Wi-Fi recommended" question is asked once per visit: after a yes, later downloads go straight through. */
export const meteredAsked = (): boolean => asked;
export const markMeteredAsked = (): void => { asked = true; };
