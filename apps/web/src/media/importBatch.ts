/** Sim8 D5: the media of a first import (files dropped onto an empty timeline). The app laid that edit out, nobody edited yet, so the timeline's
 *  "Sound runs past the video · Trim to the video" offer stays quiet about them (the export dialog still offers the fit). Marked before each file's
 *  edit is applied, so the timeline sees the mark with the clip; media ids are unique, so one set serves every project. */
const quiet = new Set<string>();

export function markFirstImport(media: string): void { quiet.add(media); }

export function firstImportMedia(): ReadonlySet<string> { return quiet; }
