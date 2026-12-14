//! Ogg demuxer for Opus audio (`.opus` / `.ogg`: a WhatsApp or Telegram voice note, an Android recorder file). Walks the page headers of the
//! first logical stream (RFC 3533), reassembles packets from the lacing values and gives each Opus packet its length from its TOC byte
//! (RFC 6716 3.1), so timestamps are exact sample counts at 48 kHz without trusting granule positions. Only headers and each packet's first
//! two bytes are read. The decoder is the platform's (WebCodecs `opus`); the `OpusHead` packet is its `description`, as in WebM.
//!
//! A packet split across two pages (music-rate Opus: a page fills up mid-packet) is one byte range from its first byte to its last with
//! `Packet::skip` naming the page header in between, which the reader drops. Limits (`docs/features/media-io.md`): Vorbis and FLAC in Ogg are
//! `Unsupported`; a packet spread over three or more pages (never seen from Opus encoders) is left out, its time silent. Pure `std`,
//! bounds-checked, bounded by the file size.

use super::reader::{invalid, Reader};
use super::{to_time, ContainerFormat, Packet, Probe, Track, TrackKind, MAX_PACKETS_PER_TRACK};
use crate::{MediaError, Source};
use app_model::Time;

const OPUS_RATE: u32 = 48_000;

pub(crate) fn is_ogg(head: &[u8]) -> bool {
    head.len() >= 4 && &head[..4] == b"OggS"
}

/// Samples (at 48 kHz) an Opus packet holds, from its TOC byte and, for code 3, its frame-count byte. `None` for an empty packet.
pub(crate) fn opus_samples(toc: u8, second: Option<u8>) -> Option<u64> {
    let config = toc >> 3;
    // Frame length in 1/400 s units of 48 kHz (120 samples): SILK 10/20/40/60 ms, hybrid 10/20 ms, CELT 2.5/5/10/20 ms.
    let frame: u64 = match config {
        0..=11 => [480, 960, 1920, 2880][usize::from(config % 4)],
        12..=15 => [480, 960][usize::from(config % 2)],
        _ => [120, 240, 480, 960][usize::from(config % 4)],
    };
    let frames: u64 = match toc & 3 {
        0 => 1,
        1 | 2 => 2,
        _ => u64::from(second? & 0x3F),
    };
    Some(frame * frames)
}

struct Page {
    granule: i64,
    serial: u32,
    continued: bool,
    lacing: Vec<u8>,
    body: u64,
    next: u64,
}

async fn page<S: Source>(r: &mut Reader<'_, S>, at: u64) -> Result<Option<Page>, MediaError> {
    if at + 27 > r.len() {
        return Ok(None);
    }
    let h = r.bytes(at, 27).await?;
    if &h[..4] != b"OggS" {
        return Err(invalid("Ogg page lost its sync"));
    }
    let n = usize::from(h[26]);
    let lacing = r.bytes(at + 27, n).await?;
    let body = at + 27 + n as u64;
    let size: u64 = lacing.iter().map(|&l| u64::from(l)).sum();
    Ok(Some(Page {
        granule: i64::from_le_bytes(h[6..14].try_into().expect("8 bytes")),
        serial: u32::from_le_bytes(h[14..18].try_into().expect("4 bytes")),
        continued: h[5] & 1 != 0,
        lacing,
        body,
        next: body + size,
    }))
}

