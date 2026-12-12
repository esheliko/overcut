//! LUT data for the `lut` parameter type (format 2, ADR 0022 amendment 1): a 3D colour cube or four 1D curves, the layout of the data texture the
//! renderer binds as `oc_lut`, and a parser for `.cube` files (the Adobe / Resolve text format). Pure data: the GPU upload is `app-render`'s.
//!
//! Texture layout (what the prelude's `oc_lut_3d` / `oc_lut_1d` read with `textureLoad`):
//! - 3D, `n` entries per side: one `n` x `n` tile per blue index (red along x, green along y), `cols = ceil(sqrt(n))` tiles per row, so a 65-cube
//!   is 585 x 520 texels, inside WebGL2's 2048 limit (a single strip would be 4225 wide).
//! - 1D, `n` entries: [`LUT_ROW`] entries per row.

use crate::manifest::FxError;

/// Largest 3D cube side accepted (65 covers the common 17, 32, 33, 64, 65).
pub const MAX_LUT_3D: u32 = 65;
/// Most 1D entries accepted.
pub const MAX_LUT_1D: u32 = 4096;
/// 1D entries per texture row.
pub const LUT_ROW: u32 = 1024;

/// A LUT: `dims` 3 (a cube, `size`^3 entries, red fastest, then green, then blue: the .cube order) or 1 (`size` entries). Each entry is RGBA:
/// for a cube the output colour (alpha unused, 1); for 1D the red, green and blue curves and a master curve (identity for a .cube 1D LUT).
#[derive(Clone, Debug, PartialEq)]
pub struct Lut {
    pub dims: u8,
    pub size: u32,
    /// The .cube `TITLE`, if any.
    pub title: String,
    /// 4 numbers per entry.
    pub data: Vec<f32>,
}

fn bad(path: impl Into<String>, message: impl Into<String>) -> FxError {
    FxError::Invalid {
        path: path.into(),
        message: message.into(),
    }
}

impl Lut {
    /// Checks dims, size (2..=[`MAX_LUT_3D`] for a cube, 2..=[`MAX_LUT_1D`] for curves), length and finite values.
    pub fn new(dims: u8, size: u32, data: Vec<f32>) -> Result<Lut, FxError> {
        let max = match dims {
            3 => MAX_LUT_3D,
            1 => MAX_LUT_1D,
            _ => return Err(bad("dims", "must be 1 or 3")),
        };
        if !(2..=max).contains(&size) {
            return Err(bad(
                "size",
                format!("must be 2..={max} for a {dims}D LUT, found {size}"),
            ));
        }
        let entries = if dims == 3 { size.pow(3) } else { size } as usize;
        if data.len() != entries * 4 {
            return Err(bad(
                "data",
                format!(
                    "{} numbers, expected {} (4 per entry)",
                    data.len(),
                    entries * 4
                ),
            ));
        }
        if data.iter().any(|v| !v.is_finite()) {
            return Err(bad("data", "numbers must be finite"));
        }
        Ok(Lut {
            dims,
            size,
            title: String::new(),
            data,
        })
    }

    /// The LUT that changes nothing.
    pub fn identity(dims: u8, size: u32) -> Result<Lut, FxError> {
        let s = size.max(2);
        let k = 1.0 / (s - 1) as f32;
        let data = if dims == 3 {
            (0..s.pow(3))
                .flat_map(|i| {
                    [
                        (i % s) as f32 * k,
                        (i / s % s) as f32 * k,
                        (i / (s * s)) as f32 * k,
                        1.0,
                    ]
                })
                .collect()
        } else {
            (0..s).flat_map(|i| [i as f32 * k; 4]).collect()
        };
        Lut::new(dims, size, data)
    }

    /// Texture width, height, and the shader's `cols` (tiles per row for a cube, entries per row for curves).
    pub fn layout(&self) -> (u32, u32, u32) {
        if self.dims == 3 {
            let n = self.size;
            let cols = (1..=n).find(|c| c * c >= n).unwrap_or(n);
            (cols * n, n.div_ceil(cols) * n, cols)
        } else {
            let w = self.size.min(LUT_ROW);
            (w, self.size.div_ceil(LUT_ROW), w)
        }
    }

    /// The texture's RGBA texels, row by row ([`Lut::layout`]); texels no entry maps to are 0.
    pub fn texels(&self) -> Vec<f32> {
        let (w, h, cols) = self.layout();
        let mut out = vec![0f32; (w * h * 4) as usize];
        let n = self.size;
        let entries = self.data.len() / 4;
        for i in 0..entries as u32 {
            let (x, y) = if self.dims == 3 {
                let (r, g, b) = (i % n, i / n % n, i / (n * n));
                ((b % cols) * n + r, (b / cols) * n + g)
            } else {
                (i % cols, i / cols)
            };
            let at = ((y * w + x) * 4) as usize;
            out[at..at + 4].copy_from_slice(&self.data[i as usize * 4..i as usize * 4 + 4]);
        }
        out
    }
}

