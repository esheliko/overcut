//! Shapes, lines, arrows and SVG graphics (M3 T3-02, TX-07, schema 16, `docs/features/shapes.md`).
//!
//! A graphic is a clip on a text track whose `TextContent` carries a `shape` (and no words): it is placed, keyframed, faded, split and
//! exported exactly like a title, and `app-text` draws it into the same kind of RGBA bitmap. Sizes are fractions of the canvas height, so a
//! graphic is resolution independent and a circle stays round on any canvas shape.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// The SVG source a graphic may carry, at most (characters of UTF-8 text).
pub const MAX_SVG_BYTES: usize = 512 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ShapeKind {
    Rect,
    RoundedRect,
    Ellipse,
    /// A straight line `width` long, left to right (rotate it with the transform); drawn with the stroke.
    Line,
    /// A line with a head at its right end.
    Arrow,
    /// A static SVG picture (`Shape::svg`), fitted inside `width` x `height`.
    Svg,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct ShapeStroke {
    pub colour: [u8; 3],
    /// Fraction of the canvas height, `0..=0.2`; centred on the edge.
    pub width: f64,
}

/// What a graphic draws. `fill` / `stroke` absent = none.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Shape {
    pub kind: ShapeKind,
    /// Box width in canvas heights (`0.002..=4`); a line's length.
    pub width: f64,
    /// Box height in canvas heights (`0.002..=4`); not used by lines and arrows.
    pub height: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<[u8; 3]>,
    /// `0..=1`.
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub fill_opacity: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<ShapeStroke>,
    /// A rounded rectangle's corner radius as a fraction of its shorter side, `0..=0.5`.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub corner: f64,
    /// The SVG document of an `svg` graphic: passed `check_svg` (no scripts, no external references, nothing that cannot be drawn safely).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub svg: Option<String>,
}

fn one() -> f64 {
    1.0
}
fn is_one(v: &f64) -> bool {
    *v == 1.0
}
fn is_zero(v: &f64) -> bool {
    *v == 0.0
}

impl Shape {
    /// Every number finite and in range; lines and arrows have a stroke; an SVG graphic has a safe document, the others none.
    pub fn validate(&self) -> Result<(), &'static str> {
        let within = |v: f64, lo: f64, hi: f64| v.is_finite() && v >= lo && v <= hi;
        if !within(self.width, 0.002, 4.0) || !within(self.height, 0.002, 4.0) {
            return Err("shape size is out of range");
        }
        if !within(self.fill_opacity, 0.0, 1.0) || !within(self.corner, 0.0, 0.5) {
            return Err("shape fill or corner is out of range");
        }
        if let Some(s) = self.stroke {
            if !within(s.width, 0.0, 0.2) {
                return Err("shape outline width is out of range");
            }
        }
        match self.kind {
            ShapeKind::Line | ShapeKind::Arrow if self.stroke.is_none_or(|s| s.width <= 0.0) => {
                Err("a line needs a stroke width")
            }
            ShapeKind::Svg => check_svg(
                self.svg
                    .as_deref()
                    .ok_or("an SVG graphic needs its document")?,
            ),
            _ if self.svg.is_some() => Err("only an SVG graphic carries a document"),
            _ => Ok(()),
        }
    }
}

/// Elements an SVG graphic may use: shapes, groups, reuse inside the file, paint servers, clipping, masks and filters (not `feImage`).
const ALLOWED: &[&str] = &[
    "svg",
    "g",
    "defs",
    "symbol",
    "use",
    "path",
    "rect",
    "circle",
    "ellipse",
    "line",
    "polyline",
    "polygon",
    "linearGradient",
    "radialGradient",
    "stop",
    "clipPath",
    "mask",
    "pattern",
    "marker",
    "title",
    "desc",
    "metadata",
    "style",
    "switch",
    "filter",
    "feGaussianBlur",
    "feOffset",
    "feBlend",
    "feColorMatrix",
    "feComposite",
    "feFlood",
    "feMerge",
    "feMergeNode",
    "feMorphology",
    "feDropShadow",
    "feComponentTransfer",
    "feFuncR",
    "feFuncG",
    "feFuncB",
    "feFuncA",
];

const SVG_NS: &str = "http://www.w3.org/2000/svg";

/// `true` when a CSS or attribute value points outside the document (`url(...)` that is not `url(#id)`, `@import`, `expression(`).
fn external_ref(v: &str) -> bool {
    let low = v.to_ascii_lowercase();
    if low.contains("@import") || low.contains("expression(") || low.contains("javascript:") {
        return true;
    }
    let mut rest = low.as_str();
    while let Some(i) = rest.find("url(") {
        let after = rest[i + 4..].trim_start().trim_start_matches(['"', '\'']);
        if !after.starts_with('#') {
            return true;
        }
        rest = &rest[i + 4..];
    }
    false
}

