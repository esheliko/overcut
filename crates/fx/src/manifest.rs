//! The EF-20 manifest: what an effect or transition is called, its typed parameters with ranges, defaults and UI hints (ADR 0022,
//! `docs/features/effects.md`). Parsed strictly: an unknown field, a wrong type or an out-of-range default is an error with the field's path, so a
//! typo in a plugin never silently does nothing. Only `ui` is lenient (hints are advisory and new ones may appear in a minor format revision).

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The manifest format this build reads. A manifest with a higher `format` is refused with [`FxError::TooNew`]. Format 2 is format 1 plus `passes`
/// and the `lut` parameter type (ADR 0022 amendment 1, "format 1.1" in the M4 plan): purely additive, every format 1 manifest is a valid format 2
/// manifest. A manifest that uses a format 2 feature must say `"format": 2`, so an older build refuses it as too new instead of misreading it.
pub const FORMAT_VERSION: u32 = 2;
/// Most passes one effect may declare.
pub const MAX_PASSES: usize = 4;
/// Smallest pass scale (1/16 of the layer's on-screen size).
pub const MIN_PASS_SCALE: f64 = 1.0 / 16.0;
/// Most parameters one effect may declare (each takes one 16-byte uniform slot; 16 x 16 = 256 bytes, the WebGL2-safe uniform block budget we use).
pub const MAX_PARAMS: usize = 16;
/// Floats in the packed parameter block the shader reads (`MAX_PARAMS` slots of 4).
pub const PARAM_FLOATS: usize = MAX_PARAMS * 4;
/// Largest shader body accepted, in bytes.
pub const MAX_SHADER_BYTES: usize = 64 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    /// One picture in, one out: `fn effect(uv: vec2<f32>) -> vec4<f32>`.
    Effect,
    /// Two pictures (outgoing, incoming) and a progress 0..1 in, one out: `fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32>`.
    Transition,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ParamType {
    /// A number in `min..=max`. Shader: `f32`.
    Float,
    /// An angle: degrees in the UI and the manifest, radians in the shader (`f32`). Any value (it wraps).
    Angle,
    /// On or off. Shader: `f32`, 0 or 1 (WGSL has no `bool` in uniforms).
    Bool,
    /// One of `options`. Manifest default: the option's id. Shader: `f32`, the option's index.
    Choice,
    /// A colour, `#rrggbb` or `#rrggbbaa` (sRGB) in the manifest and UI. Shader: `vec4<f32>`, linear RGB with straight alpha.
    Colour,
    /// A position in the picture, `[x, y]` in 0..1 of its width and height (y down). Shader: `vec2<f32>`.
    Point,
    /// A data texture the host binds as `oc_lut` (format 2): a 3D colour cube (`dims: 3`, a .cube file) or four 1D curves (`dims: 1`: red,
    /// green, blue, master; T1-03 curves). Not a number: it takes no place in the flat value list, and the shader reads it only through the
    /// helpers `oc_lut_3d` / `oc_lut_1d`. Manifest default: `"identity"` (no LUT bound: the helpers return their input). At most one per effect.
    Lut,
}