/// Parses a `.cube` file (Adobe Cube LUT Specification 1.0, as Resolve, Premiere and most LUT packs write it): `#` comment lines, `TITLE "..."`,
/// `LUT_3D_SIZE n` or `LUT_1D_SIZE n`, optional `DOMAIN_MIN` / `DOMAIN_MAX` (another domain than 0..1 is baked in: the table is resampled so a 0..1 input lands where the file means it, [`rebase_domain`]), then one `r g b` line per
/// entry, red changing fastest. Other keyword lines before the data are skipped (vendor extensions). Errors name the line.
pub fn parse_cube(text: &str) -> Result<Lut, FxError> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let (mut size3, mut size1) = (None::<u32>, None::<u32>);
    let mut title = String::new();
    let mut data: Vec<f32> = Vec::new();
    let mut expected = 0usize;
    let (mut dmin, mut dmax) = ([0.0f32; 3], [1.0f32; 3]);
    for (n, raw) in text.lines().enumerate() {
        let at = || format!("line {}", n + 1);
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let first = line.split_whitespace().next().unwrap_or_default();
        let numeric = first
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_digit() || c == '-' || c == '+' || c == '.');
        if !numeric {
            if !data.is_empty() {
                return Err(bad(at(), format!("`{first}` after the data")));
            }
            let rest: Vec<&str> = line.split_whitespace().skip(1).collect();
            let size = || -> Result<u32, FxError> {
                rest.first()
                    .and_then(|v| v.parse::<u32>().ok())
                    .ok_or_else(|| bad(at(), format!("`{first}` needs a whole number")))
            };
            let triple = || -> Result<[f32; 3], FxError> {
                let v: Vec<f32> = rest.iter().filter_map(|v| v.parse::<f32>().ok()).collect();
                <[f32; 3]>::try_from(v)
                    .map_err(|_| bad(at(), format!("`{first}` needs three numbers")))
            };
            match first {
                "TITLE" => {
                    title = line[5..].trim().trim_matches('"').to_string();
                }
                "LUT_3D_SIZE" => size3 = Some(size()?),
                "LUT_1D_SIZE" => size1 = Some(size()?),
                "DOMAIN_MIN" => dmin = triple()?,
                "DOMAIN_MAX" => dmax = triple()?,
                _ => {} // vendor keywords (LUT_3D_INPUT_RANGE 0 1, ...): advisory
            }
            continue;
        }
        if data.is_empty() {
            expected = match (size3, size1) {
                (Some(_), Some(_)) => {
                    return Err(bad(
                        at(),
                        "both LUT_3D_SIZE and LUT_1D_SIZE: one LUT per file",
                    ))
                }
                (Some(s), None) if (2..=MAX_LUT_3D).contains(&s) => s.pow(3) as usize,
                (None, Some(s)) if (2..=MAX_LUT_1D).contains(&s) => s as usize,
                (Some(s), None) => {
                    return Err(bad(
                        at(),
                        format!("LUT_3D_SIZE {s} is outside 2..={MAX_LUT_3D}"),
                    ))
                }
                (None, Some(s)) => {
                    return Err(bad(
                        at(),
                        format!("LUT_1D_SIZE {s} is outside 2..={MAX_LUT_1D}"),
                    ))
                }
                (None, None) => return Err(bad(at(), "data before LUT_3D_SIZE or LUT_1D_SIZE")),
            };
            data.reserve(expected * 4);
        }
        let v: Vec<f32> = line
            .split_whitespace()
            .map(|t| t.parse::<f32>().ok().filter(|x| x.is_finite()))
            .collect::<Option<_>>()
            .ok_or_else(|| bad(at(), "not three numbers"))?;
        if v.len() != 3 {
            return Err(bad(at(), format!("{} numbers, expected 3", v.len())));
        }
        if data.len() / 4 == expected {
            return Err(bad(
                at(),
                format!("more than the {expected} entries the size says"),
            ));
        }
        data.extend_from_slice(&v);
        data.push(1.0);
    }
    let (dims, size) = match (size3, size1) {
        (Some(s), None) => (3, s),
        (None, Some(s)) => (1, s),
        _ => return Err(bad("", "no LUT_3D_SIZE or LUT_1D_SIZE")),
    };
    if data.len() / 4 != expected || expected == 0 {
        return Err(bad(
            "",
            format!(
                "{} entries, the size says {}",
                data.len() / 4,
                expected.max(1)
            ),
        ));
    }
    if dims == 1 {
        // a .cube 1D LUT has no master curve: identity
        let k = 1.0 / (size - 1) as f32;
        for (i, e) in data.chunks_mut(4).enumerate() {
            e[3] = i as f32 * k;
        }
    }
    if (0..3).any(|c| dmax[c] <= dmin[c]) {
        return Err(bad(
            "",
            "DOMAIN_MAX must be above DOMAIN_MIN in every channel",
        ));
    }
    let mut lut = Lut::new(dims, size, data)?;
    lut.title = title;
    if dmin != [0.0; 3] || dmax != [1.0; 3] {
        rebase_domain(&mut lut, dmin, dmax);
    }
    Ok(lut)
}

