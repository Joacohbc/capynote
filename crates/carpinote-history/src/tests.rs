use super::objects::{
    checkpoint_author_line, encode_commit, encode_tree, insert_object, parse_commit, TreeEntry,
};
use super::*;
use carpinote_core::FORMAT_VERSION;

fn files(text: &str, assets: &[(&str, &[u8])]) -> CheckpointFiles {
    CheckpointFiles {
        markdown: format!("{text}\n"),
        doc_json: format!(r#"{{"version":3,"title":"{text}","blocks":[]}}"#),
        title: text.to_string(),
        assets: assets
            .iter()
            .map(|(name, bytes)| CheckpointAsset {
                name: (*name).to_string(),
                bytes: bytes.to_vec(),
            })
            .collect(),
    }
}

fn commit_tree_hex(repo: &Repository, oid: &ObjectId) -> String {
    let (_, data) = repo.object(oid).unwrap();
    let text = String::from_utf8_lossy(data);
    let first = text.lines().next().unwrap();
    first.strip_prefix("tree ").unwrap().to_string()
}

#[test]
fn checkpoint_status_jump_and_redo_follow_capy_semantics() {
    let mut repo = Repository::new();
    let first = checkpoint(
        &mut repo,
        &files("uno", &[("01-a.png", b"img")]),
        "first",
        1_700_000_000_000,
    )
    .unwrap()
    .unwrap();
    assert!(checkpoint(
        &mut repo,
        &files("uno", &[("01-a.png", b"img")]),
        "same",
        1_700_000_001_000
    )
    .unwrap()
    .is_none());
    let second = checkpoint(&mut repo, &files("dos", &[]), "second", 1_700_000_002_000)
        .unwrap()
        .unwrap();

    let state = status(&repo);
    assert_eq!(state.total, 2);
    assert_eq!(state.current.as_deref(), Some(second.as_str()));
    assert_eq!(state.undo.as_deref(), Some(first.as_str()));
    assert!(state.redo.is_none());
    assert_eq!(state.commits[0].message, "second");
    assert_eq!(state.commits[0].id, second);
    assert_eq!(state.commits[0].time, 1_700_000_002_000);

    let back = jump(&mut repo, &first).unwrap();
    assert_eq!(back.markdown, "uno\n");
    assert_eq!(
        back.doc_json.as_deref(),
        Some(files("uno", &[]).doc_json.as_str())
    );
    assert_eq!(back.assets.len(), 1);
    assert_eq!(back.assets[0].name, "01-a.png");
    assert_eq!(back.assets[0].bytes, b"img");
    let state = status(&repo);
    assert_eq!(state.current.as_deref(), Some(first.as_str()));
    assert!(state.undo.is_none());
    assert_eq!(state.redo.as_deref(), Some(second.as_str()));

    let forward = jump(&mut repo, &second[..10]).unwrap();
    assert_eq!(forward.markdown, "dos\n");
    let state = status(&repo);
    assert_eq!(state.current.as_deref(), Some(second.as_str()));
    assert!(state.redo.is_none());

    assert!(jump(&mut repo, "not-a-hash")
        .unwrap_err()
        .contains("checkpoint"));
    let unknown = "f".repeat(40);
    assert!(jump(&mut repo, &unknown).unwrap_err().contains("historial"));
}

#[test]
fn commits_use_capy_identity_meta_and_same_inputs_produce_same_bundle() {
    let build = || {
        let mut repo = Repository::new();
        checkpoint(
            &mut repo,
            &files("uno", &[("01-a.png", b"abc")]),
            "first",
            1_700_000_000_000,
        )
        .unwrap();
        checkpoint(
            &mut repo,
            &files("dos", &[("01-a.png", b"def")]),
            "second",
            1_700_000_060_000,
        )
        .unwrap();
        let bundle = export_bundle(&repo).unwrap().unwrap();
        (repo, bundle)
    };
    let (repo, first) = build();
    let (_, second) = build();
    assert_eq!(first, second);
    let main = repo.main.unwrap();
    let (kind, data) = repo.object(&main).unwrap();
    assert_eq!(kind, ObjectKind::Commit);
    let text = String::from_utf8_lossy(data);
    assert!(
        text.contains("author capy notes <notes@capy.local> 1700000060 +0000"),
        "{text}"
    );
    assert!(
        text.contains("committer capy notes <notes@capy.local> 1700000060 +0000"),
        "{text}"
    );

    let tree_hex = commit_tree_hex(&repo, &main);
    let tree_id = super::objects::parse_hex_oid(&tree_hex).unwrap();
    let (_, tree_data) = repo.object(&tree_id).unwrap();
    let mut cursor = 0usize;
    let mut found_meta = false;
    while cursor < tree_data.len() {
        let space = tree_data[cursor..]
            .iter()
            .position(|&byte| byte == b' ')
            .unwrap()
            + cursor;
        let nul = tree_data[space..]
            .iter()
            .position(|&byte| byte == 0)
            .unwrap()
            + space;
        let name = &tree_data[space + 1..nul];
        let mut raw_hex = String::new();
        for byte in &tree_data[nul + 1..nul + 21] {
            use std::fmt::Write as _;
            let _ = write!(&mut raw_hex, "{byte:02x}");
        }
        let oid = ObjectId::from_hex(raw_hex.as_bytes()).unwrap();
        if name == b"meta.json" {
            let (kind, meta) = repo.object(&oid).unwrap();
            assert_eq!(kind, ObjectKind::Blob);
            assert_eq!(
                String::from_utf8_lossy(meta),
                "{\n  \"title\": \"dos\",\n  \"version\": 3\n}"
            );
            found_meta = true;
        }
        cursor = nul + 21;
    }
    assert!(found_meta);
    assert_eq!(FORMAT_VERSION, 3);
}

#[test]
fn export_and_import_roundtrip_keep_history_and_refs() {
    let mut repo = Repository::new();
    checkpoint(
        &mut repo,
        &files("uno", &[("01-a.png", b"one")]),
        "first",
        1_700_000_000_000,
    )
    .unwrap();
    let second = checkpoint(
        &mut repo,
        &files("dos", &[("01-a.png", b"two")]),
        "second",
        1_700_000_060_000,
    )
    .unwrap()
    .unwrap();
    let bundle = export_bundle(&repo).unwrap().unwrap();
    assert!(bundle.starts_with(b"# v2 git bundle\n"));
    let header = String::from_utf8_lossy(&bundle[..bundle.len().min(200)]);
    assert!(header.contains(" HEAD\n"));
    assert!(header.contains(" refs/heads/main\n"));
    assert!(header.contains(" refs/capy/tip\n"));

    let imported = import_bundle(&bundle, u64::MAX).unwrap();
    assert_eq!(status(&imported), status(&repo));
    assert_eq!(
        imported.main.map(|oid| oid.to_hex().to_string()),
        Some(second.clone())
    );
    assert_eq!(export_bundle(&imported).unwrap().unwrap(), bundle);

    let needs = history_needs(&bundle).unwrap();
    assert_eq!(needs.objects, imported.object_count());
    let total_bytes: u64 = imported
        .objects
        .values()
        .map(|object| object.data.len() as u64)
        .sum();
    assert_eq!(
        needs.bytes,
        total_bytes + imported.object_count() as u64 * OBJECT_OVERHEAD_BYTES
    );
    assert_eq!(needs.payload_bytes, total_bytes);
}

#[test]
fn checkpoint_export_reuses_imported_compressed_bytes_and_only_deflates_new_objects() {
    let mut initial = Repository::new();
    checkpoint(
        &mut initial,
        &files("uno", &[("01-a.png", b"one")]),
        "first",
        1_700_000_000_000,
    )
    .unwrap();
    let bundle = export_bundle(&initial).unwrap().unwrap();
    let initial_needs = history_needs(&bundle).unwrap();

    let mut imported = import_bundle(&bundle, u64::MAX).unwrap();
    let (reused_bundle, stats) = export_bundle_with_stats(&imported).unwrap().unwrap();
    assert_eq!(reused_bundle, bundle);
    assert_eq!(stats.reused, initial_needs.objects);
    assert_eq!(stats.deflated, 0);

    let new_objects_before = imported.object_count();
    checkpoint(
        &mut imported,
        &files("dos", &[]),
        "second",
        1_700_000_060_000,
    )
    .unwrap();
    let added = imported.object_count() - new_objects_before;
    assert!(added > 0);
    let (exported, stats) = export_bundle_with_stats(&imported).unwrap().unwrap();
    assert_eq!(stats.deflated, added);
    assert_eq!(stats.reused, new_objects_before);

    let reimported = import_bundle(&exported, u64::MAX).unwrap();
    let (again, stats) = export_bundle_with_stats(&reimported).unwrap().unwrap();
    assert_eq!(again, exported);
    assert_eq!(stats.deflated, 0);
    assert_eq!(stats.reused, reimported.object_count());
}

#[test]
fn multi_line_messages_clean_like_capy_and_trailers_only_come_from_structured_input() {
    let mut repo = Repository::new();
    checkpoint(
        &mut repo,
        &files("uno", &[]),
        "Subject\n\nAsset: chip-7",
        1_700_000_000_000,
    )
    .unwrap();
    let state = status(&repo);
    assert_eq!(state.commits[0].message, "SubjectAsset: chip-7");
    assert!(state.commits[0].trailers.is_empty());

    let mut structured = Repository::new();
    checkpoint_with_trailers(
        &mut structured,
        &files("uno", &[]),
        "Editar imagen #3",
        &[Trailer {
            key: "Asset".into(),
            value: "chip-7".into(),
        }],
        1_700_000_000_000,
    )
    .unwrap();
    let state = status(&structured);
    assert_eq!(state.commits[0].message, "Editar imagen #3");
    assert_eq!(
        state.commits[0].trailers,
        vec![Trailer {
            key: "Asset".into(),
            value: "chip-7".into()
        }]
    );
}

#[test]
fn trim_keeps_the_full_message_including_trailers() {
    let mut repo = Repository::new();
    for index in 0..6 {
        if index == 4 {
            checkpoint_with_trailers(
                &mut repo,
                &files("v4", &[]),
                "Editar imagen #3",
                &[Trailer {
                    key: "Asset".into(),
                    value: "chip-7".into(),
                }],
                1_700_000_000_000 + index * 1000,
            )
            .unwrap();
        } else {
            checkpoint(
                &mut repo,
                &files(&format!("v{index}"), &[]),
                &format!("edit {index}"),
                1_700_000_000_000 + index * 1000,
            )
            .unwrap();
        }
    }
    trim(&mut repo, 3).unwrap();
    let state = status(&repo);
    assert_eq!(state.total, 3);
    assert_eq!(state.commits[0].message, "edit 5");
    assert_eq!(state.commits[1].message, "Editar imagen #3");
    assert_eq!(
        state.commits[1].trailers,
        vec![Trailer {
            key: "Asset".into(),
            value: "chip-7".into()
        }]
    );
    let raw = repo
        .object(&super::objects::parse_hex_oid(&state.commits[1].id).unwrap())
        .unwrap();
    let parsed = parse_commit(raw.1).unwrap();
    assert_eq!(parsed.message, "Editar imagen #3\n\nAsset: chip-7\n");
    let imported = import_bundle(&export_bundle(&repo).unwrap().unwrap(), u64::MAX).unwrap();
    assert_eq!(status(&imported), state);
}

#[test]
fn trim_keeps_the_newest_commits_and_caps_at_eighty() {
    let mut repo = Repository::new();
    for index in 0..(MAX_COMMITS + 3) {
        checkpoint(
            &mut repo,
            &files(&format!("v{index}"), &[]),
            &format!("edit {index}"),
            1_700_000_000_000 + index as u64,
        )
        .unwrap();
    }
    let state = status(&repo);
    assert_eq!(state.total, MAX_COMMITS);
    assert_eq!(
        state.commits[0].message,
        format!("edit {}", MAX_COMMITS + 2)
    );
    let oldest_kept = &state.commits[MAX_COMMITS - 1];
    assert_eq!(oldest_kept.message, "edit 3");
    let oldest_oid = super::objects::parse_hex_oid(&oldest_kept.id).unwrap();
    let old_commit = parse_commit(repo.object(&oldest_oid).unwrap().1).unwrap();
    assert!(
        old_commit.parents.is_empty(),
        "trimmed root must have no parent"
    );
    assert!(trim(&mut repo, 0).unwrap_err().contains("al menos"));
}

#[test]
fn duplicate_assets_and_invalid_names_are_rejected() {
    let mut repo = Repository::new();
    let mut bad = files("uno", &[]);
    bad.assets.push(CheckpointAsset {
        name: "../a.png".into(),
        bytes: b"x".to_vec(),
    });
    let error = checkpoint(&mut repo, &bad, "bad", 1).unwrap_err();
    assert!(error.contains("no permitido"), "{error}");

    let mut duplicate = files("uno", &[]);
    duplicate.assets.push(CheckpointAsset {
        name: "01-a.png".into(),
        bytes: b"one".to_vec(),
    });
    duplicate.assets.push(CheckpointAsset {
        name: "01-a.png".into(),
        bytes: b"two".to_vec(),
    });
    assert!(checkpoint(&mut repo, &duplicate, "dup", 1)
        .unwrap_err()
        .contains("repetido"));
}

#[test]
fn jump_handles_non_utf8_text_like_capy() {
    let mut repo = Repository::new();
    let note = insert_object(&mut repo.objects, ObjectKind::Blob, vec![0xff, 0xfe], None).unwrap();
    let doc = insert_object(&mut repo.objects, ObjectKind::Blob, vec![0xff, b'{'], None).unwrap();
    let meta = insert_object(&mut repo.objects, ObjectKind::Blob, vec![0xff, b'{'], None).unwrap();
    let tree = encode_tree(&[
        TreeEntry {
            mode: "100644",
            name: b"doc.json".to_vec(),
            oid: doc,
        },
        TreeEntry {
            mode: "100644",
            name: b"meta.json".to_vec(),
            oid: meta,
        },
        TreeEntry {
            mode: "100644",
            name: b"note.md".to_vec(),
            oid: note,
        },
    ]);
    let tree_oid = insert_object(&mut repo.objects, ObjectKind::Tree, tree, None).unwrap();
    let line = checkpoint_author_line(1_700_000_000);
    let commit = encode_commit(&tree_oid, &[], &line, &line, "first\n");
    let commit_oid = insert_object(&mut repo.objects, ObjectKind::Commit, commit, None).unwrap();
    repo.main = Some(commit_oid);
    repo.tip = Some(commit_oid);
    let files = jump(&mut repo, &commit_oid.to_hex().to_string()).unwrap();
    assert_eq!(files.markdown, "");
    assert_eq!(files.doc_json, None);
    assert_eq!(files.meta, "{}");
    assert_eq!(files.title, "");
    assert_eq!(files.source_version, FORMAT_VERSION);
}

#[test]
fn main_not_equal_to_tip_survives_export_import_and_checkpoint() {
    let mut repo = Repository::new();
    let first = checkpoint(&mut repo, &files("uno", &[]), "first", 1_700_000_000_000)
        .unwrap()
        .unwrap();
    let second = checkpoint(&mut repo, &files("dos", &[]), "second", 1_700_000_060_000)
        .unwrap()
        .unwrap();
    jump(&mut repo, &first).unwrap();
    let bundle = export_bundle(&repo).unwrap().unwrap();
    let text = String::from_utf8_lossy(&bundle[..200]);
    assert!(text.contains(&format!("{first} HEAD")));
    assert!(text.contains(&format!("{first} refs/heads/main")));
    assert!(text.contains(&format!("{second} refs/capy/tip")));

    let mut imported = import_bundle(&bundle, u64::MAX).unwrap();
    assert_eq!(
        imported.main.map(|oid| oid.to_hex().to_string()),
        Some(first.clone())
    );
    assert_eq!(
        imported.tip.map(|oid| oid.to_hex().to_string()),
        Some(second.clone())
    );
    let state = status(&imported);
    assert_eq!(state.current.as_deref(), Some(first.as_str()));
    assert_eq!(state.redo.as_deref(), Some(second.as_str()));

    let third = checkpoint(
        &mut imported,
        &files("tres", &[]),
        "third",
        1_700_000_120_000,
    )
    .unwrap()
    .unwrap();
    let state = status(&imported);
    assert_eq!(state.current.as_deref(), Some(third.as_str()));
    assert_eq!(state.total, 2);
    assert!(state.redo.is_none());
}

#[test]
fn delta_work_limit_is_bounded_absolutely() {
    use crate::pack::{delta_work_limit, MAX_DELTA_WORK_BYTES};
    assert_eq!(delta_work_limit(1024), 4096);
    assert_eq!(delta_work_limit(u64::MAX), MAX_DELTA_WORK_BYTES);
    assert_eq!(delta_work_limit(MAX_DELTA_WORK_BYTES), MAX_DELTA_WORK_BYTES);
}

#[test]
fn jump_with_reports_asset_sizes_before_materializing_and_leaves_main_untouched() {
    let mut repo = Repository::new();
    let first = checkpoint(
        &mut repo,
        &files("uno", &[("01-a.png", b"1234567890")]),
        "first",
        1_000,
    )
    .unwrap()
    .unwrap();
    let second = checkpoint(&mut repo, &files("dos", &[]), "second", 2_000)
        .unwrap()
        .unwrap();
    let result = jump_with(
        &mut repo,
        &first,
        |summary| {
            assert_eq!(summary.assets.len(), 1);
            assert_eq!(summary.assets[0].name, "01-a.png");
            assert_eq!(summary.assets[0].size_bytes, 10);
            assert!(summary.text_bytes > 0);
            Err("sin memoria".to_string())
        },
        |_| Ok(()),
    );
    assert_eq!(result.unwrap_err(), "sin memoria");
    assert_eq!(status(&repo).current.as_deref(), Some(second.as_str()));

    let jumped = jump_with(
        &mut repo,
        &first,
        |summary| {
            assert_eq!(summary.assets[0].size_bytes, 10);
            Ok(())
        },
        |files| {
            assert_eq!(files.assets[0].bytes, b"1234567890");
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(jumped.markdown, "uno\n");
    assert_eq!(status(&repo).current.as_deref(), Some(first.as_str()));
}

#[test]
fn checkpoint_prepared_reuses_existing_blobs_without_new_bytes() {
    let mut repo = Repository::new();
    let mut files = files("uno", &[]);
    files.assets.push(CheckpointAsset {
        name: "aux.png".into(),
        bytes: b"aux".to_vec(),
    });
    files.assets.push(CheckpointAsset {
        name: "a:b.png".into(),
        bytes: b"colon".to_vec(),
    });
    let first = checkpoint(&mut repo, &files, "first", 1_000)
        .unwrap()
        .unwrap();
    let aux_oid = blob_oid(b"aux").unwrap();
    let colon_oid = blob_oid(b"colon").unwrap();
    let prepared = vec![
        PreparedCheckpointAsset {
            name: "aux.png".into(),
            oid: aux_oid,
            bytes: None,
        },
        PreparedCheckpointAsset {
            name: "a:b.png".into(),
            oid: colon_oid,
            bytes: None,
        },
    ];
    assert!(checkpoint_prepared(
        &mut repo,
        "# dos\n",
        r#"{"version":3,"title":"dos","blocks":[]}"#,
        "dos",
        "second",
        &prepared,
        2_000,
    )
    .unwrap()
    .is_some());
    let state = status(&repo);
    assert_eq!(state.total, 2);
    let _ = first;
}

#[test]
fn checkpoint_prepared_keeps_structured_trailers_after_export_and_import() {
    let mut repo = Repository::new();
    let trailers = vec![Trailer {
        key: "Asset".into(),
        value: "n-abc-1".into(),
    }];
    let input = PreparedCheckpoint {
        markdown: "# uno\n",
        doc_json: r#"{"version":3,"title":"uno","blocks":[]}"#,
        title: "uno",
        message: "Editar imagen #3\n\nAsset: falso",
        trailers: &trailers,
        assets: &[PreparedCheckpointAsset {
            name: "01-foto.png".into(),
            oid: blob_oid(b"foto").unwrap(),
            bytes: Some(b"foto".to_vec()),
        }],
    };
    assert!(checkpoint_prepared_with_trailers(&mut repo, input, 1_000)
        .unwrap()
        .is_some());
    assert!(checkpoint_prepared_with_trailers(&mut repo, input, 2_000)
        .unwrap()
        .is_none());
    let bundle = export_bundle(&repo).unwrap().unwrap();
    let state = status(&import_bundle(&bundle, u64::MAX).unwrap());
    assert_eq!(state.total, 1);
    assert_eq!(state.commits[0].trailers, trailers);
}

#[test]
fn reads_one_checkpoint_without_moving_main() {
    let mut repo = Repository::new();
    let first = checkpoint(
        &mut repo,
        &files("uno", &[("01-a.png", b"viejo"), ("02-b.png", b"otro")]),
        "a",
        1_000,
    )
    .unwrap()
    .unwrap();
    let second = checkpoint(
        &mut repo,
        &files("dos", &[("01-a.png", b"nuevo")]),
        "b",
        2_000,
    )
    .unwrap()
    .unwrap();
    assert!(read_checkpoint_doc(&mut repo, &first)
        .unwrap()
        .unwrap()
        .contains("uno"));
    let mut size = 0;
    let read = read_checkpoint_assets(&mut repo, &first, &["01-a.png".into()], |total| {
        size = total;
        Ok(())
    })
    .unwrap();
    assert_eq!(
        (size, read.len(), read[0].bytes.as_slice()),
        (5, 1, b"viejo".as_slice())
    );
    assert!(read_checkpoint_assets(&mut repo, &second, &["02-b.png".into()], |_| Ok(())).is_err());
    assert!(
        read_checkpoint_assets(&mut repo, &first, &["01-a.png".into()], |_| Err(
            "sin espacio".into()
        ))
        .is_err()
    );
    assert!(read_checkpoint_doc(&mut repo, "0000000").is_err());
    assert_eq!(status(&repo).current.as_deref(), Some(second.as_str()));
}