impl ParamType {
    /// How many numbers a value of this type takes in the flat value list (`Effect::pack_params`, the renderer API).
    pub fn value_len(self) -> usize {
        match self {
            ParamType::Colour => 4,
            ParamType::Point => 2,
            ParamType::Lut => 0,
            _ => 1,
        }
    }
    /// The WGSL type of the uniform member (a `lut` has a reserved, unreadable `vec4` slot instead: see `shader::assemble`).
    pub fn wgsl(self) -> &'static str {
        match self {
            ParamType::Colour | ParamType::Lut => "vec4<f32>",
            ParamType::Point => "vec2<f32>",
            _ => "f32",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChoiceOption {
    pub id: String,
    pub name: String,
}

/// UI hints. All optional; unknown hints are ignored (not errors) so a newer pack still loads in an older app.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct UiHints {
    /// `slider` (default for float), `knob`, `toggle` (bool), `select` / `segmented` (choice), `colour` (colour), `point` (drag on the preview).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub widget: Option<String>,
    /// Shown after the number, e.g. `%`, `px`, `°`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    /// The UI shows `value * display_scale` (e.g. 0..1 shown as 0..100 %).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_scale: Option<f64>,
    /// Parameters with the same group are shown together under this heading.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// Shown only under "More".
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub advanced: bool,
}

/// One parameter, validated. `default` keeps its manifest form (number, bool, option id, colour string, `[x, y]`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Param {
    /// Identifier, also the WGSL member name: `params.<id>`. Lowercase ASCII letters, digits and `_`, starting with a letter.
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub ty: ParamType,
    pub default: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step: Option<f64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<ChoiceOption>,
    /// `lut` only: 3 = a 3D colour cube, 1 = four 1D curves (format 2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dims: Option<u8>,
    #[serde(default)]
    pub ui: UiHints,
}

/// One pass of a multi-pass effect (format 2). Pass `k` runs the body's `fn <entry>(uv: vec2<f32>) -> vec4<f32>` over a target `scale` times the
/// layer's on-screen size (margin included); it reads the effect's input with `oc_src(uv)` and pass `k - 1`'s result with `oc_prev(uv)` (pass 0:
/// the input again). The last pass writes the effect's result and runs at full size.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pass {
    pub entry: String,
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub scale: f64,
}

fn one() -> f64 {
    1.0
}
fn is_one(v: &f64) -> bool {
    *v == 1.0
}

/// A validated manifest (format 1).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub format: u32,
    /// Reverse-DNS style, globally unique: `overcut.vignette`, `com.example.glow`. Lowercase letters, digits, `.`, `-`, `_`.
    pub id: String,
    /// Semver of this effect. A project stores id + version; a breaking parameter change needs a new major (ADR 0022).
    pub version: String,
    pub kind: Kind,
    pub name: String,
    /// Browser grouping: `colour`, `blur`, `stylize`, `distort`, `light`, `wipe`, `dissolve`, ... (free text, lowercase).
    pub category: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    #[serde(default)]
    pub params: Vec<Param>,
    /// How far outside the picture an effect may draw, as a fraction of the picture's height (0..=1, default 0): RGB split, glow, blur and
    /// shake need room. The host gives the chain a transparent margin this wide, so the result is not cut at the picture's edge. Transitions: 0.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub bleed: f64,
    /// Format 2: up to [`MAX_PASSES`] passes, each reading the one before (blur, glow). Absent: one full-size pass of `fn effect`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub passes: Vec<Pass>,
}

impl Manifest {
    /// The passes this effect runs: the declared ones, or the single full-size pass of `fn effect` / `fn transition`.
    pub fn pass_list(&self) -> Vec<Pass> {
        if !self.passes.is_empty() {
            return self.passes.clone();
        }
        let entry = match self.kind {
            Kind::Effect => "effect",
            Kind::Transition => "transition",
        };
        vec![Pass {
            entry: entry.into(),
            scale: 1.0,
        }]
    }
    /// The `lut` parameter's kind (1 or 3), if the effect has one.
    pub fn lut_dims(&self) -> Option<u8> {
        self.params
            .iter()
            .find(|p| p.ty == ParamType::Lut)
            .and_then(|p| p.dims)
    }
}

fn is_zero(v: &f64) -> bool {
    *v == 0.0
}

#[derive(Clone, Debug, PartialEq)]
pub enum FxError {
    /// Not valid JSON, or a field has the wrong shape. `path` is where (`params[2].default`), empty for the whole document.
    Invalid { path: String, message: String },
    /// Written for a newer format than this build reads.
    TooNew { format: u32 },
    /// The shader body breaks a sandbox rule or the entry-point contract.
    Shader { message: String },
}