/// Makes a LUT written for the input domain `dmin..dmax` (per channel) work for the renderer's 0..1 input: entry `j` of the new table stands for
/// the input `j / (n - 1)`, so it takes the original table's value at `(j / (n - 1) - min) / (max - min)` (clamped into the table; trilinear for a
/// cube, linear for a curve). The output values and a 1D master curve are left as they are.
pub fn rebase_domain(lut: &mut Lut, dmin: [f32; 3], dmax: [f32; 3]) {
    let n = lut.size as usize;
    let at = |j: usize, c: usize| {
        (((j as f32 / (n - 1) as f32) - dmin[c]) / (dmax[c] - dmin[c])).clamp(0.0, 1.0)
            * (n - 1) as f32
    };
    let src = lut.data.clone();
    let split = |p: f32| -> (usize, usize, f32) {
        let i0 = (p.floor() as usize).min(n - 1);
        (i0, (i0 + 1).min(n - 1), p - i0 as f32)
    };
    if lut.dims == 1 {
        for j in 0..n {
            for c in 0..3 {
                let (a, b, f) = split(at(j, c));
                lut.data[j * 4 + c] = src[a * 4 + c] * (1.0 - f) + src[b * 4 + c] * f;
            }
        }
        return;
    }
    for bi in 0..n {
        let (b0, b1, fb) = split(at(bi, 2));
        for gi in 0..n {
            let (g0, g1, fg) = split(at(gi, 1));
            for ri in 0..n {
                let (r0, r1, fr) = split(at(ri, 0));
                let e = |r: usize, g: usize, b: usize, c: usize| src[((b * n + g) * n + r) * 4 + c];
                for c in 0..3 {
                    let lerp = |x: f32, y: f32, f: f32| x * (1.0 - f) + y * f;
                    let l = |b: usize| {
                        lerp(
                            lerp(e(r0, g0, b, c), e(r1, g0, b, c), fr),
                            lerp(e(r0, g1, b, c), e(r1, g1, b, c), fr),
                            fg,
                        )
                    };
                    lut.data[((bi * n + gi) * n + ri) * 4 + c] = lerp(l(b0), l(b1), fb);
                }
            }
        }
    }
}

/// Parses a Lustre / Flame `.3dl` file: an optional first line of the input mesh (`size` whole numbers rising to the input maximum, e.g.
/// `0 64 128 ... 1023`), then `size`^3 lines of three whole numbers, blue changing fastest (then green, red slowest). The output depth (10, 12
/// or 16 bit) is read from the largest value: up to 1023, 4095 or 65535. Without the mesh line the size is the cube root of the line count.
pub fn parse_3dl(text: &str) -> Result<Lut, FxError> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut mesh: Option<usize> = None;
    let mut rows: Vec<[f32; 3]> = Vec::new();
    for (n, raw) in text.lines().enumerate() {
        let at = || format!("line {}", n + 1);
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let v: Vec<f32> = line
            .split_whitespace()
            .map(|t| t.parse::<f32>().ok().filter(|x| x.is_finite() && *x >= 0.0))
            .collect::<Option<_>>()
            .ok_or_else(|| bad(at(), "not a list of whole numbers"))?;
        if rows.is_empty() && mesh.is_none() && v.len() != 3 {
            if v.len() < 2 {
                return Err(bad(at(), "the mesh line needs at least 2 numbers"));
            }
            mesh = Some(v.len());
            continue;
        }
        let row = <[f32; 3]>::try_from(v)
            .map_err(|v| bad(at(), format!("{} numbers, expected 3", v.len())))?;
        rows.push(row);
    }
    let size = match mesh {
        Some(m) => m,
        None => (1..=MAX_LUT_3D as usize)
            .find(|s| s.pow(3) >= rows.len())
            .unwrap_or(0),
    };
    if !(2..=MAX_LUT_3D as usize).contains(&size) || rows.len() != size.pow(3) {
        return Err(bad(
            "",
            format!(
                "{} entries, not a cube of 2..={MAX_LUT_3D} per side{}",
                rows.len(),
                mesh.map(|m| format!(" (the mesh line says {m})"))
                    .unwrap_or_default()
            ),
        ));
    }
    let peak = rows.iter().flatten().fold(0.0f32, |a, b| a.max(*b));
    let scale = if peak <= 1023.0 {
        1023.0
    } else if peak <= 4095.0 {
        4095.0
    } else {
        65535.0
    };
    let mut data = vec![0.0f32; rows.len() * 4];
    for (i, row) in rows.iter().enumerate() {
        // file order: blue fastest; ours: red fastest
        let (b, g, r) = (i % size, i / size % size, i / (size * size));
        let at = (b * size * size + g * size + r) * 4;
        data[at..at + 3].copy_from_slice(&row.map(|x| x / scale));
        data[at + 3] = 1.0;
    }
    Lut::new(3, size as u32, data)
}

