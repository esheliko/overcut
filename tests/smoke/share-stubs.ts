import type { Page } from "@playwright/test";

/** M3 T3-06: a share sheet and a clipboard that record what the page hands them (headless Chromium on Linux has neither a file share sheet nor a
 *  writable clipboard without a permission prompt). `gif`: the browser says it takes GIFs on the clipboard (as Safari does; Chrome does not). */
export async function stubShare(page: Page, opts: { gif?: boolean } = {}): Promise<void> {
  await page.addInitScript(({ gif }) => {
    type Rec = { name: string; type: string; size: number };
    const w = window as unknown as { __shared: Rec[]; __copied: { types: string[]; type: string; size: number }[]; ClipboardItem?: { supports?(t: string): boolean } };
    w.__shared = [];
    w.__copied = [];
    Object.defineProperty(navigator, "canShare", { configurable: true, value: (d?: { files?: File[] }) => Boolean(d?.files?.length) });
    Object.defineProperty(navigator, "share", { configurable: true, value: async (d: { files: File[] }) => { for (const f of d.files) w.__shared.push({ name: f.name, type: f.type, size: f.size }); } });
    if (navigator.clipboard) {
      Object.defineProperty(navigator.clipboard, "write", { configurable: true, value: async (items: { types: readonly string[]; getType(t: string): Promise<Blob> }[]) => {
        for (const it of items) { const b = await it.getType(it.types[0]!); w.__copied.push({ types: [...it.types], type: b.type, size: b.size }); }
      } });
    }
    if (w.ClipboardItem) {
      const base = w.ClipboardItem.supports?.bind(w.ClipboardItem);
      w.ClipboardItem.supports = (t: string) => (gif && t === "image/gif") || (base ? base(t) : t === "image/png");
    }
  }, { gif: Boolean(opts.gif) });
}

export const shared = (page: Page) => page.evaluate(() => (window as unknown as { __shared: { name: string; type: string; size: number }[] }).__shared);
export const copied = (page: Page) => page.evaluate(() => (window as unknown as { __copied: { types: string[]; type: string; size: number }[] }).__copied);
