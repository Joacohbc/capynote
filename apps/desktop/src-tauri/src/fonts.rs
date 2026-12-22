//! Names of the fonts installed on this computer, to suggest them in Preferences.

use std::collections::BTreeSet;

/// Sorted family names; it reads the header of every font file, so it must not run on the UI thread.
pub fn installed_families() -> Vec<String> {
    let mut database = fontdb::Database::new();
    database.load_system_fonts();
    family_names(&database)
}

/// The first family of a face is its English name; the others are translations of the same font.
fn family_names(database: &fontdb::Database) -> Vec<String> {
    let names: BTreeSet<&str> = database
        .faces()
        .filter_map(|face| face.families.first())
        .map(|(name, _)| name.as_str())
        .collect();
    names.into_iter().map(str::to_owned).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use fontdb::{FaceInfo, Language, Source, Stretch, Style, Weight, ID};
    use std::sync::Arc;

    fn face(families: &[(&str, Language)], weight: Weight) -> FaceInfo {
        FaceInfo {
            id: ID::dummy(),
            source: Source::Binary(Arc::new(Vec::<u8>::new())),
            index: 0,
            families: families
                .iter()
                .map(|(name, language)| (name.to_string(), *language))
                .collect(),
            post_script_name: String::new(),
            style: Style::Normal,
            weight,
            stretch: Stretch::Normal,
            monospaced: false,
        }
    }

    #[test]
    fn lists_each_family_once_and_sorted() {
        let english = Language::English_UnitedStates;
        let mut database = fontdb::Database::new();
        for info in [
            face(&[("Noto Sans", english)], Weight::NORMAL),
            face(&[("Noto Sans", english)], Weight::BOLD),
            face(
                &[("Inter", english), ("Otro nombre", Language::Unknown)],
                Weight::NORMAL,
            ),
            face(&[], Weight::NORMAL),
        ] {
            database.push_face_info(info);
        }
        assert_eq!(family_names(&database), ["Inter", "Noto Sans"]);
    }
}
