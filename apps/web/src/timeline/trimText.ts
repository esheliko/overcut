/** The trim bubble (editing polish EP-4): "6.0 s · −2.0 s", the clip's new length and how much came off (−) or went on (+), the way a person thinks about a
 *  trim, instead of the edge's frame timecode. Tenths when the value sits on a tenth (within half a frame), else hundredths, so a frame-precise trim still reads exactly. */
export function trimBubbleText(lenSec: number, deltaSec: number, fps: number): string {
  const f = (x: number): string => {
    const a = Math.abs(x);
    return Math.abs(a * 10 - Math.round(a * 10)) / 10 < 0.5 / fps ? a.toFixed(1) : a.toFixed(2);
  };
  const d = Math.abs(deltaSec) < 0.5 / fps ? 0 : deltaSec;
  return `${f(lenSec)} s · ${d < 0 ? "−" : "+"}${f(d)} s`;
}
