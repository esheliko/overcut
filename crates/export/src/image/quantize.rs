//! Palette quantiser for GIF: median cut over a 5-bit-per-channel histogram, then mapping with optional Floyd-Steinberg error diffusion
//! (serpentine). Deterministic, no floats in the mapping, at most 256 colours. A frame with few colours keeps them exactly.

/// A frame reduced to a palette: `indices[y * width + x]` points into `palette`.
pub struct Quantized {
    pub palette: Vec<[u8; 3]>,
    pub indices: Vec<u8>,
}

const BINS: usize = 1 << 15;

#[inline]
fn bin(r: u8, g: u8, b: u8) -> usize {
    (usize::from(r >> 3) << 10) | (usize::from(g >> 3) << 5) | usize::from(b >> 3)
}

struct Box3 {
    /// Histogram bins (indices) in this box.
    bins: Vec<u32>,
    pixels: u64,
}

/// Exact colours when the frame has at most `max` of them, else `None`.
fn exact_palette(rgba: &[u8], max: usize) -> Option<Vec<[u8; 3]>> {
    let mut seen: Vec<[u8; 3]> = Vec::new();
    let mut last = [0u8; 3];
    let mut has_last = false;
    for p in rgba.chunks_exact(4) {
        let c = [p[0], p[1], p[2]];
        if has_last && c == last {
            continue;
        }
        if !seen.contains(&c) {
            if seen.len() == max {
                return None;
            }
            seen.push(c);
        }
        last = c;
        has_last = true;
    }
    seen.sort_unstable();
    Some(seen)
}

/// Median cut: split the box with the most pixels x widest channel range at the pixel median until there are `max` boxes.
fn median_cut(rgba: &[u8], max: usize) -> Vec<[u8; 3]> {
    let mut hist = vec![0u32; BINS];
    let mut sums = vec![[0u64; 3]; BINS];
    for p in rgba.chunks_exact(4) {
        let k = bin(p[0], p[1], p[2]);
        hist[k] += 1;
        sums[k][0] += u64::from(p[0]);
        sums[k][1] += u64::from(p[1]);
        sums[k][2] += u64::from(p[2]);
    }
    let used: Vec<u32> = (0..BINS as u32).filter(|&k| hist[k as usize] > 0).collect();
    let pixels = used.iter().map(|&k| u64::from(hist[k as usize])).sum();
    let mut boxes = vec![Box3 { bins: used, pixels }];
    let chan = |k: u32, c: usize| (k >> (10 - 5 * c as u32)) & 31;
    while boxes.len() < max {
        // The box to split: largest pixels * range among the splittable ones.
        let mut best: Option<(usize, usize, u64)> = None;
        for (i, b) in boxes.iter().enumerate() {
            if b.bins.len() < 2 {
                continue;
            }
            for c in 0..3 {
                let (lo, hi) = b.bins.iter().fold((31, 0), |(lo, hi), &k| {
                    (lo.min(chan(k, c)), hi.max(chan(k, c)))
                });
                let score = b.pixels * u64::from(hi - lo + 1);
                if hi > lo && best.is_none_or(|(_, _, s)| score > s) {
                    best = Some((i, c, score));
                }
            }
        }
        let Some((i, c, _)) = best else { break };
        let mut b = boxes.swap_remove(i);
        b.bins.sort_unstable_by_key(|&k| (chan(k, c), k));
        let half = b.pixels / 2;
        let mut acc = 0u64;
        let mut cut = 1;
        for (j, &k) in b.bins.iter().enumerate() {
            acc += u64::from(hist[k as usize]);
            if acc >= half {
                cut = (j + 1).clamp(1, b.bins.len() - 1);
                break;
            }
        }
        let right = b.bins.split_off(cut);
        let count = |v: &[u32]| v.iter().map(|&k| u64::from(hist[k as usize])).sum::<u64>();
        let (pl, pr) = (count(&b.bins), count(&right));
        boxes.push(Box3 {
            bins: b.bins,
            pixels: pl,
        });
        boxes.push(Box3 {
            bins: right,
            pixels: pr,
        });
    }
    let mut pal: Vec<[u8; 3]> = boxes
        .iter()
        .filter(|b| b.pixels > 0)
        .map(|b| {
            let mut s = [0u64; 3];
            for &k in &b.bins {
                for (c, v) in s.iter_mut().enumerate() {
                    *v += sums[k as usize][c];
                }
            }
            [
                (s[0] / b.pixels) as u8,
                (s[1] / b.pixels) as u8,
                (s[2] / b.pixels) as u8,
            ]
        })
        .collect();
    pal.sort_unstable();
    pal.dedup();
    pal
}

fn nearest(pal: &[[u8; 3]], r: i32, g: i32, b: i32) -> u8 {
    let mut best = 0usize;
    let mut bd = i32::MAX;
    for (i, p) in pal.iter().enumerate() {
        let (dr, dg, db) = (
            r - i32::from(p[0]),
            g - i32::from(p[1]),
            b - i32::from(p[2]),
        );
        // Weighted for the eye (green counts most), integer only.
        let d = 3 * dr * dr + 4 * dg * dg + 2 * db * db;
        if d < bd {
            bd = d;
            best = i;
        }
    }
    best as u8
}

