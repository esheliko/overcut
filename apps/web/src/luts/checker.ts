/**
 * Asks the compositor (it lives in the preview Worker, in every shell) to read a LUT file: it parses `.cube` / `.3dl` in Rust and says what is wrong
 * by line. Set by the preview panel; null while there is no preview (nothing can be imported then).
 */
export interface LutCheck {
  ok: boolean;
  /** `dims` and `size` when ok; the parser's message (names the line) when not. */
  dims?: 1 | 3;
  size?: number;
  error?: string;
}

type Checker = (key: string, text: string) => Promise<LutCheck>;
let checker: Checker | null = null;

export function setLutChecker(c: Checker | null): void {
  checker = c;
}

let forgetter: ((key: string) => void) | null = null;
/** Set by the preview panel: tells the compositor a LUT was removed from the library, so a picture that was graded with it stops being. */
export function setLutForgetter(f: ((key: string) => void) | null): void {
  forgetter = f;
}
export function forgetLut(key: string): void {
  forgetter?.(key);
}

export function checkLut(key: string, text: string): Promise<LutCheck> {
  return checker ? checker(key, text) : Promise.resolve({ ok: false, error: "no preview" });
}
