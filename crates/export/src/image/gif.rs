//! Animated GIF (GIF89a). Each frame gets its own **local palette** (up to 256 colours, [`super::quantize`]): the encoder streams one frame at a
//! time with no look-ahead, memory stays flat, and a cut to a different scene gets colours of its own. Delays are centiseconds carried forward
//! ([`FrameRate::delay`]); browsers show delays under 2 cs as 10 cs, so frame rates above 50 fps are refused (the export dialog caps GIF at 30).

use super::quantize::quantize;
use super::{check_rgba, check_size, EncodeError, Encoder, FrameInput, FrameRate, Patch};

pub struct GifEncoder {
    width: u32,
    height: u32,
    rate: FrameRate,
    loops: u16,
    dither: bool,
    frame: u64,
    lzw: Lzw,
}

/// Highest frame rate a GIF can play at its real speed (a 2 cs delay).
pub const MAX_GIF_FPS: u32 = 50;

impl GifEncoder {
    pub fn new(
        width: u32,
        height: u32,
        rate: FrameRate,
        loops: u16,
        dither: bool,
    ) -> Result<Self, EncodeError> {
        check_size(width, height, u32::from(u16::MAX))?;
        if u64::from(rate.num) > u64::from(MAX_GIF_FPS) * u64::from(rate.den) {
            return Err(EncodeError::Invalid(format!(
                "GIF plays at most {MAX_GIF_FPS} frames per second"
            )));
        }
        Ok(Self {
            width,
            height,
            rate,
            loops,
            dither,
            frame: 0,
            lzw: Lzw::new(),
        })
    }
}

fn u16le(out: &mut Vec<u8>, v: u16) {
    out.extend_from_slice(&v.to_le_bytes());
}

impl Encoder for GifEncoder {
    fn input(&self) -> FrameInput {
        FrameInput::Rgba
    }

    fn push(&mut self, frame: &[u8], out: &mut Vec<u8>) -> Result<(), EncodeError> {
        check_rgba(frame, self.width, self.height)?;
        let (w, h) = (self.width as u16, self.height as u16);
        if self.frame == 0 {
            out.extend_from_slice(b"GIF89a");
            u16le(out, w);
            u16le(out, h);
            out.extend_from_slice(&[0x70, 0, 0]); // no global table (8 bits of colour resolution), background 0, square pixels
                                                  // NETSCAPE2.0 loop count (0 = forever).
            out.extend_from_slice(&[0x21, 0xFF, 0x0B]);
            out.extend_from_slice(b"NETSCAPE2.0");
            out.extend_from_slice(&[0x03, 0x01]);
            u16le(out, self.loops);
            out.push(0);
        }
        let q = quantize(
            frame,
            self.width as usize,
            self.height as usize,
            256,
            self.dither,
        );
        let delay = self.rate.delay(self.frame, 100).min(u64::from(u16::MAX)) as u16;
        // Graphic control: disposal 1 (leave in place), no transparency.
        out.extend_from_slice(&[0x21, 0xF9, 0x04, 0x04]);
        u16le(out, delay);
        out.extend_from_slice(&[0, 0]);
        // Image descriptor with a local colour table of 2^bits entries.
        let bits = (usize::BITS - (q.palette.len().max(2) - 1).leading_zeros()).max(1);
        out.push(0x2C);
        u16le(out, 0);
        u16le(out, 0);
        u16le(out, w);
        u16le(out, h);
        out.push(0x80 | (bits - 1) as u8);
        for i in 0..(1usize << bits) {
            out.extend_from_slice(&q.palette.get(i).copied().unwrap_or([0, 0, 0]));
        }
        let min_code = bits.max(2) as u8;
        out.push(min_code);
        self.lzw.encode(&q.indices, min_code, out);
        self.frame += 1;
        Ok(())
    }

    fn finish(&mut self, out: &mut Vec<u8>) -> Result<Vec<Patch>, EncodeError> {
        if self.frame == 0 {
            return Err(EncodeError::BadFrame(
                "a GIF needs at least one frame".into(),
            ));
        }
        out.push(0x3B);
        Ok(Vec::new())
    }
}

/// GIF's variable-width LZW (max 12-bit codes, a clear code when the table is full), packed LSB first into 255-byte sub-blocks.
struct Lzw {
    /// `(prefix << 8 | byte)` -> `generation << 12 | code`; the generation makes a table reset O(1).
    table: Vec<u32>,
    generation: u32,
}

impl Lzw {
    fn new() -> Self {
        Self {
            table: vec![0; 4096 * 256],
            generation: 0,
        }
    }

    /// A new, empty table. The generation lives in the top 20 bits of an entry: before it wraps, the table is really cleared.
    fn bump(&mut self) {
        if self.generation >= (1 << 20) - 1 {
            self.table.fill(0);
            self.generation = 0;
        }
        self.generation += 1;
    }