/// Reduces one RGBA frame to at most `max_colors` (2..=256) colours.
pub fn quantize(
    rgba: &[u8],
    width: usize,
    height: usize,
    max_colors: usize,
    dither: bool,
) -> Quantized {
    let max = max_colors.clamp(2, 256);
    if let Some(palette) = exact_palette(rgba, max) {
        let mut indices = Vec::with_capacity(width * height);
        for p in rgba.chunks_exact(4) {
            let c = [p[0], p[1], p[2]];
            indices.push(palette.binary_search(&c).unwrap_or(0) as u8);
        }
        return Quantized { palette, indices };
    }
    let palette = median_cut(rgba, max);
    // Nearest-colour cache on the 5-bit grid (exact enough for 256 colours; the dither carries the rest).
    let mut cache = vec![u16::MAX; BINS];
    let mut lookup = |r: i32, g: i32, b: i32| -> u8 {
        let k = bin(r as u8, g as u8, b as u8);
        if cache[k] == u16::MAX {
            cache[k] = u16::from(nearest(&palette, (r & !7) + 4, (g & !7) + 4, (b & !7) + 4));
        }
        cache[k] as u8
    };
    let mut indices = vec![0u8; width * height];
    if !dither {
        for (i, p) in rgba.chunks_exact(4).enumerate() {
            indices[i] = lookup(i32::from(p[0]), i32::from(p[1]), i32::from(p[2]));
        }
        return Quantized { palette, indices };
    }
    // Floyd-Steinberg in 1/16 units, serpentine rows, errors clamped so flat areas do not crawl.
    let w = width;
    let mut cur = vec![[0i32; 3]; w + 2];
    let mut next = vec![[0i32; 3]; w + 2];
    for y in 0..height {
        let ltr = y % 2 == 0;
        for step in 0..w {
            let x = if ltr { step } else { w - 1 - step };
            let o = (y * w + x) * 4;
            let mut c = [0i32; 3];
            for (ch, v) in c.iter_mut().enumerate() {
                *v = (i32::from(rgba[o + ch]) + cur[x + 1][ch].clamp(-512, 512) / 16).clamp(0, 255);
            }
            let idx = lookup(c[0], c[1], c[2]);
            indices[y * w + x] = idx;
            let p = palette[idx as usize];
            let (fwd, back) = if ltr { (x + 2, x) } else { (x, x + 2) };
            for ch in 0..3 {
                let e = c[ch] - i32::from(p[ch]);
                cur[fwd][ch] += e * 7;
                next[back][ch] += e * 3;
                next[x + 1][ch] += e * 5;
                next[fwd][ch] += e;
            }
        }
        std::mem::swap(&mut cur, &mut next);
        next.iter_mut().for_each(|e| *e = [0; 3]);
    }
    Quantized { palette, indices }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gradient(w: usize, h: usize) -> Vec<u8> {
        let mut v = Vec::with_capacity(w * h * 4);
        for y in 0..h {
            for x in 0..w {
                v.extend_from_slice(&[
                    (x * 255 / w) as u8,
                    (y * 255 / h) as u8,
                    ((x + y) * 127 / (w + h)) as u8,
                    255,
                ]);
            }
        }
        v
    }

    #[test]
    fn few_colours_are_kept_exactly() {
        let px: Vec<u8> = [
            [255, 0, 0, 255],
            [0, 0, 255, 255],
            [255, 0, 0, 255],
            [9, 9, 9, 255],
        ]
        .concat();
        let q = quantize(&px, 2, 2, 256, true);
        assert_eq!(q.palette.len(), 3);
        for (i, p) in px.chunks_exact(4).enumerate() {
            assert_eq!(q.palette[q.indices[i] as usize], [p[0], p[1], p[2]]);
        }
    }

    #[test]
    fn many_colours_fit_256_and_stay_close() {
        let (w, h) = (128, 96);
        let px = gradient(w, h);
        for dither in [false, true] {
            let q = quantize(&px, w, h, 256, dither);
            assert!(
                q.palette.len() <= 256 && q.palette.len() > 64,
                "{}",
                q.palette.len()
            );
            assert_eq!(q.indices.len(), w * h);
            // Mean error per channel stays small (a smooth gradient needs no more than a few levels).
            let err: u64 = px
                .chunks_exact(4)
                .zip(&q.indices)
                .map(|(p, &i)| {
                    (0..3)
                        .map(|c| u64::from(p[c].abs_diff(q.palette[i as usize][c])))
                        .sum::<u64>()
                })
                .sum();
            assert!(
                err / (w * h * 3) as u64 <= 6,
                "dither {dither}: {}",
                err / (w * h * 3) as u64
            );
        }
    }

    #[test]
    fn deterministic() {
        let px = gradient(64, 64);
        let a = quantize(&px, 64, 64, 64, true);
        let b = quantize(&px, 64, 64, 64, true);
        assert_eq!(a.palette, b.palette);
        assert_eq!(a.indices, b.indices);
        assert!(a.palette.len() <= 64);
    }
}