/// The SVG sanitiser: accepts a static picture made of the elements above, and refuses (with the reason a person is shown) scripts, event
/// handlers, embedded HTML (`foreignObject`), links or references to anything outside the file, embedded or external images, animation,
/// text (no fonts are carried: convert text to paths), DOCTYPEs and entities, and anything that is not well-formed SVG.
pub fn check_svg(src: &str) -> Result<(), &'static str> {
    if src.len() > MAX_SVG_BYTES {
        return Err("the SVG is larger than 512 KB");
    }
    let low = src.to_ascii_lowercase();
    if low.contains("<!doctype") || low.contains("<!entity") {
        return Err("the SVG declares a DOCTYPE or entities");
    }
    let doc = roxmltree::Document::parse(src).map_err(|_| "the file is not well-formed SVG")?;
    let root = doc.root_element();
    if root.tag_name().name() != "svg" || root.tag_name().namespace().is_some_and(|n| n != SVG_NS) {
        return Err("the file is not an SVG picture");
    }
    for node in root.descendants().filter(|n| n.is_element()) {
        let name = node.tag_name().name();
        let foreign = node.tag_name().namespace().is_some_and(|n| n != SVG_NS);
        let in_metadata = node
            .ancestors()
            .skip(1)
            .any(|a| a.tag_name().name() == "metadata");
        match name.to_ascii_lowercase().as_str() {
            "script" | "handler" | "listener" => return Err("the SVG contains a script"),
            "foreignobject" | "iframe" | "object" | "embed" | "html" | "body" => {
                return Err("the SVG embeds HTML or other documents")
            }
            "image" | "feimage" | "video" | "audio" => {
                return Err("the SVG embeds or links an image or media file")
            }
            "a" => return Err("the SVG contains a link"),
            "animate" | "animatemotion" | "animatetransform" | "set" | "animatecolor"
            | "discard" => return Err("the SVG is animated"),
            "text" | "tspan" | "textpath" => {
                return Err("the SVG contains text: convert the text to paths")
            }
            _ => {}
        }
        // Editor data in other namespaces (Inkscape, Sketch) and RDF inside <metadata> is not drawn: allowed, still checked for the above.
        if !foreign && !in_metadata && !ALLOWED.contains(&name) {
            return Err("the SVG uses an element OverCut cannot draw");
        }
        for a in node.attributes() {
            let an = a.name().to_ascii_lowercase();
            if an.starts_with("on") {
                return Err("the SVG contains a script");
            }
            if an == "href" && !a.value().trim_start().starts_with('#') {
                return Err("the SVG links to another file");
            }
            if external_ref(a.value()) {
                return Err("the SVG refers to another file");
            }
        }
        if name == "style" && node.children().any(|c| c.text().is_some_and(external_ref)) {
            return Err("the SVG refers to another file");
        }
    }
    Ok(())
}