    fn encode(&mut self, data: &[u8], min_code: u8, out: &mut Vec<u8>) {
        let clear = 1u32 << min_code;
        let eoi = clear + 1;
        let mut w = BitWriter {
            out,
            block: Vec::with_capacity(255),
            acc: 0,
            n: 0,
        };
        let mut size = u32::from(min_code) + 1;
        let mut next = eoi + 1;
        self.bump();
        w.put(clear, size);
        let Some((&first, rest)) = data.split_first() else {
            w.put(eoi, size);
            w.end();
            return;
        };
        let mut prefix = u32::from(first);
        for &k in rest {
            let key = ((prefix as usize) << 8) | usize::from(k);
            let hit = self.table[key];
            if hit >> 12 == self.generation {
                prefix = hit & 0xFFF;
                continue;
            }
            w.put(prefix, size);
            if next == 4096 {
                w.put(clear, size);
                size = u32::from(min_code) + 1;
                next = eoi + 1;
                self.bump();
            } else {
                if next >= 1 << size {
                    size += 1;
                }
                self.table[key] = (self.generation << 12) | next;
                next += 1;
            }
            prefix = u32::from(k);
        }
        w.put(prefix, size);
        w.put(eoi, size);
        w.end();
    }
}

struct BitWriter<'a> {
    out: &'a mut Vec<u8>,
    block: Vec<u8>,
    acc: u32,
    n: u32,
}

impl BitWriter<'_> {
    fn put(&mut self, code: u32, size: u32) {
        self.acc |= code << self.n;
        self.n += size;
        while self.n >= 8 {
            self.byte(self.acc as u8);
            self.acc >>= 8;
            self.n -= 8;
        }
    }

    fn byte(&mut self, b: u8) {
        self.block.push(b);
        if self.block.len() == 255 {
            self.out.push(255);
            self.out.extend_from_slice(&self.block);
            self.block.clear();
        }
    }

    fn end(mut self) {
        if self.n > 0 {
            self.byte(self.acc as u8);
        }
        if !self.block.is_empty() {
            self.out.push(self.block.len() as u8);
            self.out.extend_from_slice(&self.block);
        }
        self.out.push(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(w: usize, h: usize, t: usize) -> Vec<u8> {
        let mut v = Vec::with_capacity(w * h * 4);
        for y in 0..h {
            for x in 0..w {
                v.extend_from_slice(&[
                    ((x * 7 + t * 13) % 256) as u8,
                    ((y * 5 + t * 3) % 256) as u8,
                    ((x ^ y) % 256) as u8,
                    255,
                ]);
            }
        }
        v
    }

    fn encode(w: u32, h: u32, frames: usize, rate: FrameRate, loops: u16) -> Vec<u8> {
        let mut e = GifEncoder::new(w, h, rate, loops, true).unwrap();
        let mut out = Vec::new();
        for t in 0..frames {
            e.push(&frame(w as usize, h as usize, t), &mut out).unwrap();
        }
        assert!(e.finish(&mut out).unwrap().is_empty());
        out
    }

    #[test]
    fn decodes_back_with_frames_delays_loop_and_palette() {
        let out = encode(97, 61, 30, FrameRate::new(15, 1).unwrap(), 0);
        let mut opts = gif::DecodeOptions::new();
        opts.set_color_output(gif::ColorOutput::Indexed);
        let mut d = opts.read_info(out.as_slice()).unwrap();
        assert_eq!((d.width(), d.height()), (97, 61));
        let mut delays = Vec::new();
        while let Some(f) = d.read_next_frame().unwrap() {
            let pal = f.palette.as_ref().expect("local palette");
            assert!(pal.len() / 3 <= 256);
            assert_eq!(f.buffer.len(), 97 * 61);
            assert!(f.buffer.iter().all(|&i| usize::from(i) < pal.len() / 3));
            delays.push(f.delay);
        }
        assert_eq!(delays.len(), 30);
        assert_eq!(delays.iter().map(|&d| u32::from(d)).sum::<u32>(), 200); // 2 s exactly
        assert_eq!(d.repeat(), gif::Repeat::Infinite);
        let finite = encode(8, 8, 2, FrameRate::new(10, 1).unwrap(), 3);
        assert_eq!(
            gif::DecodeOptions::new()
                .read_info(finite.as_slice())
                .unwrap()
                .repeat(),
            gif::Repeat::Finite(3)
        );
    }

    #[test]
    fn exact_colours_round_trip_through_lzw() {
        // Few colours: indices must decode to the very same RGB (tests the LZW, including table resets on a big noisy frame).
        let (w, h) = (300, 200);
        let mut px = Vec::with_capacity(w * h * 4);
        let mut s = 12345u32;
        for _ in 0..w * h {
            s = s.wrapping_mul(1_103_515_245).wrapping_add(12345);
            let c = ((s >> 16) % 200) as u8;
            px.extend_from_slice(&[c, c / 2, 255 - c, 255]);
        }
        let mut e =
            GifEncoder::new(w as u32, h as u32, FrameRate::new(10, 1).unwrap(), 0, true).unwrap();
        let mut out = Vec::new();
        e.push(&px, &mut out).unwrap();
        e.finish(&mut out).unwrap();
        let mut opts = gif::DecodeOptions::new();
        opts.set_color_output(gif::ColorOutput::RGBA);
        let mut d = opts.read_info(out.as_slice()).unwrap();
        let f = d.read_next_frame().unwrap().unwrap();
        assert_eq!(&f.buffer[..], &px[..]);
    }

    #[test]
    fn refuses_what_gif_cannot_play() {
        assert!(GifEncoder::new(10, 10, FrameRate::new(60, 1).unwrap(), 0, true).is_err());
        assert!(GifEncoder::new(70000, 10, FrameRate::new(10, 1).unwrap(), 0, true).is_err());
        let mut e = GifEncoder::new(4, 4, FrameRate::new(10, 1).unwrap(), 0, true).unwrap();
        assert!(e.push(&[0; 10], &mut Vec::new()).is_err());
        assert!(e.finish(&mut Vec::new()).is_err());
    }
}