/// Reads a LUT file by content: `.cube` has keyword lines (`LUT_3D_SIZE`, `LUT_1D_SIZE`, `TITLE`), `.3dl` is numbers only.
pub fn parse_lut(text: &str) -> Result<Lut, FxError> {
    let is_cube = text.lines().any(|l| {
        let w = l.split_whitespace().next().unwrap_or_default();
        w.starts_with(|c: char| c.is_ascii_alphabetic())
    });
    if is_cube {
        parse_cube(text)
    } else {
        parse_3dl(text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cube_file_parses_with_comments_title_domain_crlf_and_vendor_keywords() {
        let text = "\u{feff}# made by hand\r\nTITLE \"Warm\"\r\nLUT_3D_INPUT_RANGE 0 1\r\nDOMAIN_MIN 0 0 0\r\nDOMAIN_MAX 1.0 1.0 1.0\r\nLUT_3D_SIZE 2\r\n\r\n0 0 0\r\n1 0 0\r\n0 1 0\r\n1 1 0\r\n0 0 1\r\n1 0 1\r\n0 1 1\r\n1 1 1\r\n";
        let l = parse_cube(text).unwrap();
        assert_eq!((l.dims, l.size, l.title.as_str()), (3, 2, "Warm"));
        assert_eq!(
            l,
            Lut {
                title: "Warm".into(),
                ..Lut::identity(3, 2).unwrap()
            }
        );
    }

    #[test]
    fn the_real_cube_in_the_lut_effect_folder_parses() {
        let text = include_str!("../effects/lut/golden/warm-film-17.cube");
        let l = parse_cube(text).unwrap();
        assert_eq!((l.dims, l.size), (3, 17));
        assert_eq!(l.data.len(), 17 * 17 * 17 * 4);
        assert!(!l.title.is_empty());
    }

    #[test]
    fn a_3dl_file_parses_with_and_without_the_mesh_line_and_flips_the_order() {
        // 2-cube, 10-bit, blue fastest: the file lists (r,g,b) = 000, 001, 010, 011, 100, ...
        let rows = "0 0 0\n0 0 1023\n0 1023 0\n0 1023 1023\n1023 0 0\n1023 0 1023\n1023 1023 0\n1023 1023 1023\n";
        for text in [
            format!("0 1023\n{rows}"),
            rows.to_string(),
            format!("# x\r\n{}", rows.replace('\n', "\r\n")),
        ] {
            let l = parse_3dl(&text).unwrap();
            assert_eq!((l.dims, l.size), (3, 2));
            assert_eq!(l.data, Lut::identity(3, 2).unwrap().data);
            assert_eq!(parse_lut(&text).unwrap(), l);
        }
        // 12-bit output, written with a mesh line
        let l = parse_3dl(&format!("0 4095\n{}", rows.replace("1023", "4095"))).unwrap();
        assert_eq!(l.data, Lut::identity(3, 2).unwrap().data);
        assert!(parse_3dl("0 1023\n0 0 0\n")
            .unwrap_err()
            .to_string()
            .contains("1 entries"));
        assert!(parse_3dl("0 1 x\n")
            .unwrap_err()
            .to_string()
            .starts_with("line 1"));
    }

    #[test]
    fn a_1d_cube_gets_an_identity_master_curve() {
        let l = parse_cube("LUT_1D_SIZE 3\n0 0 0\n0.25 0.5 0.75\n1 1 1\n").unwrap();
        assert_eq!((l.dims, l.size), (1, 3));
        assert_eq!(&l.data[4..8], &[0.25, 0.5, 0.75, 0.5]);
        assert_eq!(l.layout(), (3, 1, 3));
    }

    #[test]
    fn cube_errors_name_the_line() {
        let err = |t: &str| parse_cube(t).unwrap_err().to_string();
        assert!(
            err("0 0 0\n").starts_with("line 1: data before"),
            "{}",
            err("0 0 0\n")
        );
        assert!(err("LUT_3D_SIZE 2\n0 0 0\n0 0 x\n").starts_with("line 3"));
        assert!(err("LUT_3D_SIZE 2\n0 0 0\n").contains("1 entries, the size says 8"));
        assert!(err("LUT_3D_SIZE 99\n0 0 0\n").contains("outside 2..=65"));
        assert!(
            err("DOMAIN_MIN 1 1 1\nDOMAIN_MAX 0 0 0\nLUT_1D_SIZE 2\n0 0 0\n1 1 1\n")
                .contains("above DOMAIN_MIN")
        );
        assert!(err("LUT_1D_SIZE 2\n0 0 0\n1 1 1\n1 1 1\n").contains("more than"));
        assert!(err("LUT_1D_SIZE 2\n0 0 0\nTITLE \"late\"\n").contains("after the data"));
        assert!(err("TITLE \"x\"\n").contains("no LUT_3D_SIZE"));
    }

    #[test]
    fn a_domain_other_than_0_to_1_is_baked_into_the_table() {
        // A 1D identity curve over -1..1: the renderer's input 0 is the middle of that domain (value 0), 0.5 is 3/4 of the way (value 0.5), 1 is the end.
        let text = "DOMAIN_MIN -1 -1 -1\nDOMAIN_MAX 1 1 1\nLUT_1D_SIZE 5\n-1 -1 -1\n-0.5 -0.5 -0.5\n0 0 0\n0.5 0.5 0.5\n1 1 1\n";
        let lut = parse_cube(text).unwrap();
        // input 0 is the middle of -1..1: the original table's middle (value 0); input 0.5 is position 0.75 (value 0.5); input 1 is the end (value 1).
        let v: Vec<f32> = (0..5).map(|j| lut.data[j * 4]).collect();
        assert!((v[0] - 0.0).abs() < 1e-6, "{v:?}");
        assert!((v[2] - 0.5).abs() < 1e-6, "{v:?}");
        assert!((v[4] - 1.0).abs() < 1e-6, "{v:?}");
        // a plain 0..1 file is untouched
        let plain = parse_cube("LUT_1D_SIZE 2\n0 0 0\n1 1 1\n").unwrap();
        assert_eq!(plain.data[0], 0.0);
        // a 3D cube over 0..2 with identity colours: input 1 (the last entry) reads the middle of the original, entry 2 of 3
        let mut cube = String::from("DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\nLUT_3D_SIZE 2\n");
        for b in 0..2 {
            for g in 0..2 {
                for r in 0..2 {
                    cube.push_str(&format!("{r} {g} {b}\n"));
                }
            }
        }
        let c = parse_cube(&cube).unwrap();
        let last = (7) * 4;
        assert!(
            (c.data[last] - 0.5).abs() < 1e-6
                && (c.data[last + 1] - 0.5).abs() < 1e-6
                && (c.data[last + 2] - 0.5).abs() < 1e-6,
            "{:?}",
            &c.data[last..last + 3]
        );
    }

    #[test]
    fn texture_layout_tiles_a_cube_and_wraps_curves() {
        let l = Lut::identity(3, 33).unwrap();
        assert_eq!(l.layout(), (6 * 33, 6 * 33, 6));
        assert_eq!(Lut::identity(3, 65).unwrap().layout(), (9 * 65, 8 * 65, 9));
        // entry (r, g, b) = (1, 2, 7) of a 33-cube: tile 7 is column 1, row 1
        let t = l.texels();
        let (x, y) = (33 + 1, 33 + 2);
        let at = (y * 6 * 33 + x) * 4;
        let k = 1.0 / 32.0;
        assert_eq!(&t[at..at + 3], &[k, 2.0 * k, 7.0 * k]);
        let c = Lut::identity(1, 2500).unwrap();
        assert_eq!(c.layout(), (1024, 3, 1024));
        assert_eq!(c.texels()[(1024 + 5) * 4], 1029.0 / 2499.0);
        assert!(Lut::new(3, 2, vec![0.0; 31]).is_err());
        assert!(Lut::new(2, 2, vec![0.0; 32]).is_err());
    }
}
