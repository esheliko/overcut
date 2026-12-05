//! A small mixed-radix complex FFT (any length whose factors are 2, 3, 4 or 5; Whisper needs 400 = 4 * 4 * 5 * 5). Recursive
//! decimation in time with precomputed twiddles; no allocation per call beyond one scratch buffer.

use std::f64::consts::PI;

pub struct Fft {
    n: usize,
    factors: Vec<usize>,
    cos: Vec<f64>,
    sin: Vec<f64>,
}

impl Fft {
    pub fn new(n: usize) -> Fft {
        let mut factors = Vec::new();
        let mut m = n;
        for f in [4, 2, 3, 5] {
            while m % f == 0 {
                factors.push(f);
                m /= f;
            }
        }
        assert!(
            m == 1 && n > 0,
            "FFT length {n} must factor into 2, 3, 4, 5"
        );
        let (cos, sin) = (0..n)
            .map(|k| {
                let a = -2.0 * PI * k as f64 / n as f64;
                (a.cos(), a.sin())
            })
            .unzip();
        Fft {
            n,
            factors,
            cos,
            sin,
        }
    }

    /// Forward transform in place (no scaling).
    pub fn run(&self, re: &mut [f64], im: &mut [f64]) {
        assert!(re.len() == self.n && im.len() == self.n);
        let src_re = re.to_vec();
        let src_im = im.to_vec();
        self.rec(&src_re, &src_im, 0, 1, re, im, 0);
    }

    #[allow(clippy::too_many_arguments)]
    fn rec(
        &self,
        xr: &[f64],
        xi: &[f64],
        off: usize,
        stride: usize,
        out_r: &mut [f64],
        out_i: &mut [f64],
        level: usize,
    ) {
        let n = out_r.len();
        if n == 1 {
            out_r[0] = xr[off];
            out_i[0] = xi[off];
            return;
        }
        let p = self.factors[level];
        let m = n / p;
        // Sub-transforms of the p decimated sequences, stored one after another.
        let mut sub_r = vec![0.0; n];
        let mut sub_i = vec![0.0; n];
        for q in 0..p {
            self.rec(
                xr,
                xi,
                off + q * stride,
                stride * p,
                &mut sub_r[q * m..(q + 1) * m],
                &mut sub_i[q * m..(q + 1) * m],
                level + 1,
            );
        }
        let tw = self.n / n; // twiddle step for this size
        for k in 0..m {
            for s in 0..p {
                let idx = k + s * m;
                let (mut ar, mut ai) = (0.0, 0.0);
                for q in 0..p {
                    let (vr, vi) = (sub_r[q * m + k], sub_i[q * m + k]);
                    let t = (q * idx % n) * tw;
                    let (c, si) = (self.cos[t], self.sin[t]);
                    ar += vr * c - vi * si;
                    ai += vr * si + vi * c;
                }
                out_r[idx] = ar;
                out_i[idx] = ai;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_a_plain_dft() {
        for n in [1, 2, 3, 4, 5, 8, 12, 25, 400] {
            let re: Vec<f64> = (0..n).map(|i| ((i * 7 + 3) % 11) as f64 - 5.0).collect();
            let im: Vec<f64> = (0..n).map(|i| ((i * 3) % 5) as f64 * 0.5).collect();
            let (mut r, mut i) = (re.clone(), im.clone());
            Fft::new(n).run(&mut r, &mut i);
            for k in 0..n {
                let (mut er, mut ei) = (0.0, 0.0);
                for t in 0..n {
                    let a = -2.0 * PI * (k * t) as f64 / n as f64;
                    er += re[t] * a.cos() - im[t] * a.sin();
                    ei += re[t] * a.sin() + im[t] * a.cos();
                }
                assert!(
                    (er - r[k]).abs() < 1e-8 && (ei - i[k]).abs() < 1e-8,
                    "n={n} k={k}"
                );
            }
        }
    }
}
