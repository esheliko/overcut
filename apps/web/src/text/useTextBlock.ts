/** The drawn block of a title (words, wrap and box), measured with the engine's fonts once they load; null for a shape, a non-title or before the font is in. */
import { useEffect, useState } from "react";
import type { TextContent } from "@app/engine-client";
import { canvasMeasure, canvasVert, loadMeasureFont, textBlock } from "./textFit";

export function useTextBlock(c: TextContent | null | undefined, canvas: { width: number; height: number }): { width: number; height: number } | null {
  const [block, setBlock] = useState<{ width: number; height: number } | null>(null);
  const font = c?.font ?? "sans", W = canvas.width, H = canvas.height;
  useEffect(() => {
    let live = true;
    if (!c || c.shape || !c.text.trim() || !W || !H) { setBlock(null); return; }
    void loadMeasureFont(font, `${import.meta.env.BASE_URL}fonts/`).then((ok) => {
      const m = ok ? canvasMeasure(font) : null;
      if (live) setBlock(m ? textBlock(c, W, H, m, canvasVert(font) ?? 1.2) : null);
    });
    return () => { live = false; };
  }, [c, font, W, H]);
  return block;
}
