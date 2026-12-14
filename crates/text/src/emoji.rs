//! Which characters draw with the colour emoji font (lane AN, M5 wave 8): pictographs that are emoji by default, symbols the next
//! character asks to show as emoji (U+FE0F), keycaps, and what joins them into one emoji (ZWJ sequences, skin tones, flag tags).

/// `c` starts an emoji, given the character after it.
pub(crate) fn starts(c: char, next: Option<char>) -> bool {
    let asked = matches!(next, Some('\u{FE0F}' | '\u{20E3}'));
    match c as u32 {
        // Pictographs, emoticons, transport, flags (regional indicators), skin tones, supplemental symbols.
        0x1F000..=0x1FAFF => true,
        // Symbols that are text by default unless asked for as emoji ("❤️", "☀️"), apart from those that are emoji by default.
        0x00A9
        | 0x00AE
        | 0x203C
        | 0x2049
        | 0x2122
        | 0x2139
        | 0x2194..=0x21AA
        | 0x231A..=0x23FF
        | 0x24C2
        | 0x25AA..=0x25FE
        | 0x2600..=0x27BF
        | 0x2934
        | 0x2935
        | 0x2B05..=0x2B55
        | 0x3030
        | 0x303D
        | 0x3297
        | 0x3299 => asked || default_emoji(c as u32),
        // Keycaps: "1️⃣", "#️⃣".
        0x30..=0x39 | 0x23 | 0x2A => next == Some('\u{20E3}') || next == Some('\u{FE0F}'),
        _ => false,
    }
}

/// `c` belongs to the emoji before it: zero-width joiner, emoji presentation selector, keycap mark, flag tags.
pub(crate) fn joins(c: char) -> bool {
    matches!(c as u32, 0x200D | 0xFE0F | 0x20E3 | 0xE0020..=0xE007F)
}

/// Symbols below U+1F000 that show as emoji without U+FE0F (Unicode `Emoji_Presentation=Yes`).
fn default_emoji(u: u32) -> bool {
    matches!(
        u,
        0x231A..=0x231B
            | 0x23E9..=0x23EC
            | 0x23F0
            | 0x23F3
            | 0x25FD..=0x25FE
            | 0x2614..=0x2615
            | 0x2648..=0x2653
            | 0x267F
            | 0x2693
            | 0x26A1
            | 0x26AA..=0x26AB
            | 0x26BD..=0x26BE
            | 0x26C4..=0x26C5
            | 0x26CE
            | 0x26D4
            | 0x26EA
            | 0x26F2..=0x26F3
            | 0x26F5
            | 0x26FA
            | 0x26FD
            | 0x2705
            | 0x270A..=0x270B
            | 0x2728
            | 0x274C
            | 0x274E
            | 0x2753..=0x2755
            | 0x2757
            | 0x2795..=0x2797
            | 0x27B0
            | 0x27BF
            | 0x2B1B..=0x2B1C
            | 0x2B50
            | 0x2B55
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pictographs_are_emoji_and_symbols_only_when_asked() {
        assert!(starts('🎂', None));
        assert!(starts('😀', Some(' ')));
        assert!(starts('🇮', Some('🇱')));
        assert!(starts('⭐', None), "emoji by default");
        assert!(!starts('❤', None), "text by default");
        assert!(starts('❤', Some('\u{FE0F}')));
        assert!(starts('1', Some('\u{FE0F}')) && starts('#', Some('\u{20E3}')));
        assert!(!starts('1', Some('2')) && !starts('a', None) && !starts('ש', None));
        assert!(joins('\u{200D}') && joins('\u{FE0F}') && !joins(' '));
    }
}