impl std::fmt::Display for FxError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FxError::Invalid { path, message } if path.is_empty() => write!(f, "{message}"),
            FxError::Invalid { path, message } => write!(f, "{path}: {message}"),
            FxError::TooNew { format } => write!(
                f,
                "this effect needs a newer OverCut (format {format}, this app reads {FORMAT_VERSION})"
            ),
            FxError::Shader { message } => write!(f, "shader: {message}"),
        }
    }
}
impl std::error::Error for FxError {}

fn invalid(path: impl Into<String>, message: impl Into<String>) -> FxError {
    FxError::Invalid {
        path: path.into(),
        message: message.into(),
    }
}

/// Parses and validates a manifest. The `format` is checked before the rest, so a manifest from a newer format says "too new", not "unknown field".
pub fn parse_manifest(json: &str) -> Result<Manifest, FxError> {
    let raw: Value = serde_json::from_str(json).map_err(|e| invalid("", e.to_string()))?;
    let format = raw
        .get("format")
        .and_then(Value::as_u64)
        .ok_or_else(|| invalid("format", "missing or not a whole number"))?;
    if format > u64::from(FORMAT_VERSION) {
        return Err(FxError::TooNew {
            format: format.min(u64::from(u32::MAX)) as u32,
        });
    }
    if format == 0 {
        return Err(invalid("format", "must be 1 or more"));
    }
    let m: Manifest = serde_json::from_value(raw).map_err(|e| invalid("", e.to_string()))?;
    validate(&m)?;
    Ok(m)
}

fn is_ident(s: &str) -> bool {
    let mut c = s.chars();
    c.next().is_some_and(|f| f.is_ascii_lowercase())
        && c.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_')
        && s.len() <= 32
}

/// WGSL keywords and reserved words that a lowercase identifier could collide with (the subset that matches `is_ident`), plus our own names.
const RESERVED: &[&str] = &[
    "alias",
    "break",
    "case",
    "const",
    "const_assert",
    "continue",
    "continuing",
    "default",
    "diagnostic",
    "discard",
    "else",
    "enable",
    "false",
    "fn",
    "for",
    "if",
    "let",
    "loop",
    "override",
    "requires",
    "return",
    "struct",
    "switch",
    "true",
    "var",
    "while",
    "f32",
    "f16",
    "i32",
    "u32",
    "bool",
    "vec2",
    "vec3",
    "vec4",
    "mat2x2",
    "mat3x3",
    "mat4x4",
    "array",
    "sampler",
    "texture",
    "uniform",
    "storage",
    "private",
    "function",
    "workgroup",
    "params",
    "uv",
    "progress",
];