/// The picture's width / height from the root `viewBox` (else `width` / `height` in plain numbers or px), 1 when unknown.
pub fn svg_aspect(src: &str) -> f64 {
    let Ok(doc) = roxmltree::Document::parse(src) else {
        return 1.0;
    };
    let root = doc.root_element();
    let num = |v: &str| {
        v.trim()
            .trim_end_matches("px")
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|x| x.is_finite() && *x > 0.0)
    };
    if let Some(vb) = root.attribute("viewBox") {
        let p: Vec<f64> = vb
            .split([' ', ','])
            .filter(|s| !s.is_empty())
            .filter_map(|s| s.parse().ok())
            .collect();
        if p.len() == 4 && p[2] > 0.0 && p[3] > 0.0 {
            return p[2] / p[3];
        }
    }
    match (
        root.attribute("width").and_then(num),
        root.attribute("height").and_then(num),
    ) {
        (Some(w), Some(h)) => w / h,
        _ => 1.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect() -> Shape {
        Shape {
            kind: ShapeKind::Rect,
            width: 0.4,
            height: 0.2,
            fill: Some([255, 0, 0]),
            fill_opacity: 1.0,
            stroke: None,
            corner: 0.0,
            svg: None,
        }
    }
    const OK: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><rect width="200" height="100" fill="url(#g)"/><use href="#x"/><circle id="x" cx="50" cy="50" r="40" style="fill:url( '#g' )"/></svg>"##;

    #[test]
    fn shapes_validate_their_ranges() {
        assert_eq!(rect().validate(), Ok(()));
        assert!(Shape {
            width: 0.0,
            ..rect()
        }
        .validate()
        .is_err());
        assert!(Shape {
            height: f64::NAN,
            ..rect()
        }
        .validate()
        .is_err());
        assert!(Shape {
            corner: 0.6,
            ..rect()
        }
        .validate()
        .is_err());
        assert!(Shape {
            fill_opacity: 1.5,
            ..rect()
        }
        .validate()
        .is_err());
        assert!(Shape {
            stroke: Some(ShapeStroke {
                colour: [0; 3],
                width: 0.3
            }),
            ..rect()
        }
        .validate()
        .is_err());
        assert!(
            Shape {
                kind: ShapeKind::Line,
                ..rect()
            }
            .validate()
            .is_err(),
            "a line without a stroke"
        );
        let line = Shape {
            kind: ShapeKind::Arrow,
            stroke: Some(ShapeStroke {
                colour: [0; 3],
                width: 0.01,
            }),
            ..rect()
        };
        assert_eq!(line.validate(), Ok(()));
        assert!(
            Shape {
                svg: Some(OK.into()),
                ..rect()
            }
            .validate()
            .is_err(),
            "only svg graphics carry a document"
        );
        assert!(Shape {
            kind: ShapeKind::Svg,
            ..rect()
        }
        .validate()
        .is_err());
        assert_eq!(
            Shape {
                kind: ShapeKind::Svg,
                svg: Some(OK.into()),
                ..rect()
            }
            .validate(),
            Ok(())
        );
    }

    #[test]
    fn json_is_small_and_round_trips() {
        let s = rect();
        let json = serde_json::to_string(&s).unwrap();
        assert_eq!(
            json,
            r#"{"kind":"rect","width":0.4,"height":0.2,"fill":[255,0,0]}"#
        );
        assert_eq!(serde_json::from_str::<Shape>(&json).unwrap(), s);
        let r: Shape =
            serde_json::from_str(r#"{"kind":"rounded_rect","width":1,"height":1,"corner":0.25}"#)
                .unwrap();
        assert_eq!(
            (r.kind, r.fill_opacity, r.corner),
            (ShapeKind::RoundedRect, 1.0, 0.25)
        );
    }

    #[test]
    fn the_sanitiser_accepts_static_pictures() {
        assert_eq!(check_svg(OK), Ok(()));
        let inkscape = r##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" width="10" height="20"><sodipodi:namedview/><metadata><rdf:RDF/></metadata><path d="M0 0L10 20Z"/></svg>"##;
        assert_eq!(check_svg(inkscape), Ok(()));
        assert_eq!(svg_aspect(OK), 2.0);
        assert_eq!(svg_aspect(inkscape), 0.5);
        assert_eq!(svg_aspect("<svg/>"), 1.0);
    }

    #[test]
    fn the_sanitiser_rejects_scripts_foreign_objects_and_external_references() {
        let svg = |body: &str| {
            format!(
                r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">{body}</svg>"#
            )
        };
        let cases = [
            (svg("<script>alert(1)</script>"), "script"),
            (svg(r#"<rect onclick="alert(1)" width="1" height="1"/>"#), "script"),
            (r#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>"#.to_string(), "script"),
            (svg(r#"<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>"#), "HTML"),
            (svg(r#"<use xlink:href="https://example.com/a.svg#x"/>"#), "another file"),
            (svg(r#"<use href="other.svg#x"/>"#), "another file"),
            (svg(r#"<image href="data:image/png;base64,AAAA"/>"#), "image"),
            (svg(r#"<rect fill="url(https://example.com/p.svg#g)" width="1" height="1"/>"#), "another file"),
            (svg(r#"<rect style="fill:url('http://x/y')" width="1" height="1"/>"#), "another file"),
            (svg(r#"<style>@import url(http://x/y.css);</style>"#), "another file"),
            (svg(r#"<a href="https://example.com"><rect width="1" height="1"/></a>"#), "link"),
            (svg(r#"<rect width="1" height="1"><animate attributeName="x" to="5"/></rect>"#), "animated"),
            (svg("<text>Hi</text>"), "text"),
            (svg("<blink/>"), "cannot draw"),
            (svg(r#"<metadata><script>alert(1)</script></metadata>"#), "script"),
            (r#"<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>"#.to_string(), "DOCTYPE"),
            ("<svg".to_string(), "well-formed"),
            ("<html/>".to_string(), "not an SVG"),
            ("x".repeat(MAX_SVG_BYTES + 1), "512 KB"),
        ];
        for (src, why) in cases {
            let err = check_svg(&src).expect_err(&src[..src.len().min(120)]);
            assert!(err.contains(why), "{src:.120}: {err}");
        }
    }
}
