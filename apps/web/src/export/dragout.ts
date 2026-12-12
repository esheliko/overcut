/** M5 MB-10 / UX-12: drag a finished export or a bin item out of the window to the desktop or another app. Chromium takes `DownloadURL`
 *  ("mime:name:url") on a drag and writes the file where it is dropped; browsers without it ignore the entry, so nothing breaks (skipped quietly).
 *  A blob URL points at the file on disk: nothing is read into memory and nothing leaves the device. */
type Transfer = { setData(type: string, data: string): void };

const live = new Map<File, string>();

/** The blob URL for a file, made once and revoked a minute after the last drag (a drop on another app may read it late). */
function urlFor(file: File): string {
  let url = live.get(file);
  if (!url) {
    url = URL.createObjectURL(file);
    live.set(file, url);
    setTimeout(() => { URL.revokeObjectURL(url!); live.delete(file); }, 60_000);
  }
  return url;
}

/** Adds the file to an in-progress drag. Call from `dragstart`, synchronously. Never throws. */
export function dragOut(dt: Transfer | null, file: File | null | undefined): boolean {
  if (!dt || !file || file.size === 0) return false;
  try {
    const type = file.type.split(";")[0] || "application/octet-stream";
    // A colon in the name would break the format's field split: replaced, the OS-visible name stays readable.
    dt.setData("DownloadURL", `${type}:${file.name.replace(/:/g, "-")}:${urlFor(file)}`);
    return true;
  } catch {
    return false;
  }
}
