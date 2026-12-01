//! PNG still and APNG (animated PNG). 8-bit RGB (exported frames are opaque, so no alpha channel), each row filtered with the best of
//! None/Sub/Up/Paeth (smallest sum of absolute values), zlib through `miniz_oxide`. APNG frame delays are the exact fraction `den/num` of the
//! frame rate when it fits in 16 bits, else milliseconds carried forward.

use super::crc::{crc32, update};
use super::{check_rgba, check_size, EncodeError, Encoder, FrameInput, FrameRate, Patch};

pub struct PngEncoder {
    width: u32,
    height: u32,
    /// `Some` for APNG: the rate and the frame count promised in `acTL`.
    anim: Option<(FrameRate, u32, u16)>,
    level: u8,
    frame: u32,
    seq: u32,
    raw: Vec<u8>,
}

const SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
/// PNG allows 2^31 - 1; we stop at 16384 per side (the export's limit is 8192).
const MAX_SIDE: u32 = 16384;

fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    out.extend_from_slice(&update(crc32(kind), data).to_be_bytes());
}

impl PngEncoder {
    /// One still image (a `.png`): exactly one `push`.
    pub fn still(width: u32, height: u32) -> Result<Self, EncodeError> {
        check_size(width, height, MAX_SIDE)?;
        Ok(Self {
            width,
            height,
            anim: None,
            level: 6,
            frame: 0,
            seq: 0,
            raw: Vec::new(),
        })
    }

    /// An APNG of exactly `frames` frames, looping `loops` times (0 = forever).
    pub fn animated(
        width: u32,
        height: u32,
        rate: FrameRate,
        frames: u32,
        loops: u16,
    ) -> Result<Self, EncodeError> {
        check_size(width, height, MAX_SIDE)?;
        if frames == 0 {
            return Err(EncodeError::Invalid(
                "an APNG needs at least one frame".into(),
            ));
        }
        // Lower compression than a still: an animation is many frames, and level 3 is about twice as fast as 6 for a few % more bytes.
        Ok(Self {
            width,
            height,
            anim: Some((rate, frames, loops)),
            level: 3,
            frame: 0,
            seq: 0,
            raw: Vec::new(),
        })
    }

    /// The frame's delay as `(num, den)` seconds.
    fn delay(rate: FrameRate, i: u32) -> (u16, u16) {
        let g = gcd(rate.num, rate.den);
        let (n, d) = (rate.den / g, rate.num / g);
        if n <= u32::from(u16::MAX) && d <= u32::from(u16::MAX) {
            (n as u16, d as u16)
        } else {
            (
                rate.delay(u64::from(i), 1000).min(u64::from(u16::MAX)) as u16,
                1000,
            )
        }
    }

    fn filtered(&mut self, rgba: &[u8]) -> Vec<u8> {
        let w = self.width as usize;
        let stride = w * 3;
        self.raw.clear();
        self.raw.reserve((stride + 1) * self.height as usize);
        let mut prev = vec![0u8; stride];
        let mut row = vec![0u8; stride];
        let mut cand = [
            vec![0u8; stride],
            vec![0u8; stride],
            vec![0u8; stride],
            vec![0u8; stride],
        ];
        for y in 0..self.height as usize {
            for x in 0..w {
                row[x * 3..x * 3 + 3].copy_from_slice(&rgba[(y * w + x) * 4..(y * w + x) * 4 + 3]);
            }
            for i in 0..stride {
                let a = if i >= 3 { row[i - 3] } else { 0 };
                let b = prev[i];
                let c = if i >= 3 { prev[i - 3] } else { 0 };
                cand[0][i] = row[i];
                cand[1][i] = row[i].wrapping_sub(a);
                cand[2][i] = row[i].wrapping_sub(b);
                cand[3][i] = row[i].wrapping_sub(paeth(a, b, c));
            }
            let score = |v: &[u8]| {
                v.iter()
                    .map(|&x| u64::from((x as i8).unsigned_abs()))
                    .sum::<u64>()
            };
            let best = (0..4).min_by_key(|&f| score(&cand[f])).unwrap_or(0);
            let filter = [0u8, 1, 2, 4][best];
            self.raw.push(filter);
            self.raw.extend_from_slice(&cand[best]);
            std::mem::swap(&mut prev, &mut row);
        }
        miniz_oxide::deflate::compress_to_vec_zlib(&self.raw, self.level)
    }
}

fn gcd(a: u32, b: u32) -> u32 {
    if b == 0 {
        a
    } else {
        gcd(b, a % b)
    }
}

fn paeth(a: u8, b: u8, c: u8) -> u8 {
    let p = i16::from(a) + i16::from(b) - i16::from(c);
    let (pa, pb, pc) = (
        (p - i16::from(a)).abs(),
        (p - i16::from(b)).abs(),
        (p - i16::from(c)).abs(),
    );
    if pa <= pb && pa <= pc {
        a
    } else if pb <= pc {
        b
    } else {
        c
    }
}

impl Encoder for PngEncoder {
    fn input(&self) -> FrameInput {
        FrameInput::Rgba
    }