fn validate(m: &Manifest) -> Result<(), FxError> {
    let id_ok = !m.id.is_empty()
        && m.id.len() <= 64
        && m.id.contains('.')
        && m.id.split('.').all(|part| {
            !part.is_empty()
                && part
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
        });
    if !id_ok {
        return Err(invalid(
            "id",
            "must look like `vendor.name` (lowercase letters, digits, `-`, `_`, at least one `.`)",
        ));
    }
    let semver = m.version.split('.').collect::<Vec<_>>();
    if semver.len() != 3 || semver.iter().any(|p| p.parse::<u32>().is_err()) {
        return Err(invalid("version", "must be MAJOR.MINOR.PATCH, e.g. 1.0.0"));
    }
    if m.name.trim().is_empty() {
        return Err(invalid("name", "must not be empty"));
    }
    if m.category.is_empty() || m.category.chars().any(|c| c.is_ascii_uppercase()) {
        return Err(invalid("category", "must be lowercase and not empty"));
    }
    if !(0.0..=1.0).contains(&m.bleed) || (m.kind == Kind::Transition && m.bleed != 0.0) {
        return Err(invalid(
            "bleed",
            "must be in 0..=1 (and 0 for a transition)",
        ));
    }
    let uses_v2 = !m.passes.is_empty() || m.params.iter().any(|p| p.ty == ParamType::Lut);
    if uses_v2 && m.format < 2 {
        return Err(invalid(
            "format",
            "`passes` and `lut` parameters need \"format\": 2",
        ));
    }
    if m.kind == Kind::Transition && uses_v2 {
        return Err(invalid(
            "passes",
            "a transition is one pass and has no `lut` parameter",
        ));
    }
    if m.passes.len() > MAX_PASSES {
        return Err(invalid(
            "passes",
            format!("at most {MAX_PASSES} passes, found {}", m.passes.len()),
        ));
    }
    for (k, p) in m.passes.iter().enumerate() {
        if !is_ident(&p.entry) || RESERVED.contains(&p.entry.as_str()) {
            return Err(invalid(
                format!("passes[{k}].entry"),
                format!("`{}` is not a usable function name (lowercase letters, digits, `_`, not a WGSL keyword, not `oc_*`)", p.entry),
            ));
        }
        if p.entry.starts_with("oc_") {
            return Err(invalid(
                format!("passes[{k}].entry"),
                "`oc_*` names are reserved",
            ));
        }
        if !(p.scale.is_finite() && (MIN_PASS_SCALE..=1.0).contains(&p.scale)) {
            return Err(invalid(
                format!("passes[{k}].scale"),
                format!("must be in {MIN_PASS_SCALE}..=1"),
            ));
        }
        if k + 1 == m.passes.len() && p.scale != 1.0 {
            return Err(invalid(
                format!("passes[{k}].scale"),
                "the last pass writes the effect's result: it runs at full size (scale 1)",
            ));
        }
    }
    if m.params.iter().filter(|p| p.ty == ParamType::Lut).count() > 1 {
        return Err(invalid(
            "params",
            "at most one `lut` parameter (one `oc_lut` binding)",
        ));
    }
    if m.params.len() > MAX_PARAMS {
        return Err(invalid(
            "params",
            format!("at most {MAX_PARAMS} parameters, found {}", m.params.len()),
        ));
    }
    for (i, p) in m.params.iter().enumerate() {
        let at = |field: &str| format!("params[{i}].{field}");
        if !is_ident(&p.id) || RESERVED.contains(&p.id.as_str()) || p.id.starts_with("oc_") {
            return Err(invalid(at("id"), format!("`{}` is not a usable identifier (lowercase letters, digits, `_`, starting with a letter, not a WGSL keyword, not `oc_*`)", p.id)));
        }
        if m.params[..i].iter().any(|q| q.id == p.id) {
            return Err(invalid(at("id"), format!("`{}` is used twice", p.id)));
        }
        if p.name.trim().is_empty() {
            return Err(invalid(at("name"), "must not be empty"));
        }
        let ranged = matches!(p.ty, ParamType::Float);
        if !ranged && (p.min.is_some() || p.max.is_some()) {
            return Err(invalid(at("min"), "only float parameters have a range"));
        }
        if (p.ty == ParamType::Lut) != p.dims.is_some() {
            return Err(invalid(
                at("dims"),
                "a `lut` parameter needs `dims` (1 or 3); other types have none",
            ));
        }
        if p.ty != ParamType::Choice && !p.options.is_empty() {
            return Err(invalid(
                at("options"),
                "only choice parameters have options",
            ));
        }
        if let Some(s) = p.step {
            if !(s.is_finite() && s > 0.0) {
                return Err(invalid(at("step"), "must be a positive number"));
            }
        }
        match p.ty {
            ParamType::Float => {
                let (Some(min), Some(max)) = (p.min, p.max) else {
                    return Err(invalid(at("min"), "float parameters need `min` and `max`"));
                };
                if !(min.is_finite() && max.is_finite() && min < max) {
                    return Err(invalid(at("max"), "needs finite `min` < `max`"));
                }
                let d = p
                    .default
                    .as_f64()
                    .ok_or_else(|| invalid(at("default"), "must be a number"))?;
                if !(min..=max).contains(&d) {
                    return Err(invalid(
                        at("default"),
                        format!("{d} is outside {min}..={max}"),
                    ));
                }
            }
            ParamType::Angle => {
                if !p.default.as_f64().is_some_and(f64::is_finite) {
                    return Err(invalid(at("default"), "must be a number (degrees)"));
                }
            }
            ParamType::Bool => {
                if !p.default.is_boolean() {
                    return Err(invalid(at("default"), "must be true or false"));
                }
            }
            ParamType::Choice => {
                if p.options.len() < 2 {
                    return Err(invalid(at("options"), "needs at least two options"));
                }
                for (j, o) in p.options.iter().enumerate() {
                    if !is_ident(&o.id) || p.options[..j].iter().any(|q| q.id == o.id) {
                        return Err(invalid(
                            format!("params[{i}].options[{j}].id"),
                            "must be a unique lowercase identifier",
                        ));
                    }
                }
                let d = p.default.as_str().unwrap_or_default();
                if !p.options.iter().any(|o| o.id == d) {
                    return Err(invalid(at("default"), "must be one of the option ids"));
                }
            }
            ParamType::Colour => {
                if parse_colour(p.default.as_str().unwrap_or_default()).is_none() {
                    return Err(invalid(at("default"), "must be `#rrggbb` or `#rrggbbaa`"));
                }
            }
            ParamType::Lut => {
                if !matches!(p.dims, Some(1 | 3)) {
                    return Err(invalid(
                        at("dims"),
                        "must be 1 (curves) or 3 (a colour cube)",
                    ));
                }
                if p.default.as_str() != Some("identity") {
                    return Err(invalid(at("default"), "must be \"identity\""));
                }
            }
            ParamType::Point => {
                let ok = p.default.as_array().is_some_and(|a| {
                    a.len() == 2 && a.iter().all(|v| v.as_f64().is_some_and(f64::is_finite))
                });
                if !ok {
                    return Err(invalid(at("default"), "must be [x, y]"));
                }
            }
        }
    }
    Ok(())
}

