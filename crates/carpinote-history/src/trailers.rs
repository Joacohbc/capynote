//! Commit message cleanup and git-style trailers (`Asset: <chip id>`).
//!
//! Trailers are the last paragraph of a commit message: one `Token: value` line per trailer,
//! optionally folded with continuation lines that start with a space. The subject/body before it
//! keeps the same control-character cleanup capy applies to checkpoint messages.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Trailer {
    pub key: String,
    pub value: String,
}

fn is_trailer_key(key: &str) -> bool {
    let mut chars = key.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !first.is_ascii_alphanumeric() {
        return false;
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn split_literal(line: &str) -> Option<(&str, &str)> {
    let (key, rest) = line.split_once(':')?;
    if !is_trailer_key(key) {
        return None;
    }
    let value = rest.strip_prefix(' ').unwrap_or(rest);
    Some((key, value))
}

fn is_continuation(line: &str) -> bool {
    line.starts_with(' ') || line.starts_with('\t')
}

/// Splits a commit message into its visible text and its trailing trailer block.
pub fn parse_trailers(message: &str) -> (String, Vec<Trailer>) {
    let without_trailing = message.trim_end_matches(['\n', '\r']);
    if without_trailing.is_empty() {
        return (String::new(), Vec::new());
    }
    let lines: Vec<&str> = without_trailing
        .split('\n')
        .map(|line| line.trim_end_matches('\r'))
        .collect();
    let Some(mut block_start) = lines.iter().rposition(|line| !line.is_empty()) else {
        return (String::new(), Vec::new());
    };
    let block_end = block_start + 1;
    while block_start > 0 {
        let previous = lines[block_start - 1];
        if split_literal(previous).is_some() || is_continuation(previous) {
            block_start -= 1;
            continue;
        }
        break;
    }
    if block_start == 0 || !lines[block_start - 1].is_empty() {
        return (without_trailing.to_string(), Vec::new());
    }
    let mut trailers: Vec<Trailer> = Vec::new();
    let mut valid = true;
    for line in &lines[block_start..block_end] {
        if is_continuation(line) {
            let Some(last) = trailers.last_mut() else {
                valid = false;
                break;
            };
            let continuation = line.trim_start_matches([' ', '\t']);
            if !continuation.is_empty() {
                last.value.push('\n');
                last.value.push_str(continuation);
            }
            continue;
        }
        let Some((key, value)) = split_literal(line) else {
            valid = false;
            break;
        };
        trailers.push(Trailer {
            key: key.to_string(),
            value: value.to_string(),
        });
    }
    if !valid || trailers.is_empty() {
        return (without_trailing.to_string(), Vec::new());
    }
    let visible = lines[..block_start - 1].join("\n");
    (visible.trim_end_matches(['\n', '\r']).to_string(), trailers)
}

/// Formats trailers as git trailer lines (without a trailing newline).
pub fn format_trailers(trailers: &[Trailer]) -> String {
    let mut out = String::new();
    for (index, trailer) in trailers.iter().enumerate() {
        if index > 0 {
            out.push('\n');
        }
        out.push_str(&trailer.key);
        out.push_str(": ");
        let mut parts = trailer.value.split('\n');
        if let Some(first) = parts.next() {
            out.push_str(first);
        }
        for continuation in parts {
            out.push_str("\n ");
            out.push_str(continuation);
        }
    }
    out
}

fn sanitize_trailers(trailers: &[Trailer]) -> Vec<Trailer> {
    let mut out = Vec::new();
    for trailer in trailers {
        let key = trailer.key.trim();
        if !is_trailer_key(key) {
            continue;
        }
        let value: String = trailer
            .value
            .chars()
            .filter(|c| !c.is_control() || *c == '\n')
            .take(500)
            .collect();
        let value = value.trim();
        if value.is_empty() {
            continue;
        }
        out.push(Trailer {
            key: key.to_string(),
            value: value.to_string(),
        });
    }
    out
}

/// The same cleanup capy applies to a checkpoint message: drop control characters, keep at most
/// 80 characters, trim, and fall back to `Edit` when empty.
pub(crate) fn clean_subject(message: &str) -> String {
    let clean: String = message
        .chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect();
    let trimmed = clean.trim();
    if trimmed.is_empty() {
        "Edit".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Builds the commit message from a free-form checkpoint message (cleaned exactly like capy) plus
/// structured trailers. The user message is never parsed for trailer-looking lines: trailers
/// only come from structured input.
pub(crate) fn build_checkpoint_message(input: &str, trailers: &[Trailer]) -> String {
    let subject = clean_subject(input);
    let trailers = sanitize_trailers(trailers);
    if trailers.is_empty() {
        format!("{subject}\n")
    } else {
        format!("{subject}\n\n{}\n", format_trailers(&trailers))
    }
}

/// Public helper mirroring [`build_checkpoint_message`] for callers that build messages directly.
pub fn format_message(subject: &str, trailers: &[Trailer]) -> String {
    let subject = clean_subject(subject);
    let trailers = sanitize_trailers(trailers);
    if trailers.is_empty() {
        format!("{subject}\n")
    } else {
        format!("{subject}\n\n{}\n", format_trailers(&trailers))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_formats_trailers_at_the_end_of_a_message() {
        let message = "Editar imagen #3\n\nAsset: chip-7\n\n";
        let (visible, trailers) = parse_trailers(message);
        assert_eq!(visible, "Editar imagen #3");
        assert_eq!(
            trailers,
            vec![Trailer {
                key: "Asset".into(),
                value: "chip-7".into()
            }]
        );
        assert_eq!(format_trailers(&trailers), "Asset: chip-7");
        assert_eq!(
            format_message("Editar imagen #3", &trailers),
            "Editar imagen #3\n\nAsset: chip-7\n"
        );
    }

    #[test]
    fn plain_messages_follow_capy_cleanup() {
        assert_eq!(
            build_checkpoint_message("  Editar\tnota\n", &[]),
            "Editarnota\n"
        );
        assert_eq!(build_checkpoint_message("", &[]), "Edit\n");
        let long = "x".repeat(200);
        assert_eq!(
            build_checkpoint_message(&long, &[]),
            format!("{}\n", "x".repeat(80))
        );
    }

    #[test]
    fn multi_line_user_messages_are_cleaned_like_capy_without_parsing_trailers() {
        assert_eq!(
            build_checkpoint_message("Subject\n\nAsset: chip-7", &[]),
            "SubjectAsset: chip-7\n"
        );
        let structured = vec![Trailer {
            key: "Asset".into(),
            value: "chip-7".into(),
        }];
        assert_eq!(
            build_checkpoint_message("Editar imagen #3", &structured),
            "Editar imagen #3\n\nAsset: chip-7\n"
        );
    }

    #[test]
    fn keeps_folded_values_and_ignores_invalid_trailer_blocks() {
        let (visible, trailers) = parse_trailers("Subject\n\nAsset: chip-1\n  extra\nOther: v");
        assert_eq!(visible, "Subject");
        assert_eq!(trailers.len(), 2);
        assert_eq!(trailers[0].value, "chip-1\nextra");
        assert_eq!(trailers[1].value, "v");
        assert_eq!(
            format_trailers(&trailers),
            "Asset: chip-1\n extra\nOther: v"
        );

        let (visible, trailers) = parse_trailers("line one\nline two");
        assert_eq!(visible, "line one\nline two");
        assert!(trailers.is_empty());
    }
}
