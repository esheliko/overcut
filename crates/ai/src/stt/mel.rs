//! Whisper's log-mel spectrogram: 16 kHz mono, 25 ms Hann window (400 samples), 10 ms hop (160), 80 Slaney mel bands up to 8 kHz,
//! `log10`, clamped to 8 below the loudest band, scaled `(x + 4) / 4`. The same numbers as `whisper.audio.log_mel_spectrogram`
//! (reflect-padded centred frames, last frame dropped, 30 s of silence appended before the spectrogram).

use super::fft::Fft;

pub const SAMPLE_RATE: usize = 16_000;
pub const N_FFT: usize = 400;
pub const HOP: usize = 160;
/// Mel frames in one 30 s window.
pub const N_FRAMES: usize = 3000;
/// Samples of silence appended before the spectrogram (one window), as Whisper does.
pub const PAD_SAMPLES: usize = 30 * SAMPLE_RATE;

/// Slaney-style mel filters (`librosa.filters.mel(sr=16000, n_fft=400, n_mels, htk=False, norm="slaney")`): `n_mels` rows of 201 weights.
pub fn mel_filters(n_mels: usize) -> Vec<Vec<f64>> {
    let bins = N_FFT / 2 + 1;
    let f_sp = 200.0 / 3.0;
    let min_log_hz = 1000.0;
    let min_log_mel = min_log_hz / f_sp;
    let logstep = 6.4f64.ln() / 27.0;
    let hz_to_mel = |f: f64| {
        if f >= min_log_hz {
            min_log_mel + (f / min_log_hz).ln() / logstep
        } else {
            f / f_sp
        }
    };
    let mel_to_hz = |m: f64| {
        if m >= min_log_mel {
            min_log_hz * (logstep * (m - min_log_mel)).exp()
        } else {
            f_sp * m
        }
    };
    let top = hz_to_mel(SAMPLE_RATE as f64 / 2.0);
    let mel_f: Vec<f64> = (0..n_mels + 2)
        .map(|i| mel_to_hz(top * i as f64 / (n_mels + 1) as f64))
        .collect();
    let fft_f: Vec<f64> = (0..bins)
        .map(|k| k as f64 * SAMPLE_RATE as f64 / N_FFT as f64)
        .collect();
    (0..n_mels)
        .map(|i| {
            let enorm = 2.0 / (mel_f[i + 2] - mel_f[i]);
            fft_f
                .iter()
                .map(|&f| {
                    let lower = (f - mel_f[i]) / (mel_f[i + 1] - mel_f[i]);
                    let upper = (mel_f[i + 2] - f) / (mel_f[i + 2] - mel_f[i + 1]);
                    lower.min(upper).max(0.0) * enorm
                })
                .collect()
        })
        .collect()
}

/// The whole clip's log-mel, frame-major (`frames * n_mels`), with Whisper's 30 s of trailing silence. `content_frames` = frames that
/// hold the clip (`samples / 160`).
pub struct LogMel {
    pub n_mels: usize,
    pub frames: usize,
    pub data: Vec<f32>,
}

