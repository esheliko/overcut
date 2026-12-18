//! CapCut's transitions, effects, filters and text animations by name, matched to OverCut's closest built-in. CapCut stores only a name and
//! its own resource ids (no parameters anyone can read), so a match is by words in the name, in English and in Chinese (JianYing). The
//! OverCut side starts at its manifest defaults. `None`: nothing close enough (the report lists it as left out).

use app_model::MotionPreset;

fn has(name: &str, words: &[&str]) -> bool {
    words.iter().any(|w| name.contains(w))
}

/// The OverCut transition for a CapCut transition name (`overcut.dissolve` for anything unknown: the report marks every transition a
/// close match).
pub(crate) fn transition(name: &str) -> &'static str {
    let n = name.to_lowercase();
    let table: &[(&[&str], &str)] = &[
        (
            &[
                "black", "white", "flash", "dip", "闪黑", "闪白", "黑场", "白场",
            ],
            "overcut.dip-colour",
        ),
        (
            &["pull in", "zoom in", "推近", "拉近", "放大"],
            "overcut.zoom-in",
        ),
        (
            &["pull out", "zoom out", "拉远", "缩小"],
            "overcut.zoom-out",
        ),
        (&["glitch", "故障"], "overcut.glitch"),
        (&["pixel", "mosaic", "马赛克"], "overcut.pixelate"),
        (&["circle", "iris", "圆形"], "overcut.iris-circle"),
        (&["diamond", "菱形"], "overcut.shape-diamond"),
        (&["box", "square", "方形"], "overcut.shape-box"),
        (&["blind", "百叶"], "overcut.wipe-blinds"),
        (&["clock", "radial", "时钟"], "overcut.wipe-clock"),
        (&["split", "open", "分割", "开幕"], "overcut.wipe-split"),
        (&["whip", "swipe", "blur", "模糊", "甩"], "overcut.whip"),
        (&["spin", "rotate", "swirl", "旋转"], "overcut.spin"),
        (&["flip", "page", "cube", "翻"], "overcut.flip"),
        (
            &[
                "slide", "push", "move", "左移", "右移", "上移", "下移", "推",
            ],
            "overcut.slide",
        ),
        (&["wipe", "擦"], "overcut.wipe"),
    ];
    table
        .iter()
        .find(|(w, _)| has(&n, w))
        .map(|(_, id)| *id)
        .unwrap_or("overcut.dissolve")
}

/// The OverCut effect for a CapCut video effect name.
pub(crate) fn effect(name: &str) -> Option<&'static str> {
    let n = name.to_lowercase();
    let table: &[(&[&str], &str)] = &[
        (&["vhs", "录像"], "overcut.vhs"),
        (&["glitch", "故障"], "overcut.digital-glitch"),
        (&["shake", "抖动", "震动"], "overcut.shake"),
        (&["vignette", "暗角"], "overcut.vignette"),
        (&["grain", "noise", "颗粒", "噪"], "overcut.grain"),
        (&["old film", "film", "胶片", "老电影"], "overcut.old-film"),
        (&["strobe", "flash", "闪"], "overcut.strobe"),
        (&["leak", "漏光"], "overcut.light-leak"),
        (&["rgb", "chromatic", "色差"], "overcut.rgb-split"),
        (&["kaleido", "万花筒"], "overcut.kaleidoscope"),
        (&["mirror", "镜像"], "overcut.mirror"),
        (&["scan", "扫描"], "overcut.scanlines"),
        (&["crt", "tv", "电视"], "overcut.crt"),
        (&["glow", "bloom", "发光", "辉光"], "overcut.glow"),
        (&["mosaic", "pixel", "马赛克"], "overcut.mosaic"),
        (
            &[
                "black bar",
                "cinema",
                "letterbox",
                "widescreen",
                "电影感",
                "宽屏",
            ],
            "overcut.cinema-bars",
        ),
        (&["halftone", "comic", "漫画"], "overcut.halftone"),
        (&["ripple", "水波"], "overcut.ripple"),
        (&["wave", "波浪"], "overcut.wave"),
        (&["swirl", "漩涡"], "overcut.swirl"),
        (&["zoom", "pulse", "缩放"], "overcut.zoom-pulse"),
        (&["blur", "模糊"], "overcut.blur-gaussian"),
        (&["invert", "反色"], "overcut.invert"),
        (&["sharpen", "锐化"], "overcut.sharpen"),
        (&["static", "雪花"], "overcut.static"),
    ];
    table.iter().find(|(w, _)| has(&n, w)).map(|(_, id)| *id)
}

/// The OverCut look for a CapCut filter name.
pub(crate) fn filter(name: &str) -> Option<&'static str> {
    let n = name.to_lowercase();
    let table: &[(&[&str], &str)] = &[
        (
            &["b&w", "bw", "black", "mono", "noir", "黑白"],
            "overcut.look-noir",
        ),
        (&["sepia", "褐"], "overcut.look-sepia"),
        (&["teal", "orange", "青橙"], "overcut.look-teal-orange"),
        (
            &["golden", "sunset", "金", "日落"],
            "overcut.look-golden-hour",
        ),
        (
            &["vintage", "retro", "faded", "复古"],
            "overcut.look-faded-vintage",
        ),
        (&["film", "胶片"], "overcut.look-warm-film"),
        (&["warm", "暖"], "overcut.look-warm-film"),
        (&["cold", "cool", "冷"], "overcut.look-cold-steel"),
        (&["night", "neon", "夜"], "overcut.look-neon-night"),
        (&["matte", "哑光"], "overcut.look-matte"),
        (&["pastel", "soft", "柔"], "overcut.look-pastel-dream"),
        (&["vivid", "pop", "鲜"], "overcut.look-vivid-pop"),
        (
            &["bright", "clear", "clean", "清晰", "明亮"],
            "overcut.look-clean-bright",
        ),
        (&["green", "forest", "绿"], "overcut.look-moody-green"),
        (&["autumn", "秋"], "overcut.look-autumn"),
        (&["silver", "银"], "overcut.look-silver"),
        (&["rose", "pink", "粉"], "overcut.look-dusty-rose"),
    ];
    table.iter().find(|(w, _)| has(&n, w)).map(|(_, id)| *id)
}

/// The OverCut text animation for a CapCut text animation name (fade for anything unknown).
pub(crate) fn motion(name: &str) -> MotionPreset {
    let n = name.to_lowercase();
    if has(&n, &["typewriter", "typing", "打字"]) {
        MotionPreset::Typewriter
    } else if has(&n, &["word", "逐字"]) {
        MotionPreset::WordReveal
    } else if has(
        &n,
        &[
            "pop", "bounce", "zoom", "scale", "spring", "弹", "缩放", "放大",
        ],
    ) {
        MotionPreset::Pop
    } else if has(&n, &["slide", "rise", "up", "move", "滑", "上升", "移"]) {
        MotionPreset::SlideUp
    } else {
        MotionPreset::Fade
    }
}

/// Whether `motion` matched a word (else the fade is a stand-in).
pub(crate) fn motion_known(name: &str) -> bool {
    let n = name.to_lowercase();
    has(
        &n,
        &[
            "typewriter",
            "typing",
            "打字",
            "word",
            "逐字",
            "pop",
            "bounce",
            "zoom",
            "scale",
            "spring",
            "弹",
            "缩放",
            "放大",
            "slide",
            "rise",
            "up",
            "move",
            "滑",
            "上升",
            "移",
            "fade",
            "渐",
        ],
    )
}
