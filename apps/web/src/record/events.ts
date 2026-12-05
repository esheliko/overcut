/** Voice-over (M3 T2-05): the shortcut and the palette (through the timeline's command runner) send this; the shell opens the panel and presses Record. */
export const RECORD_EVENT = "overcut:record";
export const requestRecord = (): void => { window.dispatchEvent(new Event(RECORD_EVENT)); };