/// `#rrggbb` / `#rrggbbaa` to sRGB RGBA in 0..=1.
pub fn parse_colour(s: &str) -> Option<[f64; 4]> {
    let h = s.strip_prefix('#')?;
    if !(h.len() == 6 || h.len() == 8) || !h.is_ascii() {
        return None;
    }
    let byte = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
    let a = if h.len() == 8 { byte(6)? } else { 255 };
    Some([byte(0)?, byte(2)?, byte(4)?, a].map(|b| f64::from(b) / 255.0))
}

impl Param {
    /// The default as numbers in the flat value list (see [`ParamType::value_len`]); colours are sRGB 0..1, angles degrees, choices an index.
    pub fn default_values(&self) -> Vec<f64> {
        match self.ty {
            ParamType::Float | ParamType::Angle => vec![self.default.as_f64().unwrap_or(0.0)],
            ParamType::Bool => vec![f64::from(u8::from(self.default.as_bool().unwrap_or(false)))],
            ParamType::Choice => {
                let d = self.default.as_str().unwrap_or_default();
                vec![self.options.iter().position(|o| o.id == d).unwrap_or(0) as f64]
            }
            ParamType::Colour => parse_colour(self.default.as_str().unwrap_or_default())
                .unwrap_or([0.0, 0.0, 0.0, 1.0])
                .to_vec(),
            ParamType::Lut => Vec::new(),
            ParamType::Point => self
                .default
                .as_array()
                .map(|a| a.iter().map(|v| v.as_f64().unwrap_or(0.0)).collect())
                .unwrap_or_else(|| vec![0.5, 0.5]),
        }
    }
}
