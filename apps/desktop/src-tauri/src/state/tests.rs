use super::*;
use carpinote_history::CheckpointFiles;
use std::sync::atomic::{AtomicU64, AtomicUsize};

fn fixture(name: &str) -> PathBuf {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../crates/carpinote-core/tests/fixtures")
        .join(name);
    fs::canonicalize(path).unwrap()
}

fn temp_root(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "carpinote-desktop-state-{label}-{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn permissive_state(root: &Path) -> AppState {
    let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024, 1024 * 1024 * 1024 * 1024));
    let memory = || Ok((16 * 1024 * 1024 * 1024, 12 * 1024 * 1024 * 1024));
    AppState::with_probes(root.to_path_buf(), space, memory, || 1_700_000_000_000)
}

fn copy_fixture(name: &str, dir: &Path, file_name: &str) -> PathBuf {
    let bytes = fs::read(fixture(name)).unwrap();
    let dest = dir.join(file_name);
    fs::write(&dest, bytes).unwrap();
    dest
}

#[test]
fn open_extracts_fixture_assets_and_imports_history_bundle() {
    let root = temp_root("open");
    let state = permissive_state(&root);
    let opened = state
        .open_document(fixture("v3-history/expected.capynote").to_str().unwrap())
        .unwrap();
    assert!(opened.history_error.is_none());
    let status = state.history_status(&opened.token).unwrap();
    assert_eq!(status.total, 2);
    let bytes = state.document_bytes(&opened.token).unwrap();
    assert_eq!(
        bytes,
        fs::read(fixture("v3-history/expected.capynote")).unwrap()
    );
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn saves_an_exported_zip_without_replacing_an_unconfirmed_file() {
    let root = temp_root("save-export");
    let state = permissive_state(&root);
    fs::create_dir_all(&root).unwrap();
    let path = root.join("nota.zip");
    assert_eq!(
        state.save_export(root.join("nota"), b"one").unwrap(),
        path.to_string_lossy()
    );
    assert!(state.save_export(root.join("nota"), b"two").is_err());
    assert_eq!(fs::read(&path).unwrap(), b"one");
    state.save_export(path.clone(), b"two").unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"two");
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn exports_a_note_that_was_never_saved() {
    let root = temp_root("export");
    let state = permissive_state(&root);
    let token = state.new_document().unwrap().token;
    let staged = state.stage_asset(&token, "foto.png", b"png").unwrap();
    let request = |staged_name: &str| ExportRequest {
        name: "sin-titulo".into(),
        markdown: "![foto](x/01-foto.png)".into(),
        asset_prefix: "x/".into(),
        assets: vec![crate::export::ExportAsset {
            staged_name: staged_name.into(),
            export_name: "01-foto.png".into(),
        }],
    };
    let exported = state
        .export_note(&token, &request(&staged.staged_name))
        .unwrap();
    let folder = PathBuf::from(&exported.folder);
    assert_eq!(folder.parent(), Some(root.join("config/exports").as_path()));
    assert_eq!(fs::read(folder.join("assets/01-foto.png")).unwrap(), b"png");
    assert!(state.export_note(&token, &request("../secret")).is_err());
    assert!(state.export_note(&token, &request("missing.png")).is_err());
    assert!(state
        .export_note("other", &request(&staged.staged_name))
        .is_err());
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn open_extracts_assets_to_staging() {
    let root = temp_root("open-assets");
    let state = permissive_state(&root);
    let fixture_path = fixture("v3-images/expected.capynote");
    let fixture_bytes = fs::read(&fixture_path).unwrap();
    let core_opened = carpinote_core::open(&fixture_bytes).unwrap();
    let staged_name = archive_staged_name(core_opened.assets[0].entry_index, "01-foto.png");
    let opened = state.open_document(fixture_path.to_str().unwrap()).unwrap();
    let png = state
        .read_staged_asset(&opened.token, &staged_name)
        .unwrap();
    assert_eq!(
        png,
        fs::read(fixture("v3-images/files/01-foto.png")).unwrap()
    );
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn invalid_history_bundle_is_preserved_on_export_and_blocks_checkpoints() {
    let root = temp_root("bad-bundle");
    let state = permissive_state(&root);
    let bundle = b"not a git bundle".to_vec();
    let input = carpinote_core::PackInput {
        markdown: "# Rota\n".into(),
        doc_json: r#"{"version":3,"title":"Rota","blocks":[]}"#.into(),
        meta: "{}".into(),
        title: "Rota".into(),
        assets: vec![],
        bundle: Some(bundle.clone()),
        source_version: 3,
    };
    let bytes = carpinote_core::pack(input, 1_700_000_000_000).unwrap();
    let note = root.join("rota.carpi");
    fs::write(&note, bytes).unwrap();
    let opened = state.open_document(note.to_str().unwrap()).unwrap();
    assert!(opened.history_error.is_some());
    assert!(state.history_status(&opened.token).is_err());
    assert_eq!(state.history_export(&opened.token).unwrap(), bundle);
    let checkpoint = state.history_checkpoint(
        &opened.token,
        CheckpointInput {
            message: "x".into(),
            markdown: "x".into(),
            doc_json: "{}".into(),
            title: "x".into(),
            ..Default::default()
        },
    );
    assert!(checkpoint.is_err());
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn history_checkpoint_and_jump_use_staged_assets() {
    let root = temp_root("history");
    let state = permissive_state(&root);
    let doc = state.new_document().unwrap();
    let staged = state
        .stage_asset(&doc.token, "01-foto.png", b"png-bytes")
        .unwrap();
    assert_eq!(
        state
            .read_staged_asset(&doc.token, &staged.staged_name)
            .unwrap(),
        b"png-bytes"
    );
    let status = state
        .history_checkpoint(
            &doc.token,
            CheckpointInput {
                trailers: vec![Trailer {
                    key: "Asset".into(),
                    value: "c1".into(),
                }],
                message: "Primera".into(),
                clock_ms: Some(1_700_000_000_000),
                markdown: "# Uno\n".into(),
                doc_json: r#"{"version":3,"title":"Uno","blocks":[]}"#.into(),
                title: "Uno".into(),
                assets: vec![CheckpointAssetInput {
                    name: "01-foto.png".into(),
                    staged_name: Some(staged.staged_name.clone()),
                }],
            },
        )
        .unwrap();
    assert_eq!(status.total, 1);
    let first = status.commits[0].id.clone();
    assert_eq!(status.commits[0].trailers[0].value, "c1");
    assert_eq!(status.commits[0].message, "Primera");
    let second = state
        .history_checkpoint(
            &doc.token,
            CheckpointInput {
                message: "Segunda".into(),
                clock_ms: Some(1_700_000_002_000),
                markdown: "# Dos\n".into(),
                doc_json: r#"{"version":3,"title":"Dos","blocks":[]}"#.into(),
                title: "Dos".into(),
                assets: vec![],
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(second.total, 2);
    let old_doc = state.history_read_doc(&doc.token, &first).unwrap().unwrap();
    assert!(old_doc.contains("Uno"));
    let old = state
        .history_stage_assets(&doc.token, &first, &["01-foto.png".into()])
        .unwrap();
    assert_ne!(old[0].staged_name, staged.staged_name);
    assert_eq!(
        state
            .read_staged_asset(&doc.token, &old[0].staged_name)
            .unwrap(),
        b"png-bytes"
    );
    assert!(state
        .history_stage_assets(&doc.token, &first, &["../fuera.png".into()])
        .is_err());
    assert_eq!(
        state.history_status(&doc.token).unwrap().current,
        second.current
    );
    let jumped = state.history_jump(&doc.token, &first).unwrap();
    assert_eq!(jumped.markdown, "# Uno\n");
    assert_eq!(jumped.title, "Uno");
    assert_eq!(
        jumped.doc_json.as_deref(),
        Some(r#"{"version":3,"title":"Uno","blocks":[]}"#)
    );
    assert_eq!(jumped.assets.len(), 1);
    assert_eq!(
        state
            .read_staged_asset(&doc.token, &jumped.assets[0].staged_name)
            .unwrap(),
        b"png-bytes"
    );
    let after_jump = state.history_status(&doc.token).unwrap();
    assert_eq!(after_jump.current.as_deref(), Some(first.as_str()));
    assert_eq!(
        after_jump.redo.as_deref(),
        Some(second.commits[0].id.as_str())
    );
    let bundle = state.history_export(&doc.token).unwrap();
    let imported = history::import_bundle(&bundle, u64::MAX).unwrap();
    assert_eq!(history::status(&imported).total, 2);
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn checkpoint_asset_input_accepts_descriptors_without_bytes() {
    let input: CheckpointInput = serde_json::from_value(serde_json::json!({
        "message": "Editar",
        "clockMs": 1_700_000_000_000u64,
        "markdown": "Dos imágenes:\n",
        "docJson": r#"{"version":3,"title":"Imágenes","blocks":[]}"#,
        "title": "Imágenes",
        "assets": [{ "name": "01-foto.png" }]
    }))
    .unwrap();
    assert_eq!(input.assets.len(), 1);
    assert_eq!(input.assets[0].name, "01-foto.png");
    assert_eq!(input.assets[0].staged_name, None);

    let root = temp_root("checkpoint-descriptor");
    let state = permissive_state(&root);
    let fixture_path = fixture("v3-images/expected.capynote");
    let fixture_bytes = fs::read(&fixture_path).unwrap();
    let core_opened = carpinote_core::open(&fixture_bytes).unwrap();
    let mut input = input;
    input.assets[0].staged_name = Some(archive_staged_name(
        core_opened.assets[0].entry_index,
        "01-foto.png",
    ));
    let opened = state.open_document(fixture_path.to_str().unwrap()).unwrap();
    let status = state.history_checkpoint(&opened.token, input).unwrap();
    assert_eq!(status.total, 1);
    let first = status.commits[0].id.clone();
    let jumped = state.history_jump(&opened.token, &first).unwrap();
    let photo = jumped
        .assets
        .iter()
        .find(|asset| asset.name == "01-foto.png")
        .unwrap();
    assert_eq!(
        state
            .read_staged_asset(&opened.token, &photo.staged_name)
            .unwrap(),
        fs::read(fixture("v3-images/files/01-foto.png")).unwrap()
    );
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn history_commands_work_with_fixture_bundle() {
    let root = temp_root("fixture-history");
    let state = permissive_state(&root);
    let opened = state
        .open_document(fixture("v3-history/expected.capynote").to_str().unwrap())
        .unwrap();
    let status = state.history_status(&opened.token).unwrap();
    assert_eq!(status.total, 2);
    assert_eq!(status.commits[0].message, "Con historial");
    assert_eq!(status.commits[1].message, "Primera versión");
    let exported = state.history_export(&opened.token).unwrap();
    assert!(exported.starts_with(b"# v2 git bundle\n"));
    let reimported = history::import_bundle(&exported, u64::MAX).unwrap();
    let reimported_status = history::status(&reimported);
    assert_eq!(reimported_status.total, 2);
    assert_eq!(reimported_status.commits[0].message, "Con historial");
    assert_eq!(reimported_status.commits[1].message, "Primera versión");
    let first = status.commits[1].id.clone();
    let jumped_first = state.history_jump(&opened.token, &first).unwrap();
    assert!(
        jumped_first.markdown.contains("Primera versión"),
        "{}",
        jumped_first.markdown
    );
    let tip = status.commits[0].id.clone();
    let jumped = state.history_jump(&opened.token, &tip).unwrap();
    let input: serde_json::Value =
        serde_json::from_slice(&fs::read(fixture("v3-history/input.json")).unwrap()).unwrap();
    assert_eq!(jumped.markdown, input["markdown"].as_str().unwrap());
    assert_eq!(jumped.title, input["title"].as_str().unwrap());
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn history_budget_failure_keeps_original_bundle_intact() {
    let root = temp_root("history-budget");
    let calls = AtomicUsize::new(0);
    let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024, 1024 * 1024 * 1024 * 1024));
    let memory = move || {
        if calls.fetch_add(1, Ordering::Relaxed) == 0 {
            Ok((16 * 1024 * 1024 * 1024, 12 * 1024 * 1024 * 1024))
        } else {
            Ok((16 * 1024 * 1024 * 1024, 1))
        }
    };
    let state = AppState::with_probes(root.clone(), space, memory, || 1_700_000_000_000);
    let opened = state
        .open_document(fixture("v3-history/expected.capynote").to_str().unwrap())
        .unwrap();
    assert_eq!(
        opened.history_error.as_deref(),
        Some("el historial no entra en la memoria disponible")
    );
    let original = fs::read(fixture("v3-history/expected.capynote")).unwrap();
    let core_opened = carpinote_core::open(&original).unwrap();
    let bundle =
        carpinote_core::bundle_bytes(&original, core_opened.history_bundle.unwrap().entry_index)
            .unwrap();
    assert_eq!(state.history_export(&opened.token).unwrap(), bundle);
    assert!(state.history_status(&opened.token).is_err());
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn save_is_atomic_updates_version_and_checks_the_expected_version() {
    let root = temp_root("save");
    let note = copy_fixture("v3-images/expected.capynote", &root, "nota.carpi");
    let state = permissive_state(&root);
    let fixture_bytes = fs::read(fixture("v3-images/expected.capynote")).unwrap();
    let core_opened = carpinote_core::open(&fixture_bytes).unwrap();
    let staged_name = archive_staged_name(core_opened.assets[0].entry_index, "01-foto.png");
    let opened = state.open_document(note.to_str().unwrap()).unwrap();
    assert_eq!(
        state
            .read_staged_asset(&opened.token, &staged_name)
            .unwrap(),
        fs::read(fixture("v3-images/files/01-foto.png")).unwrap()
    );
    let prepared = state
        .prepare_save(&opened.token, None, Some(opened.version.clone()))
        .unwrap();
    assert_eq!(prepared.path, opened.path);
    assert_eq!(
        fs::canonicalize(&prepared.path).unwrap(),
        fs::canonicalize(&note).unwrap()
    );
    let bytes = state.document_bytes(&opened.token).unwrap();
    let saved = state.save_bytes(&opened.token, &bytes).unwrap();
    assert_eq!(saved.version.hash, opened.version.hash);
    assert_eq!(fs::read(&note).unwrap(), bytes);

    let stale = state.open_document(note.to_str().unwrap()).unwrap();
    fs::write(&note, b"changed by another app").unwrap();
    let error = state
        .prepare_save(&stale.token, None, Some(stale.version))
        .unwrap_err();
    assert!(error.contains("cambió"), "{error}");
    assert_eq!(fs::read(&note).unwrap(), b"changed by another app");
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn save_to_a_new_path_requires_an_expected_absence_and_adds_the_extension() {
    let root = temp_root("save-new");
    let state = permissive_state(&root);
    let doc = state.new_document().unwrap();
    let bytes = fs::read(fixture("v3-text/expected.capynote")).unwrap();
    let target = root.join("nueva");
    let prepared = state
        .prepare_save(&doc.token, Some(target.to_str().unwrap()), None)
        .unwrap();
    assert_eq!(prepared.path, root.join("nueva.carpi").to_str().unwrap());
    let saved = state.save_bytes(&doc.token, &bytes).unwrap();
    assert_eq!(saved.path, root.join("nueva.carpi").to_str().unwrap());
    assert_eq!(fs::read(root.join("nueva.carpi")).unwrap(), bytes);
    let temp_files: Vec<_> = fs::read_dir(&root)
        .unwrap()
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.file_name().to_string_lossy().contains(".tmp."))
        .collect();
    assert!(temp_files.is_empty());
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn save_refuses_to_overwrite_an_unknown_file() {
    let root = temp_root("save-safe");
    let existing = root.join("ajeno.carpi");
    fs::write(&existing, b"ajeno").unwrap();
    let state = permissive_state(&root);
    let doc = state.new_document().unwrap();
    let error = state
        .prepare_save(&doc.token, Some(existing.to_str().unwrap()), None)
        .unwrap_err();
    assert!(error.starts_with("ya existe"), "{error}");
    assert_eq!(fs::read(&existing).unwrap(), b"ajeno");
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn staging_and_drafts_survive_round_trips_and_validate_names() {
    let root = temp_root("staging");
    let state = permissive_state(&root);
    let doc = state.new_document().unwrap();
    let staged = state.stage_asset(&doc.token, "clip.mp4", b"video").unwrap();
    assert!(staged.staged_name.ends_with("-clip.mp4"));
    assert_eq!(staged.size_bytes, 5);
    assert!(state.stage_asset(&doc.token, "../escape", b"x").is_err());
    assert!(state.stage_asset(&doc.token, "empty.png", b"").is_err());
    assert_eq!(
        state
            .read_staged_asset(&doc.token, &staged.staged_name)
            .unwrap(),
        b"video"
    );
    assert!(state.read_staged_asset(&doc.token, "../escape").is_err());
    state
        .discard_staged(&doc.token, std::slice::from_ref(&staged.staged_name))
        .unwrap();
    assert!(state
        .read_staged_asset(&doc.token, &staged.staged_name)
        .is_err());
    state.draft_save(&doc.token, Some("{\"doc\":1}")).unwrap();
    assert_eq!(
        state.draft_read(&doc.token).unwrap().as_deref(),
        Some("{\"doc\":1}")
    );
    state.draft_save(&doc.token, None).unwrap();
    assert_eq!(state.draft_read(&doc.token).unwrap(), None);
    assert!(state.draft_save("../escape", Some("x")).is_err());
    state.close_document(&doc.token).unwrap();
    assert!(state.history_status(&doc.token).is_err());
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn open_checks_disk_and_memory_with_the_core_estimates() {
    let root = temp_root("checks");
    let fixture_path = fixture("v3-images/expected.capynote");
    let bytes = fs::read(&fixture_path).unwrap();
    let needed_memory = carpinote_core::needed_memory_to_open(&bytes).unwrap();
    let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024, 1024 * 1024 * 1024 * 1024));
    let low_memory = move || {
        Ok((
            4 * 1024 * 1024 * 1024,
            512 * 1024 * 1024 + needed_memory - 1,
        ))
    };
    let state = AppState::with_probes(root.clone(), space, low_memory, || 1_700_000_000_000);
    let error = state
        .open_document(fixture_path.to_str().unwrap())
        .unwrap_err();
    assert!(error.contains("memoria"), "{error}");
    assert!(state.ensure_clipboard_memory(16).is_ok());
    assert_eq!(
        state.ensure_clipboard_memory(needed_memory),
        Err("no hay memoria libre suficiente para pegar el portapapeles".into())
    );

    let low_disk = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024, 512 * 1024 * 1024));
    let memory = || Ok((16 * 1024 * 1024 * 1024, 12 * 1024 * 1024 * 1024));
    let state = AppState::with_probes(root.clone(), low_disk, memory, || 1_700_000_000_000);
    let error = state
        .open_document(fixture_path.to_str().unwrap())
        .unwrap_err();
    assert!(error.contains("espacio libre"), "{error}");
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn pending_open_paths_are_drained_once() {
    let root = temp_root("pending");
    let state = permissive_state(&root);
    state.push_pending_open("/a/una.carpi".into());
    state.push_pending_open("/a/dos.carpi".into());
    assert_eq!(
        state.take_pending_open(),
        vec!["/a/una.carpi", "/a/dos.carpi"]
    );
    assert!(state.take_pending_open().is_empty());
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn open_rejects_other_extensions_and_checks_size_before_reading() {
    let root = temp_root("open-guard");
    let state = permissive_state(&root);
    let txt = copy_fixture("v3-text/expected.capynote", &root, "nota.txt");
    let error = state.open_document(txt.to_str().unwrap()).unwrap_err();
    assert!(error.contains("extensión"), "{error}");

    let big = root.join("grande.carpi");
    let input = carpinote_core::PackInput {
        markdown: "# Big\n".into(),
        doc_json: r#"{"version":3,"title":"Big","blocks":[]}"#.into(),
        meta: "{}".into(),
        title: "Big".into(),
        assets: vec![carpinote_core::PackAsset {
            export_name: "01-big.bin".into(),
            bytes: (0..2 * 1024 * 1024u32)
                .map(|index| (index.wrapping_mul(2_654_435_761) >> 24) as u8)
                .collect(),
        }],
        bundle: None,
        source_version: 3,
    };
    fs::write(&big, carpinote_core::pack(input, 1).unwrap()).unwrap();
    let file_len = fs::metadata(&big).unwrap().len();
    let total = 4 * 1024 * 1024 * 1024u64;
    let margin = crate::resources::free_memory_margin(total);
    let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024u64, 1024 * 1024 * 1024 * 1024u64));
    let memory = move || Ok((total, margin + file_len - 1));
    let state = AppState::with_probes(root.clone(), space, memory, || 1);
    let error = state.open_document(big.to_str().unwrap()).unwrap_err();
    assert!(error.contains("memoria"), "{error}");
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn save_refuses_to_overwrite_a_future_version_note_on_disk() {
    let root = temp_root("save-future");
    let path = root.join("futura.carpi");
    let future_bytes = {
        use std::io::Write as _;
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default();
        zip.start_file("meta.json", options).unwrap();
        zip.write_all(br#"{"version":5,"title":"Futura"}"#).unwrap();
        zip.start_file("doc.json", options).unwrap();
        zip.write_all(br#"{"version":5,"title":"Futura","blocks":[]}"#)
            .unwrap();
        zip.start_file("note.md", options).unwrap();
        zip.write_all(b"Futura\n").unwrap();
        zip.finish().unwrap().into_inner()
    };
    fs::write(&path, &future_bytes).unwrap();
    let state = permissive_state(&root);
    let opened = state.open_document(path.to_str().unwrap()).unwrap();
    state
        .prepare_save(&opened.token, None, Some(opened.version.clone()))
        .unwrap();
    let replacement = fs::read(fixture("v3-text/expected.capynote")).unwrap();
    let error = state.save_bytes(&opened.token, &replacement).unwrap_err();
    assert!(error.contains("versión"), "{error}");
    assert_eq!(fs::read(&path).unwrap(), future_bytes);
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn history_import_budget_counts_compressed_copies_and_the_original_clone() {
    let root = temp_root("history-budget-copies");
    let mut repo = Repository::new();
    history::checkpoint(
        &mut repo,
        &CheckpointFiles {
            markdown: "# H\n".into(),
            doc_json: r#"{"version":3,"title":"H","blocks":[]}"#.into(),
            title: "H".into(),
            assets: vec![CheckpointAsset {
                name: "01-big.bin".into(),
                bytes: (0..256 * 1024u32)
                    .map(|index| (index.wrapping_mul(2_654_435_761) >> 24) as u8)
                    .collect(),
            }],
        },
        "first",
        1_700_000_000_000,
    )
    .unwrap();
    let bundle = history::export_bundle(&repo).unwrap().unwrap();
    let input = carpinote_core::PackInput {
        markdown: "# H\n".into(),
        doc_json: r#"{"version":3,"title":"H","blocks":[]}"#.into(),
        meta: "{}".into(),
        title: "H".into(),
        assets: vec![],
        bundle: Some(bundle.clone()),
        source_version: 3,
    };
    let note_path = root.join("historial.carpi");
    fs::write(&note_path, carpinote_core::pack(input, 1).unwrap()).unwrap();

    let needs = history::history_needs_with_budget(&bundle, u64::MAX).unwrap();
    let needed = needs
        .bytes
        .saturating_add(needs.payload_bytes)
        .saturating_add(needs.compressed_bytes)
        .saturating_add(bundle.len() as u64);
    let total = 16 * 1024 * 1024 * 1024u64;
    let margin = crate::resources::free_memory_margin(total);
    let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024u64, 1024 * 1024 * 1024 * 1024u64));

    let short = move || Ok((total, margin + needed - 1));
    let state = AppState::with_probes(root.clone(), space, short, || 1);
    let opened = state.open_document(note_path.to_str().unwrap()).unwrap();
    assert_eq!(
        opened.history_error.as_deref(),
        Some("el historial no entra en la memoria disponible")
    );

    let exact = move || Ok((total, margin + needed));
    let state = AppState::with_probes(root.clone(), space, exact, || 1);
    let opened = state.open_document(note_path.to_str().unwrap()).unwrap();
    assert!(opened.history_error.is_none());
    assert_eq!(state.history_status(&opened.token).unwrap().total, 1);
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn history_jump_checks_memory_and_inodes_before_moving_main_and_keeps_unsaved_assets() {
    let root = temp_root("jump-guard");
    let total = 16 * 1024 * 1024 * 1024u64;
    let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024u64, 1024 * 1024 * 1024 * 1024u64));
    let available = Arc::new(AtomicU64::new(u64::MAX));
    let available_probe = available.clone();
    let memory = move || Ok((total, available_probe.load(Ordering::Relaxed)));
    let state = AppState::with_probes(root.clone(), space, memory, || 1_700_000_000_000);
    let doc = state.new_document().unwrap();
    let big_asset = vec![b'x'; 100_000];
    let staged = state
        .stage_asset(&doc.token, "01-foto.png", &big_asset)
        .unwrap();
    state
        .history_checkpoint(
            &doc.token,
            CheckpointInput {
                message: "Primera".into(),
                clock_ms: Some(1_700_000_000_000),
                markdown: "# Uno\n".into(),
                doc_json: r#"{"version":3,"title":"Uno","blocks":[]}"#.into(),
                title: "Uno".into(),
                assets: vec![CheckpointAssetInput {
                    name: "01-foto.png".into(),
                    staged_name: Some(staged.staged_name.clone()),
                }],
                ..Default::default()
            },
        )
        .unwrap();
    let first = state.history_status(&doc.token).unwrap().commits[0]
        .id
        .clone();
    let second = state
        .history_checkpoint(
            &doc.token,
            CheckpointInput {
                message: "Segunda".into(),
                clock_ms: Some(1_700_000_002_000),
                markdown: "# Dos\n".into(),
                doc_json: r#"{"version":3,"title":"Dos","blocks":[]}"#.into(),
                title: "Dos".into(),
                assets: vec![],
                ..Default::default()
            },
        )
        .unwrap()
        .commits[0]
        .id
        .clone();
    let unsaved = state
        .stage_asset(&doc.token, "pegada.png", b"pasted-bytes")
        .unwrap();

    // Text alone fits in this budget; counting the asset blob makes the jump fail.
    available.store(
        crate::resources::free_memory_margin(total) + 1024,
        Ordering::Relaxed,
    );
    let error = state.history_jump(&doc.token, &first).unwrap_err();
    assert!(error.contains("memoria"), "{error}");
    assert_eq!(
        state.history_status(&doc.token).unwrap().current.as_deref(),
        Some(second.as_str())
    );
    assert_eq!(
        state
            .read_staged_asset(&doc.token, &unsaved.staged_name)
            .unwrap(),
        b"pasted-bytes"
    );

    // A successful jump keeps unsaved staged assets in the session.
    available.store(u64::MAX, Ordering::Relaxed);
    let jumped = state.history_jump(&doc.token, &first).unwrap();
    assert_eq!(jumped.markdown, "# Uno\n");
    assert_eq!(
        state
            .read_staged_asset(&doc.token, &unsaved.staged_name)
            .unwrap(),
        b"pasted-bytes"
    );
    assert_eq!(
        state
            .read_staged_asset(&doc.token, &jumped.assets[0].staged_name)
            .unwrap(),
        big_asset
    );

    let root_inodes = temp_root("jump-inodes");
    let state = permissive_state(&root_inodes).with_inode_probe(|_| Ok((10_000, 0)));
    let doc = state.new_document().unwrap();
    state
        .history_checkpoint(
            &doc.token,
            CheckpointInput {
                message: "Uno".into(),
                markdown: "# Uno\n".into(),
                doc_json: r#"{"version":3,"title":"Uno","blocks":[]}"#.into(),
                title: "Uno".into(),
                ..Default::default()
            },
        )
        .unwrap();
    let first = state.history_status(&doc.token).unwrap().commits[0]
        .id
        .clone();
    let second = state
        .history_checkpoint(
            &doc.token,
            CheckpointInput {
                message: "Dos".into(),
                markdown: "# Dos\n".into(),
                doc_json: r#"{"version":3,"title":"Dos","blocks":[]}"#.into(),
                title: "Dos".into(),
                ..Default::default()
            },
        )
        .unwrap()
        .commits[0]
        .id
        .clone();
    let error = state.history_jump(&doc.token, &first).unwrap_err();
    assert!(error.contains("inodos"), "{error}");
    assert_eq!(
        state.history_status(&doc.token).unwrap().current.as_deref(),
        Some(second.as_str())
    );

    let root_space = temp_root("jump-space");
    let low_space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024u64, 256 * 1024 * 1024u64));
    let memory = || Ok((16 * 1024 * 1024 * 1024u64, 12 * 1024 * 1024 * 1024u64));
    let state = AppState::with_probes(root_space.clone(), low_space, memory, || 1);
    let doc = state.new_document().unwrap();
    state
        .history_checkpoint(
            &doc.token,
            CheckpointInput {
                message: "Uno".into(),
                markdown: "# Uno\n".into(),
                doc_json: r#"{"version":3,"title":"Uno","blocks":[]}"#.into(),
                title: "Uno".into(),
                ..Default::default()
            },
        )
        .unwrap();
    let first = state.history_status(&doc.token).unwrap().commits[0]
        .id
        .clone();
    let second = state
        .history_checkpoint(
            &doc.token,
            CheckpointInput {
                message: "Dos".into(),
                markdown: "# Dos\n".into(),
                doc_json: r#"{"version":3,"title":"Dos","blocks":[]}"#.into(),
                title: "Dos".into(),
                ..Default::default()
            },
        )
        .unwrap()
        .commits[0]
        .id
        .clone();
    let error = state.history_jump(&doc.token, &first).unwrap_err();
    assert!(error.contains("espacio libre"), "{error}");
    assert_eq!(
        state.history_status(&doc.token).unwrap().current.as_deref(),
        Some(second.as_str())
    );
    let _ = fs::remove_dir_all(&root);
    let _ = fs::remove_dir_all(&root_inodes);
    let _ = fs::remove_dir_all(&root_space);
}

#[test]
fn staging_drafts_are_private_and_trash_stays_in_data_dirs() {
    let root = temp_root("private");
    let state = permissive_state(&root);
    let doc = state.new_document().unwrap();
    let staged = state
        .stage_asset(&doc.token, "01-foto.png", b"png")
        .unwrap();
    let asset_path = session_assets_dir(&root, &doc.token)
        .unwrap()
        .join(&staged.staged_name);
    state.draft_save(&doc.token, Some("{}")).unwrap();
    let draft_path = draft_file(&root, &doc.token).unwrap();
    state
        .draft_asset_save(&doc.token, "draft-asset.png", b"draft")
        .unwrap();
    let draft_asset_path = draft_assets_dir(&root, &doc.token)
        .unwrap()
        .join("draft-asset.png");
    assert_eq!(
        state
            .draft_asset_read(&doc.token, "draft-asset.png")
            .unwrap(),
        b"draft"
    );
    assert!(asset_path.is_file());
    assert!(draft_path.is_file());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&asset_path), 0o600);
        assert_eq!(mode(&draft_path), 0o600);
        assert_eq!(mode(&draft_asset_path), 0o600);
        for dir in [
            &root,
            &root.join("staging"),
            &root.join("drafts"),
            &root.join("drafts").join(format!("{}.assets", doc.token)),
            &session_assets_dir(&root, &doc.token).unwrap(),
        ] {
            assert_eq!(mode(dir), 0o700, "{}", dir.display());
        }
    }
    state.draft_save(&doc.token, None).unwrap();
    assert!(!draft_asset_path.exists());
    let outside = root.join("nota.carpi");
    fs::write(&outside, b"ajena").unwrap();
    let error = state
        .trash_data_file(outside.to_str().unwrap())
        .unwrap_err();
    assert!(error.contains("staging"), "{error}");
    assert!(outside.exists());

    let picked = root.join("elegida.png");
    fs::write(&picked, b"x").unwrap();
    assert!(!state.take_picked_path(&picked));
    state.register_picked_path(picked.clone());
    assert!(state.take_picked_path(&picked));
    assert!(!state.take_picked_path(&picked));
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn staged_paths_stay_inside_their_directory() {
    let root = temp_root("joined");
    let dir = root.join("assets");
    fs::create_dir_all(&dir).unwrap();
    let path = joined_in_dir(&dir, "01-foto.png").unwrap();
    assert_eq!(path.parent(), Some(dir.as_path()));
    for bad in [
        "../escape.png",
        "sub/x.png",
        "CON.txt",
        "a:b",
        "x.",
        "x ",
        "a\nb",
    ] {
        assert!(joined_in_dir(&dir, bad).is_err(), "{bad:?}");
    }
    let _ = fs::remove_dir_all(&root);
}
#[test]
fn read_picked_file_accepts_large_files_and_checks_paths_and_memory() {
    let root = temp_root("picked");
    let state = permissive_state(&root);
    let big = root.join("grande.png");
    {
        let file = fs::File::create(&big).unwrap();
        file.set_len(carpinote_core::MAX_IMAGE_BYTES + 1).unwrap();
    }
    let error = state.read_picked_file(big.to_str().unwrap()).unwrap_err();
    assert!(error.contains("elegido"), "{error}");

    state.register_picked_path(big.clone());
    let bytes = state.read_picked_file(big.to_str().unwrap()).unwrap();
    assert_eq!(bytes.len() as u64, carpinote_core::MAX_IMAGE_BYTES + 1);
    assert!(!state.take_picked_path(&big));

    let small = root.join("chica.png");
    fs::write(&small, b"png").unwrap();
    let total = 4 * 1024 * 1024 * 1024u64;
    let margin = crate::resources::free_memory_margin(total);
    let memory = move || Ok((total, margin + 2));
    let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024u64, 1024 * 1024 * 1024 * 1024u64));
    let low = AppState::with_probes(root.clone(), space, memory, || 1);
    low.register_picked_path(small.clone());
    let error = low.read_picked_file(small.to_str().unwrap()).unwrap_err();
    assert!(error.contains("memoria"), "{error}");
    assert!(!low.take_picked_path(&small));

    #[cfg(unix)]
    {
        let link = root.join("enlace.png");
        std::os::unix::fs::symlink(&small, &link).unwrap();
        state.register_picked_path(link.clone());
        let error = state.read_picked_file(link.to_str().unwrap()).unwrap_err();
        assert!(error.contains("válido"), "{error}");
        assert!(!state.take_picked_path(&link));
    }
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn save_as_over_an_existing_file_works_after_dialog_confirmation() {
    let root = temp_root("save-as-existing");
    let target = copy_fixture("v3-text/expected.capynote", &root, "destino.carpi");
    let state = permissive_state(&root);
    let doc = state.new_document().unwrap();
    let error = state
        .prepare_save(&doc.token, Some(target.to_str().unwrap()), None)
        .unwrap_err();
    assert!(error.starts_with("ya existe"), "{error}");

    state.register_save_pick(target.clone());
    let prepared = state
        .prepare_save(&doc.token, Some(target.to_str().unwrap()), None)
        .unwrap();
    assert_eq!(prepared.path, target.to_str().unwrap());
    let replacement = fs::read(fixture("v3-images/expected.capynote")).unwrap();
    let saved = state.save_bytes(&doc.token, &replacement).unwrap();
    assert_eq!(saved.path, target.to_str().unwrap());
    assert_eq!(fs::read(&target).unwrap(), replacement);
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn save_pick_registers_only_the_exact_path_returned_by_the_dialog() {
    let root = temp_root("save-pick-exact");
    let existing = root.join("existente.carpi");
    fs::write(&existing, b"ajeno").unwrap();
    let state = permissive_state(&root);
    let doc = state.new_document().unwrap();
    state.register_save_pick(root.join("existente"));
    let error = state
        .prepare_save(&doc.token, Some(existing.to_str().unwrap()), None)
        .unwrap_err();
    assert!(error.starts_with("ya existe"), "{error}");
    assert_eq!(fs::read(&existing).unwrap(), b"ajeno");
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn history_checkpoint_reuses_cached_asset_blob_ids_for_unchanged_files() {
    let root = temp_root("checkpoint-cache");
    let state = permissive_state(&root);
    let doc = state.new_document().unwrap();
    let staged = state.stage_asset(&doc.token, "01-a.png", b"AAAA").unwrap();
    let first = state
        .history_checkpoint(
            &doc.token,
            CheckpointInput {
                message: "Uno".into(),
                markdown: "# Uno\n".into(),
                doc_json: r#"{"version":3,"title":"Uno","blocks":[]}"#.into(),
                title: "Uno".into(),
                assets: vec![CheckpointAssetInput {
                    name: "01-a.png".into(),
                    staged_name: Some(staged.staged_name.clone()),
                }],
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(first.total, 1);
    let path = session_assets_dir(&root, &doc.token)
        .unwrap()
        .join(&staged.staged_name);
    let mtime = fs::metadata(&path).unwrap().modified().unwrap();
    fs::write(&path, b"BBBB").unwrap();
    let file = fs::OpenOptions::new().write(true).open(&path).unwrap();
    file.set_modified(mtime).unwrap();
    drop(file);
    let second = state
        .history_checkpoint(
            &doc.token,
            CheckpointInput {
                message: "Dos".into(),
                markdown: "# Dos\n".into(),
                doc_json: r#"{"version":3,"title":"Dos","blocks":[]}"#.into(),
                title: "Dos".into(),
                assets: vec![CheckpointAssetInput {
                    name: "01-a.png".into(),
                    staged_name: Some(staged.staged_name.clone()),
                }],
                ..Default::default()
            },
        )
        .unwrap();
    let second_id = second.commits[0].id.clone();
    let jumped = state.history_jump(&doc.token, &second_id).unwrap();
    let photo = jumped
        .assets
        .iter()
        .find(|asset| asset.name == "01-a.png")
        .unwrap();
    assert_eq!(
        state
            .read_staged_asset(&doc.token, &photo.staged_name)
            .unwrap(),
        b"AAAA"
    );
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn jump_undo_then_checkpoint_records_the_pre_jump_archive_bytes() {
    let root = temp_root("jump-undo-checkpoint");
    let note = copy_fixture("v3-images/expected.capynote", &root, "imagenes.carpi");
    let fixture_bytes = fs::read(fixture("v3-images/expected.capynote")).unwrap();
    let core_opened = carpinote_core::open(&fixture_bytes).unwrap();
    let archive_staged = archive_staged_name(core_opened.assets[0].entry_index, "01-foto.png");
    let archive_bytes = fs::read(fixture("v3-images/files/01-foto.png")).unwrap();
    let state = permissive_state(&root);
    let opened = state.open_document(note.to_str().unwrap()).unwrap();
    let first = state
        .history_checkpoint(
            &opened.token,
            CheckpointInput {
                message: "Original".into(),
                markdown: "# Original\n".into(),
                doc_json: r#"{"version":3,"title":"Original","blocks":[]}"#.into(),
                title: "Original".into(),
                assets: vec![CheckpointAssetInput {
                    name: "01-foto.png".into(),
                    staged_name: Some(archive_staged.clone()),
                }],
                ..Default::default()
            },
        )
        .unwrap()
        .commits[0]
        .id
        .clone();
    let other_bytes = b"other-image-bytes".to_vec();
    let other = state
        .stage_asset(&opened.token, "01-foto.png", &other_bytes)
        .unwrap();
    let second = state
        .history_checkpoint(
            &opened.token,
            CheckpointInput {
                message: "Cambio".into(),
                markdown: "# Cambio\n".into(),
                doc_json: r#"{"version":3,"title":"Cambio","blocks":[]}"#.into(),
                title: "Cambio".into(),
                assets: vec![CheckpointAssetInput {
                    name: "01-foto.png".into(),
                    staged_name: Some(other.staged_name.clone()),
                }],
                ..Default::default()
            },
        )
        .unwrap()
        .commits[0]
        .id
        .clone();
    let _ = first;
    let jumped_second = state.history_jump(&opened.token, &second).unwrap();
    let jumped_asset = jumped_second
        .assets
        .iter()
        .find(|asset| asset.name == "01-foto.png")
        .unwrap();
    assert_ne!(jumped_asset.staged_name, "01-foto.png");
    assert_eq!(
        state
            .read_staged_asset(&opened.token, &jumped_asset.staged_name)
            .unwrap(),
        other_bytes
    );
    assert_eq!(
        state
            .read_staged_asset(&opened.token, &archive_staged)
            .unwrap(),
        archive_bytes
    );

    let third = state
        .history_checkpoint(
            &opened.token,
            CheckpointInput {
                message: "Deshacer".into(),
                markdown: "# Original\n".into(),
                doc_json: r#"{"version":3,"title":"Original","blocks":[]}"#.into(),
                title: "Original".into(),
                assets: vec![CheckpointAssetInput {
                    name: "01-foto.png".into(),
                    staged_name: Some(archive_staged.clone()),
                }],
                ..Default::default()
            },
        )
        .unwrap()
        .commits[0]
        .id
        .clone();
    let jumped_third = state.history_jump(&opened.token, &third).unwrap();
    let third_asset = jumped_third
        .assets
        .iter()
        .find(|asset| asset.name == "01-foto.png")
        .unwrap();
    assert_eq!(
        state
            .read_staged_asset(&opened.token, &third_asset.staged_name)
            .unwrap(),
        archive_bytes
    );
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn open_maps_capy_asset_names_to_safe_staged_names_and_history() {
    use std::io::Write as _;
    let root = temp_root("capy-names");
    let note = root.join("capy.carpi");
    let bytes = {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default();
        zip.start_file("meta.json", options).unwrap();
        zip.write_all(br#"{"version":3,"title":"Capy"}"#).unwrap();
        zip.start_file("doc.json", options).unwrap();
        zip.write_all(br#"{"version":3,"title":"Capy","blocks":[]}"#)
            .unwrap();
        zip.start_file("note.md", options).unwrap();
        zip.write_all(b"Capy\n").unwrap();
        zip.start_file("assets/aux.png", options).unwrap();
        zip.write_all(b"aux-bytes").unwrap();
        zip.start_file("assets/a:b.png", options).unwrap();
        zip.write_all(b"colon-bytes").unwrap();
        zip.finish().unwrap().into_inner()
    };
    fs::write(&note, &bytes).unwrap();
    let core_opened = carpinote_core::open(&bytes).unwrap();
    let aux_idx = core_opened
        .assets
        .iter()
        .find(|a| a.asset_name == "aux.png")
        .unwrap()
        .entry_index;
    let colon_idx = core_opened
        .assets
        .iter()
        .find(|a| a.asset_name == "a:b.png")
        .unwrap()
        .entry_index;
    let aux_staged = archive_staged_name(aux_idx, "aux.png");
    let colon_staged = archive_staged_name(colon_idx, "a:b.png");
    let state = permissive_state(&root);
    let opened = state.open_document(note.to_str().unwrap()).unwrap();
    assert_eq!(
        state.read_staged_asset(&opened.token, &aux_staged).unwrap(),
        b"aux-bytes"
    );
    assert_eq!(
        state
            .read_staged_asset(&opened.token, &colon_staged)
            .unwrap(),
        b"colon-bytes"
    );
    let status = state
        .history_checkpoint(
            &opened.token,
            CheckpointInput {
                message: "Capy".into(),
                markdown: "# Capy\n".into(),
                doc_json: r#"{"version":3,"title":"Capy","blocks":[]}"#.into(),
                title: "Capy".into(),
                assets: vec![
                    CheckpointAssetInput {
                        name: "aux.png".into(),
                        staged_name: Some(aux_staged),
                    },
                    CheckpointAssetInput {
                        name: "a:b.png".into(),
                        staged_name: Some(colon_staged),
                    },
                ],
                ..Default::default()
            },
        )
        .unwrap();
    let jumped = state
        .history_jump(&opened.token, &status.commits[0].id)
        .unwrap();
    let aux = jumped.assets.iter().find(|a| a.name == "aux.png").unwrap();
    assert_eq!(
        state
            .read_staged_asset(&opened.token, &aux.staged_name)
            .unwrap(),
        b"aux-bytes"
    );
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn draft_assets_survive_session_close_until_the_draft_is_cleared() {
    let root = temp_root("draft-assets");
    let state = permissive_state(&root);
    let first = state.new_document().unwrap();
    state
        .draft_asset_save(&first.token, "staged-1.png", b"pasted")
        .unwrap();
    state
        .draft_save(&first.token, Some("{\"version\":2}"))
        .unwrap();
    state.close_document(&first.token).unwrap();
    let second = state.new_document().unwrap();
    assert_eq!(
        state
            .draft_asset_read(&first.token, "staged-1.png")
            .unwrap(),
        b"pasted"
    );
    assert!(state.draft_read(&first.token).unwrap().is_some());
    state.draft_save(&first.token, None).unwrap();
    assert!(state
        .draft_asset_read(&first.token, "staged-1.png")
        .is_err());
    assert_eq!(state.draft_read(&first.token).unwrap(), None);
    let _ = second;
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn close_guard_requires_explicit_allow() {
    let guard = CloseGuard::new();
    assert!(!guard.is_allowed());
    guard.allow();
    assert!(guard.is_allowed());
}

#[test]
fn preferences_round_trip_and_missing_file() {
    let root = temp_root("preferences-roundtrip");
    let state = permissive_state(&root);
    assert_eq!(state.preferences_read().unwrap(), None);
    state.preferences_write(r#"{"language":"en"}"#).unwrap();
    assert_eq!(
        state.preferences_read().unwrap().as_deref(),
        Some(r#"{"language":"en"}"#)
    );
    assert_eq!(
        fs::read_to_string(root.join("config").join("preferences.json")).unwrap(),
        r#"{"language":"en"}"#
    );
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn preferences_reject_large_and_non_utf8_files() {
    let root = temp_root("preferences-limits");
    let state = permissive_state(&root);
    let huge = "x".repeat(MAX_PREFERENCES_BYTES as usize + 1);
    assert!(state.preferences_write(&huge).is_err());
    assert_eq!(state.preferences_read().unwrap(), None);

    let dir = root.join("config");
    fs::create_dir_all(&dir).unwrap();
    let file = dir.join("preferences.json");
    fs::write(&file, huge.as_bytes()).unwrap();
    assert!(state.preferences_read().is_err());
    fs::write(&file, [0xff, 0xfe]).unwrap();
    assert!(state.preferences_read().is_err());
    let _ = fs::remove_dir_all(&root);
}

#[cfg(unix)]
#[test]
fn preferences_folder_and_file_are_private() {
    use std::os::unix::fs::PermissionsExt;
    let root = temp_root("preferences-private");
    let state = permissive_state(&root);
    state.preferences_write(r#"{"language":"es"}"#).unwrap();
    let dir = root.join("config");
    let file = dir.join("preferences.json");
    assert_eq!(
        fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
        0o700
    );
    assert_eq!(
        fs::metadata(&file).unwrap().permissions().mode() & 0o777,
        0o600
    );
    let _ = fs::remove_dir_all(&root);
}