pub(crate) async fn probe<S: Source>(r: &mut Reader<'_, S>) -> Result<Probe, MediaError> {
    let first = page(r, 0)
        .await?
        .ok_or_else(|| invalid("file too short to be Ogg"))?;
    let serial = first.serial;
    let head_len: u64 = first.lacing.iter().map(|&l| u64::from(l)).sum();
    let head = r.bytes(first.body, head_len.min(1024) as usize).await?;
    if head.len() < 19 || &head[..8] != b"OpusHead" {
        let what = if head.len() > 7 && &head[1..7] == b"vorbis" {
            "Vorbis"
        } else if head.len() > 5 && &head[1..5] == b"FLAC" {
            "FLAC"
        } else {
            "this kind of"
        };
        return Err(MediaError::Unsupported(format!(
            "OverCut can read Opus sound in Ogg files, not {what} sound. Convert it to AAC (M4A) or WAV."
        )));
    }
    let channels = u16::from(head[9]).max(1);
    let mut packets: Vec<Packet> = Vec::new();
    let mut samples: u64 = 0;
    let mut last_granule: i64 = -1;
    // Packet being assembled: (start offset, its bytes so far, the page break inside it as (bytes before it, header length), more than one
    // page break, its start was never seen).
    type Open = (u64, u64, Option<(u64, u64)>, bool, bool);
    let mut open: Option<Open> = None;
    let mut index = 0usize; // packets of this stream seen, headers included (0 = OpusHead, 1 = OpusTags)
    let mut at = 0u64;
    while let Some(p) = page(r, at).await? {
        if p.next > r.len() {
            break; // a truncated last page: keep what came before
        }
        at = p.next;
        if p.serial != serial {
            continue;
        }
        if p.granule >= 0 {
            last_granule = p.granule;
        }
        if !p.continued {
            open = None; // a packet that never finished
        } else if let Some(o) = open.as_mut() {
            if o.2.is_some() {
                o.3 = true;
            } else {
                o.2 = Some((o.1, p.body.saturating_sub(o.0 + o.1))); // the bytes between its first half's end and this page's body
            }
        } else {
            open = Some((p.body, 0, None, false, true)); // the rest of a packet whose start we never saw
        }
        let mut pos = p.body;
        for &l in &p.lacing {
            let (start, len, gap, many, orphan) =
                open.take().unwrap_or((pos, 0, None, false, false));
            let len = len + u64::from(l);
            pos += u64::from(l);
            if l == 255 {
                open = Some((start, len, gap, many, orphan));
                continue;
            }
            if orphan {
                continue;
            }
            index += 1;
            if index <= 2 || len == 0 {
                continue; // OpusHead, OpusTags (however many pages they take), and empty packets
            }
            let toc = r.bytes(start, 2.min(len) as usize).await?; // a split packet's first half is 255+ bytes: both are in it
            let Some(n) = opus_samples(toc[0], toc.get(1).copied()) else {
                continue;
            };
            let pts = to_time(samples as i64, u64::from(OPUS_RATE))
                .ok_or_else(|| invalid("Ogg time out of range"))?;
            samples += n;
            if many {
                continue; // over three or more pages: left silent (module docs)
            }
            if packets.len() >= MAX_PACKETS_PER_TRACK {
                return Err(invalid("too many packets"));
            }
            let duration = to_time(n as i64, u64::from(OPUS_RATE))
                .ok_or_else(|| invalid("Ogg time out of range"))?;
            packets.push(Packet {
                pts,
                dts: pts,
                duration,
                offset: start,
                size: u32::try_from(len + gap.map_or(0, |g| g.1))
                    .map_err(|_| invalid("Ogg packet too large"))?,
                keyframe: true,
                skip: match gap {
                    Some((at, h)) => Some((
                        u32::try_from(at).map_err(|_| invalid("Ogg packet too large"))?,
                        u32::try_from(h).map_err(|_| invalid("Ogg page too large"))?,
                    )),
                    None => None,
                },
            });
        }
    }
    if packets.is_empty() {
        return Err(invalid("this Ogg file has no sound in it"));
    }
    // The end granule minus the encoder's pre-skip is the exact length (RFC 7845 4); counted packets are the fallback.
    let pre_skip = i64::from(u16::from_le_bytes([head[10], head[11]]));
    let exact = last_granule - pre_skip;
    let total = if exact > 0 && (exact as u64) <= samples {
        exact
    } else {
        samples as i64
    };
    let duration = to_time(total, u64::from(OPUS_RATE)).unwrap_or(Time::ZERO);
    Ok(Probe {
        format: ContainerFormat::Ogg,
        duration,
        tracks: vec![Track {
            id: serial,
            kind: TrackKind::Audio,
            codec: "opus".into(),
            codec_description: head,
            width: 0,
            height: 0,
            rotation: 0,
            pixel_aspect: (1, 1),
            colour: Default::default(),
            sample_rate: OPUS_RATE,
            channels,
            timescale: OPUS_RATE,
            duration,
            nominal_fps: None,
            vfr: false,
            packets,
        }],
    })
}

#[cfg(test)]
mod tests {
    use super::opus_samples;

    #[test]
    fn opus_toc_lengths() {
        assert_eq!(opus_samples(0b0000_1000, None), Some(960)); // SILK NB 20 ms, one frame
        assert_eq!(opus_samples(0b1111_1000, None), Some(960)); // CELT FB 20 ms
        assert_eq!(opus_samples(0b1111_1001, None), Some(1920)); // two frames
        assert_eq!(opus_samples(0b1110_0011, Some(3)), Some(360)); // CELT 2.5 ms x 3 frames
        assert_eq!(opus_samples(0b0001_1000, None), Some(2880)); // SILK 60 ms
        assert_eq!(opus_samples(0b0110_0000, None), Some(480)); // hybrid 10 ms
        assert_eq!(opus_samples(0b0000_0011, None), None); // code 3 needs its count byte
    }
}
