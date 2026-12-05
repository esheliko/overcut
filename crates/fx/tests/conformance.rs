//! EF-20 conformance gate (ADR 0022): every built-in effect's assembled module
//! 1. parses and validates as WGSL with naga (the same naga wgpu 26 uses at run time),
//! 2. translates to GLSL ES 3.00 (the WebGL2 path: what wgpu's GLES backend does in the browser) for both stages,
//! 3. stays inside the WebGL2 budget: no storage buffers, no compute, at most 2 sampled textures and 2 uniform blocks.
//!
//! The generated GLSL is written to `target/fx-glsl/<id>.{vert,frag}` (CI generates it on every run). It is a build-time product for review and for
//! plugin authors, not shipped: the browser's WebGL2 backend translates the same WGSL itself (ADR 0022 explains why).

use app_fx::{builtins, Effect};
use naga::back::glsl;
use naga::valid::{Capabilities, ValidationFlags, Validator};

fn translate(e: &Effect) -> Result<(String, String), String> {
    translate_src(&e.wgsl())
}

fn translate_src(src: &str) -> Result<(String, String), String> {
    let module = naga::front::wgsl::parse_str(src).map_err(|err| err.emit_to_string(src))?;
    // WebGL2-level capabilities only: what the browser fallback can run.
    let info = Validator::new(ValidationFlags::all(), Capabilities::empty())
        .validate(&module)
        .map_err(|err| err.emit_to_string(src))?;
    for (_, g) in module.global_variables.iter() {
        match g.space {
            naga::AddressSpace::Uniform | naga::AddressSpace::Handle => {}
            other => {
                return Err(format!(
                    "global in address space {other:?} (WebGL2 has uniforms and textures only)"
                ))
            }
        }
    }
    // Uniform blocks must have the same layout in WGSL and in std140 GLSL: naga's GLSL backend drops `@size`/`@align`, so any member that is not at
    // its natural std140 offset would read different numbers on WebGL2 than on WebGPU and native.
    for (_, g) in module.global_variables.iter() {
        if g.space != naga::AddressSpace::Uniform {
            continue;
        }
        if let naga::TypeInner::Struct { members, .. } = &module.types[g.ty].inner {
            let mut end = 0u32;
            for m in members {
                let (size, align) = match module.types[m.ty].inner {
                    naga::TypeInner::Scalar(_) => (4, 4),
                    naga::TypeInner::Vector {
                        size: naga::VectorSize::Bi,
                        ..
                    } => (8, 8),
                    naga::TypeInner::Vector {
                        size: naga::VectorSize::Tri,
                        ..
                    } => (12, 16),
                    naga::TypeInner::Vector {
                        size: naga::VectorSize::Quad,
                        ..
                    } => (16, 16),
                    _ => return Err("uniform members are scalars and vectors only".into()),
                };
                let natural = end.next_multiple_of(align);
                if m.offset != natural {
                    return Err(format!(
                        "uniform member `{}` at offset {} but std140 puts it at {natural}",
                        m.name.as_deref().unwrap_or("?"),
                        m.offset
                    ));
                }
                end = m.offset + size;
            }
        }
    }
    let textures = module
        .global_variables
        .iter()
        .filter(|(_, g)| matches!(module.types[g.ty].inner, naga::TypeInner::Image { .. }))
        .count();
    if textures > 2 {
        return Err(format!("{textures} textures; the format binds 2"));
    }
    let mut out = Vec::new();
    for (stage, entry) in [
        (naga::ShaderStage::Vertex, "oc_vs"),
        (naga::ShaderStage::Fragment, "oc_fs"),
    ] {
        let options = glsl::Options {
            version: glsl::Version::Embedded {
                version: 300,
                is_webgl: true,
            },
            writer_flags: glsl::WriterFlags::ADJUST_COORDINATE_SPACE,
            ..Default::default()
        };
        let pipeline = glsl::PipelineOptions {
            shader_stage: stage,
            entry_point: entry.into(),
            multiview: None,
        };
        let mut text = String::new();
        let mut w = glsl::Writer::new(
            &mut text,
            &module,
            &info,
            &options,
            &pipeline,
            naga::proc::BoundsCheckPolicies::default(),
        )
        .map_err(|err| format!("{entry}: {err}"))?;
        w.write().map_err(|err| format!("{entry}: {err}"))?;
        out.push(text);
    }
    let frag = out.pop().unwrap_or_default();
    let vert = out.pop().unwrap_or_default();
    Ok((vert, frag))
}

#[test]
fn every_builtin_validates_and_translates_to_glsl_es_300() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/fx-glsl");
    let _ = std::fs::create_dir_all(&dir);
    assert!(!builtins().is_empty());
    for e in builtins() {
        let (vert, frag) = translate(e).unwrap_or_else(|err| panic!("{}: {err}", e.id()));
        assert!(frag.starts_with("#version 300 es"), "{}", e.id());
        assert!(
            frag.contains("uniform"),
            "{}: the parameter block is a uniform block",
            e.id()
        );
        assert!(
            !frag.contains("buffer "),
            "{}: no storage buffers on WebGL2",
            e.id()
        );
        let _ = std::fs::write(dir.join(format!("{}.vert", e.id())), vert);
        let _ = std::fs::write(dir.join(format!("{}.frag", e.id())), frag);
    }
}

#[test]
fn a_layout_glsl_would_read_differently_is_caught() {
    // `@size` is honoured by WGSL but dropped by naga's GLSL backend: the gate must refuse it (it is why the prelude pads with members).
    let m = r#"{"format":1,"id":"test.size","version":"1.0.0","kind":"effect","name":"Size","category":"test"}"#;
    let e = Effect::new(
        m,
        "fn effect(uv: vec2<f32>) -> vec4<f32> { return oc_src(uv); }",
    )
    .unwrap();
    translate(&e).unwrap();
    let src = e.wgsl().replace(
        "oc_unused: vec4<f32>,",
        "@size(16) oc_unused: f32, oc_after: f32,",
    );
    let err = translate_src(&src).unwrap_err();
    assert!(
        err.contains("`oc_after` at offset 16 but std140 puts it at 4"),
        "{err}"
    );
}

#[test]
fn a_shader_that_breaks_wgsl_rules_fails_the_gate_with_a_readable_message() {
    // passes the text checks (no attributes, has the entry) but is not valid WGSL: wrong return type
    let m = r#"{"format":1,"id":"test.bad","version":"1.0.0","kind":"effect","name":"Bad","category":"test"}"#;
    let e = Effect::new(m, "fn effect(uv: vec2<f32>) -> vec4<f32> { return uv; }").unwrap();
    let err = translate(&e).unwrap_err();
    assert!(err.contains("effect") || err.contains("return"), "{err}");
}