    fn push(&mut self, frame: &[u8], out: &mut Vec<u8>) -> Result<(), EncodeError> {
        check_rgba(frame, self.width, self.height)?;
        let limit = self.anim.map_or(1, |(_, n, _)| n);
        if self.frame >= limit {
            return Err(EncodeError::BadFrame(format!(
                "more than the {limit} frame(s) declared"
            )));
        }
        if self.frame == 0 {
            out.extend_from_slice(&SIGNATURE);
            let mut ihdr = Vec::with_capacity(13);
            ihdr.extend_from_slice(&self.width.to_be_bytes());
            ihdr.extend_from_slice(&self.height.to_be_bytes());
            ihdr.extend_from_slice(&[8, 2, 0, 0, 0]); // 8-bit RGB, deflate, adaptive filters, no interlace
            chunk(out, b"IHDR", &ihdr);
            if let Some((_, frames, loops)) = self.anim {
                let mut actl = frames.to_be_bytes().to_vec();
                actl.extend_from_slice(&u32::from(loops).to_be_bytes());
                chunk(out, b"acTL", &actl);
            }
        }
        if let Some((rate, _, _)) = self.anim {
            let (n, d) = Self::delay(rate, self.frame);
            let mut fctl = Vec::with_capacity(26);
            fctl.extend_from_slice(&self.seq.to_be_bytes());
            fctl.extend_from_slice(&self.width.to_be_bytes());
            fctl.extend_from_slice(&self.height.to_be_bytes());
            fctl.extend_from_slice(&[0; 8]); // x, y offsets
            fctl.extend_from_slice(&n.to_be_bytes());
            fctl.extend_from_slice(&d.to_be_bytes());
            fctl.extend_from_slice(&[0, 0]); // dispose none, blend source
            chunk(out, b"fcTL", &fctl);
            self.seq += 1;
        }
        let data = self.filtered(frame);
        if self.frame == 0 {
            chunk(out, b"IDAT", &data);
        } else {
            let mut fdat = Vec::with_capacity(data.len() + 4);
            fdat.extend_from_slice(&self.seq.to_be_bytes());
            fdat.extend_from_slice(&data);
            chunk(out, b"fdAT", &fdat);
            self.seq += 1;
        }
        self.frame += 1;
        Ok(())
    }

    fn finish(&mut self, out: &mut Vec<u8>) -> Result<Vec<Patch>, EncodeError> {
        let want = self.anim.map_or(1, |(_, n, _)| n);
        if self.frame != want {
            return Err(EncodeError::BadFrame(format!(
                "{} frame(s) pushed, {want} declared",
                self.frame
            )));
        }
        chunk(out, b"IEND", &[]);
        Ok(Vec::new())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(w: usize, h: usize, t: usize) -> Vec<u8> {
        (0..w * h)
            .flat_map(|i| {
                [
                    ((i % w) * 3 + t) as u8,
                    ((i / w) * 2) as u8,
                    (t * 40) as u8,
                    255,
                ]
            })
            .collect()
    }

    #[test]
    fn still_round_trips_exactly() {
        let px = frame(33, 17, 1);
        let mut e = PngEncoder::still(33, 17).unwrap();
        let mut out = Vec::new();
        e.push(&px, &mut out).unwrap();
        e.finish(&mut out).unwrap();
        let mut r = png::Decoder::new(std::io::Cursor::new(out))
            .read_info()
            .unwrap();
        assert!(r.info().animation_control.is_none());
        let mut buf = vec![0; r.output_buffer_size().unwrap()];
        let info = r.next_frame(&mut buf).unwrap();
        assert_eq!(
            (info.width, info.height, info.color_type),
            (33, 17, png::ColorType::Rgb)
        );
        let rgb: Vec<u8> = px
            .chunks_exact(4)
            .flat_map(|p| [p[0], p[1], p[2]])
            .collect();
        assert_eq!(&buf[..info.buffer_size()], &rgb[..]);
    }

    #[test]
    fn apng_decodes_with_frames_delays_and_loop() {
        let rate = FrameRate::new(30000, 1001).unwrap();
        let mut e = PngEncoder::animated(20, 10, rate, 12, 0).unwrap();
        let mut out = Vec::new();
        for t in 0..12 {
            e.push(&frame(20, 10, t), &mut out).unwrap();
        }
        assert!(e.push(&frame(20, 10, 0), &mut Vec::new()).is_err());
        e.finish(&mut out).unwrap();
        let mut r = png::Decoder::new(std::io::Cursor::new(out))
            .read_info()
            .unwrap();
        let ac = r.info().animation_control.unwrap();
        assert_eq!((ac.num_frames, ac.num_plays), (12, 0));
        let mut buf = vec![0; r.output_buffer_size().unwrap()];
        let mut n = 0;
        while n < 12 {
            r.next_frame(&mut buf).unwrap();
            let fc = r.info().frame_control.unwrap();
            assert_eq!((fc.delay_num, fc.delay_den), (1001, 30000));
            let rgb: Vec<u8> = frame(20, 10, n)
                .chunks_exact(4)
                .flat_map(|p| [p[0], p[1], p[2]])
                .collect();
            assert_eq!(&buf[..600], &rgb[..], "frame {n}");
            n += 1;
        }
    }

    #[test]
    fn huge_rate_fraction_falls_back_to_milliseconds_and_counts_are_checked() {
        let rate = FrameRate::new(100_003, 4001).unwrap();
        assert_eq!(PngEncoder::delay(rate, 0).1, 1000);
        let mut e = PngEncoder::animated(2, 2, FrameRate::new(10, 1).unwrap(), 3, 0).unwrap();
        e.push(&[0; 16], &mut Vec::new()).unwrap();
        assert!(e.finish(&mut Vec::new()).is_err());
    }
}