impl LogMel {
    pub fn new(samples: &[f32], n_mels: usize) -> LogMel {
        let filters = mel_filters(n_mels);
        let n = samples.len() + PAD_SAMPLES;
        let at = |i: usize| samples.get(i).copied().unwrap_or(0.0) as f64;
        // Centred frames: reflect-pad N_FFT / 2 on both sides (the padded tail is silence, so only the head needs a real reflection).
        let half = N_FFT / 2;
        let padded = |j: isize| -> f64 {
            let i = j - half as isize;
            if i < 0 {
                at((-i) as usize)
            } else if (i as usize) < n {
                at(i as usize)
            } else {
                at(2 * (n - 1) - i as usize)
            }
        };
        let window: Vec<f64> = (0..N_FFT)
            .map(|i| 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / N_FFT as f64).cos())
            .collect();
        let frames = n / HOP; // 1 + n / HOP frames, the last one dropped
        let fft = Fft::new(N_FFT);
        let mut re = vec![0.0; N_FFT];
        let mut im = vec![0.0; N_FFT];
        let mut power = vec![0.0; N_FFT / 2 + 1];
        let mut data = vec![0f32; frames * n_mels];
        let mut max = f64::NEG_INFINITY;
        for t in 0..frames {
            let start = (t * HOP) as isize;
            for k in 0..N_FFT {
                re[k] = padded(start + k as isize) * window[k];
                im[k] = 0.0;
            }
            fft.run(&mut re, &mut im);
            for (k, p) in power.iter_mut().enumerate() {
                *p = re[k] * re[k] + im[k] * im[k];
            }
            for (m, f) in filters.iter().enumerate() {
                let e: f64 = f.iter().zip(&power).map(|(a, b)| a * b).sum();
                let v = e.max(1e-10).log10();
                max = max.max(v);
                data[t * n_mels + m] = v as f32;
            }
        }
        let floor = (max - 8.0) as f32;
        for v in &mut data {
            *v = (v.max(floor) + 4.0) / 4.0;
        }
        LogMel {
            n_mels,
            frames,
            data,
        }
    }

    /// Frames that hold the clip (the trailing window of silence excluded).
    pub fn content_frames(&self) -> usize {
        self.frames.saturating_sub(N_FRAMES)
    }

    /// One encoder input, mel-major (`n_mels * 3000`): `len` frames from `seek`, zero-filled to 3000 (as Whisper's `pad_or_trim`).
    pub fn window(&self, seek: usize, len: usize, out: &mut Vec<f32>) {
        out.clear();
        out.resize(self.n_mels * N_FRAMES, 0.0);
        for t in 0..len.min(N_FRAMES) {
            let Some(row) = self
                .data
                .get((seek + t) * self.n_mels..(seek + t + 1) * self.n_mels)
            else {
                break;
            };
            for (m, v) in row.iter().enumerate() {
                out[m * N_FRAMES + t] = *v;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_match_librosa_slaney() {
        let f = mel_filters(80);
        assert_eq!((f.len(), f[0].len()), (80, 201));
        // librosa.filters.mel(sr=16000, n_fft=400, n_mels=80)[0, 1] and [79, 199]
        assert!((f[0][1] - 0.024_862_45).abs() < 1e-6, "{}", f[0][1]);
        assert!(f[0][2] == 0.0 && f[79][200] == 0.0);
        assert!(f.iter().all(|r| r.iter().all(|w| *w >= 0.0)));
    }

    #[test]
    fn a_tone_lights_its_band_and_silence_sits_at_the_floor() {
        let tone: Vec<f32> = (0..SAMPLE_RATE)
            .map(|i| {
                (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / SAMPLE_RATE as f32).sin() * 0.5
            })
            .collect();
        let mel = LogMel::new(&tone, 80);
        assert_eq!(mel.frames, (SAMPLE_RATE + PAD_SAMPLES) / HOP);
        assert_eq!(mel.content_frames(), 100);
        let row = &mel.data[50 * 80..51 * 80];
        let loudest = (0..80).max_by(|a, b| row[*a].total_cmp(&row[*b])).unwrap();
        let filters = mel_filters(80);
        let bin = 1000 * N_FFT / SAMPLE_RATE; // 25
        let want = (0..80)
            .max_by(|a, b| filters[*a][bin].total_cmp(&filters[*b][bin]))
            .unwrap();
        assert_eq!(loudest, want);
        let silent = mel.data[(mel.frames - 1) * 80];
        assert!(
            row[loudest] - silent > 1.9,
            "8 decades of range: {} vs {}",
            row[loudest],
            silent
        );
        let mut w = Vec::new();
        mel.window(50, 10, &mut w);
        assert_eq!(w.len(), 80 * N_FRAMES);
        assert_eq!(w[loudest * N_FRAMES], row[loudest]);
        assert_eq!(w[loudest * N_FRAMES + 10], 0.0);
    }
}
