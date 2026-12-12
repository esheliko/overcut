import assert from "node:assert/strict";
import test from "node:test";
import { MIN_FIT, MIN_ROOM, PICTURE_SHARE, fitHeights, pictureMin, type SheetRoom } from "../../apps/web/src/layout/sheet";
import { CROP_RATIOS, cropDrag, cropToRatio } from "../../apps/web/src/preview/cropMode";

// M5 lane G (B0-2): a phone tool sheet follows its content, and the picture keeps 45 % of the height above the sheet (the brief's floor is 40 %).
const H = { peek: 228, half: 236, full: 300 };
const ROOM: SheetRoom = { vh: 640, top: 56, keep: 92, picture: 220 };

test("B0-2: a short tool shrinks to its content, never under MIN_FIT", () => {
  assert.deepEqual(fitHeights(H, 150, ROOM), { peek: 150, half: 150, full: 150 });
  assert.equal(fitHeights(H, 40, ROOM).half, MIN_FIT);
});

test("B0-2: a long tool grows past the old half, up to MIN_ROOM and the cap that keeps the picture's share", () => {
  const h = fitHeights(H, 900, ROOM);
  assert.ok(h.half > H.half && h.half <= MIN_ROOM, JSON.stringify(h));
  const above = ROOM.vh - h.full; // what is left over the sheet: the top bar, the picture, the ruler and a lane
  const picture = above - ROOM.top - ROOM.keep;
  assert.ok(picture >= PICTURE_SHARE * above - 0.5 || picture >= 160 - 0.5, `picture ${picture} of ${above}`);
  assert.ok(h.peek <= h.half && h.half <= h.full);
});

test("B0-2: the picture's floor is its share of the height above the sheet (p >= share (p + rest)); 40 % is 2/3 of the rest", () => {
  for (const [top, keep] of [[56, 92], [56, 140], [0, 0]] as const) {
    const p = pictureMin(top, keep);
    assert.ok(Math.abs(p - PICTURE_SHARE * (p + top + keep)) < 1e-9);
    assert.ok(Math.abs(pictureMin(top, keep, 0.4) - (2 / 3) * (top + keep)) < 1e-9);
  }
  assert.ok(PICTURE_SHARE >= 0.4, "never under the brief's 40 %");
});

test("B0-2: unmeasured content keeps the detents, only capping full", () => {
  assert.deepEqual(fitHeights(H, 0), H);
  assert.ok(fitHeights({ peek: 228, half: 236, full: 600 }, 0, ROOM).full < 600);
});

test("B0-26: a crop edge drag moves only its edges and keeps 5 % of the picture", () => {
  const z = { l: 0, t: 0, r: 0, b: 0 };
  assert.deepEqual(cropDrag(z, { l: true }, 0.2, 0.5), { l: 0.2, t: 0, r: 0, b: 0 });
  assert.deepEqual(cropDrag(z, { r: true, b: true }, -0.1, -0.3), { l: 0, t: 0, r: 0.1, b: 0.3 });
  assert.deepEqual(cropDrag(z, { l: true }, -0.4, 0), z, "never below 0");
  const far = cropDrag({ l: 0, t: 0, r: 0.5, b: 0 }, { l: true }, 0.9, 0);
  assert.ok(Math.abs(far.l - 0.45) < 1e-9, "left stops at 95 % minus the right crop");
});

test("B0-26: a shape crops the picture's long side evenly; Free clears the crop", () => {
  const wide = cropToRatio(16 / 9, 1);
  assert.ok(Math.abs(wide.crop_left - (1 - 9 / 16) / 2) < 1e-9 && wide.crop_left === wide.crop_right && wide.crop_top === 0);
  const tall = cropToRatio(9 / 16, 4 / 5);
  assert.ok(tall.crop_left === 0 && tall.crop_top > 0 && tall.crop_top === tall.crop_bottom);
  assert.deepEqual(cropToRatio(16 / 9, null), { crop_left: 0, crop_top: 0, crop_right: 0, crop_bottom: 0 });
  assert.equal(CROP_RATIOS[0], null);
});
