use carpinote_history::{
    checkpoint, export_bundle, history_needs, import_bundle, status, CheckpointFiles, ObjectId,
    Repository,
};
use gix_hash::Kind as HashKind;
use gix_object::Kind as ObjectKind;
use gix_pack::data::entry::Header;
use std::time::Instant;

fn deflate(data: &[u8]) -> Vec<u8> {
    use std::io::Write as _;
    let mut encoder =
        gix_zlib::stream::deflate::Write::new(Vec::new(), gix_zlib::Compression::DEFAULT);
    encoder.write_all(data).unwrap();
    encoder.flush().unwrap();
    encoder.into_inner()
}

fn object_id(kind: ObjectKind, data: &[u8]) -> ObjectId {
    gix_object::compute_hash(HashKind::Sha1, kind, data).unwrap()
}

fn header_for(kind: ObjectKind) -> Header {
    match kind {
        ObjectKind::Commit => Header::Commit,
        ObjectKind::Tree => Header::Tree,
        ObjectKind::Blob => Header::Blob,
        ObjectKind::Tag => Header::Tag,
    }
}

fn finish_pack(mut pack: Vec<u8>, entries: &[(Header, u64, Vec<u8>)]) -> Vec<u8> {
    pack.extend_from_slice(b"PACK");
    pack.extend_from_slice(&2u32.to_be_bytes());
    pack.extend_from_slice(&(entries.len() as u32).to_be_bytes());
    for (header, declared_size, payload) in entries {
        header.write_to(*declared_size, &mut pack).unwrap();
        pack.extend_from_slice(&deflate(payload));
    }
    let mut hasher = gix_hash::hasher(HashKind::Sha1);
    hasher.update(&pack);
    let trailer = hasher.try_finalize().unwrap();
    pack.extend_from_slice(trailer.as_slice());
    pack
}

fn raw_pack(entries: &[(Header, u64, Vec<u8>)]) -> Vec<u8> {
    finish_pack(Vec::new(), entries)
}

fn pack_with_compressed(entries: &[(Header, u64, Vec<u8>)]) -> Vec<u8> {
    let mut pack = Vec::new();
    pack.extend_from_slice(b"PACK");
    pack.extend_from_slice(&2u32.to_be_bytes());
    pack.extend_from_slice(&(entries.len() as u32).to_be_bytes());
    for (header, declared_size, compressed) in entries {
        header.write_to(*declared_size, &mut pack).unwrap();
        pack.extend_from_slice(compressed);
    }
    let mut hasher = gix_hash::hasher(HashKind::Sha1);
    hasher.update(&pack);
    let trailer = hasher.try_finalize().unwrap();
    pack.extend_from_slice(trailer.as_slice());
    pack
}

fn delta_varint(mut value: usize) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let mut byte = (value & 0x7f) as u8;
        value >>= 7;
        if value != 0 {
            byte |= 0x80;
        }
        out.push(byte);
        if value == 0 {
            return out;
        }
    }
}

fn literal_delta(base_len: usize, result: &[u8]) -> Vec<u8> {
    let mut delta = delta_varint(base_len);
    delta.extend(delta_varint(result.len()));
    for chunk in result.chunks(127) {
        delta.push(chunk.len() as u8);
        delta.extend_from_slice(chunk);
    }
    delta
}

fn valid_history_entries() -> (Vec<(Header, u64, Vec<u8>)>, ObjectId) {
    let note = b"uno\n".to_vec();
    let doc = br#"{"version":3,"title":"T","blocks":[]}"#.to_vec();
    let meta = br#"{"title":"T","version":3}"#.to_vec();
    let note_oid = object_id(ObjectKind::Blob, &note);
    let doc_oid = object_id(ObjectKind::Blob, &doc);
    let meta_oid = object_id(ObjectKind::Blob, &meta);
    let tree = tree_bytes(&[
        ("note.md", note_oid),
        ("doc.json", doc_oid),
        ("meta.json", meta_oid),
    ]);
    let tree_oid = object_id(ObjectKind::Tree, &tree);
    let commit = commit_bytes(&tree_oid, None, "history");
    let commit_oid = object_id(ObjectKind::Commit, &commit);
    let mut entries = Vec::new();
    for (kind, bytes) in [
        (ObjectKind::Blob, note),
        (ObjectKind::Blob, doc),
        (ObjectKind::Blob, meta),
        (ObjectKind::Tree, tree),
        (ObjectKind::Commit, commit),
    ] {
        entries.push((header_for(kind), bytes.len() as u64, bytes));
    }
    (entries, commit_oid)
}

fn base_pack(objects: &[(ObjectKind, Vec<u8>)]) -> Vec<u8> {
    let entries: Vec<(Header, u64, Vec<u8>)> = objects
        .iter()
        .map(|(kind, data)| (header_for(*kind), data.len() as u64, data.clone()))
        .collect();
    raw_pack(&entries)
}

fn bundle_with_pack(main: ObjectId, tip: ObjectId, pack: &[u8]) -> Vec<u8> {
    let main_hex = main.to_hex().to_string();
    let tip_hex = tip.to_hex().to_string();
    let header =
        format!("{main_hex} HEAD\n{main_hex} refs/heads/main\n{tip_hex} refs/capy/tip\n\n");
    let mut out = b"# v2 git bundle\n".to_vec();
    out.extend_from_slice(header.as_bytes());
    out.extend_from_slice(pack);
    out
}

fn sample_bundle() -> Vec<u8> {
    let mut repo = Repository::new();
    checkpoint(
        &mut repo,
        &CheckpointFiles {
            markdown: "uno\n".into(),
            doc_json: r#"{"version":3,"title":"Uno","blocks":[]}"#.into(),
            title: "Uno".into(),
            assets: Vec::new(),
        },
        "first",
        1_700_000_000_000,
    )
    .unwrap();
    export_bundle(&repo).unwrap().unwrap()
}

fn tree_bytes(entries: &[(&str, ObjectId)]) -> Vec<u8> {
    let mut entries: Vec<(&str, ObjectId)> = entries.to_vec();
    entries.sort_by(|left, right| {
        gix_object::tree::name_order(left.0.as_bytes(), false, right.0.as_bytes(), false)
    });
    let mut out = Vec::new();
    for (name, oid) in entries {
        out.extend_from_slice(b"100644 ");
        out.extend_from_slice(name.as_bytes());
        out.push(0);
        out.extend_from_slice(oid.as_slice());
    }
    out
}

fn commit_bytes(tree: &ObjectId, parent: Option<&ObjectId>, message: &str) -> Vec<u8> {
    let mut out = String::new();
    out.push_str(&format!("tree {}\n", tree.to_hex()));
    if let Some(parent) = parent {
        out.push_str(&format!("parent {}\n", parent.to_hex()));
    }
    out.push_str("author capy notes <notes@capy.local> 1700000000 +0000\n");
    out.push_str("committer capy notes <notes@capy.local> 1700000000 +0000\n\n");
    out.push_str(message);
    out.push('\n');
    out.into_bytes()
}

#[test]
fn truncated_pack_and_bad_trailer_give_spanish_errors() {
    let bundle = sample_bundle();
    for cut in [1usize, bundle.len() / 2, bundle.len() - 1] {
        let error = import_bundle(&bundle[..bundle.len() - cut], u64::MAX).unwrap_err();
        assert!(
            error.contains("historial") || error.contains("bundle"),
            "{error}"
        );
        assert!(history_needs(&bundle[..bundle.len() - cut]).is_err());
    }
    let mut wrong = bundle.clone();
    let last = wrong.len() - 1;
    wrong[last] ^= 0xff;
    let error = import_bundle(&wrong, u64::MAX).unwrap_err();
    assert!(error.contains("checksum"), "{error}");
    assert!(history_needs(&wrong).unwrap_err().contains("checksum"));
}

#[test]
fn delta_out_of_bounds_and_cycle_give_spanish_errors() {
    let missing = ObjectId::from_hex(b"1111111111111111111111111111111111111111").unwrap();
    let base_oid = object_id(ObjectKind::Blob, b"hello");
    let delta = vec![5, 2, 0x91, 10, 1];
    let pack = raw_pack(&[
        (Header::Blob, 5, b"hello".to_vec()),
        (
            Header::RefDelta { base_id: base_oid },
            delta.len() as u64,
            delta,
        ),
    ]);
    let out_of_bounds = bundle_with_pack(missing, missing, &pack);
    let error = import_bundle(&out_of_bounds, u64::MAX).unwrap_err();
    assert!(
        error.contains("delta") && (error.contains("rango") || error.contains("inválido")),
        "{error}"
    );

    let x = b"aaaa";
    let y = b"bbbbb";
    let oid_x = object_id(ObjectKind::Blob, x);
    let oid_y = object_id(ObjectKind::Blob, y);
    let mut delta_a = vec![y.len() as u8, x.len() as u8, x.len() as u8];
    delta_a.extend_from_slice(x);
    let mut delta_b = vec![x.len() as u8, y.len() as u8, y.len() as u8];
    delta_b.extend_from_slice(y);
    let cycle = raw_pack(&[
        (
            Header::RefDelta { base_id: oid_y },
            delta_a.len() as u64,
            delta_a,
        ),
        (
            Header::RefDelta { base_id: oid_x },
            delta_b.len() as u64,
            delta_b,
        ),
    ]);
    let cycle_bundle = bundle_with_pack(missing, missing, &cycle);
    let error = import_bundle(&cycle_bundle, u64::MAX).unwrap_err();
    assert!(
        error.contains("delta") && error.contains("ciclo"),
        "{error}"
    );
}

#[test]
fn delta_chain_longer_than_fifty_is_rejected() {
    let missing = ObjectId::from_hex(b"1111111111111111111111111111111111111111").unwrap();
    let mut entries: Vec<(Header, u64, Vec<u8>)> = vec![(Header::Blob, 1, b"a".to_vec())];
    let mut previous = b"a".to_vec();
    let mut previous_oid = object_id(ObjectKind::Blob, &previous);
    for length in 2..=52usize {
        let target = vec![b'a'; length];
        let mut delta = vec![previous.len() as u8, length as u8, length as u8];
        delta.extend_from_slice(&target);
        entries.push((
            Header::RefDelta {
                base_id: previous_oid,
            },
            delta.len() as u64,
            delta,
        ));
        previous = target;
        previous_oid = object_id(ObjectKind::Blob, &previous);
    }
    let pack = raw_pack(&entries);
    let bundle = bundle_with_pack(missing, missing, &pack);
    let error = import_bundle(&bundle, u64::MAX).unwrap_err();
    assert!(
        error.contains("deltas") && error.contains("profunda"),
        "{error}"
    );
}

#[test]
fn huge_declared_size_and_memory_budget_are_rejected_before_materializing() {
    let missing = ObjectId::from_hex(b"1111111111111111111111111111111111111111").unwrap();
    let huge = raw_pack(&[(Header::Blob, 1u64 << 50, Vec::new())]);
    let bundle = bundle_with_pack(missing, missing, &huge);
    let started = Instant::now();
    let error = import_bundle(&bundle, 1024 * 1024).unwrap_err();
    assert!(
        error.contains("tamaño") || error.contains("memoria"),
        "{error}"
    );
    assert!(history_needs(&bundle).is_err());
    assert!(started.elapsed().as_secs() < 2);

    let valid = sample_bundle();
    let needs = history_needs(&valid).unwrap();
    let budget_below_total = needs.bytes.max(needs.payload_bytes) + 1;
    let error = import_bundle(&valid, budget_below_total).unwrap_err();
    assert!(error.contains("memoria"), "{error}");
    let error = import_bundle(&valid, 1).unwrap_err();
    assert!(
        error.contains("tamaño") || error.contains("memoria"),
        "{error}"
    );
}

type TestCommit = (Vec<u8>, Vec<(ObjectKind, Vec<u8>)>, ObjectId);

fn commit_with_tree(
    tree_entries: Vec<(&str, ObjectId)>,
    extra_blobs: Vec<(&str, Vec<u8>)>,
) -> TestCommit {
    let tree = tree_bytes(&tree_entries);
    let tree_oid = object_id(ObjectKind::Tree, &tree);
    let commit = commit_bytes(&tree_oid, None, "history");
    let commit_oid = object_id(ObjectKind::Commit, &commit);
    let mut objects = vec![
        (ObjectKind::Blob, b"uno\n".to_vec()),
        (
            ObjectKind::Blob,
            br#"{"version":3,"title":"T","blocks":[]}"#.to_vec(),
        ),
        (ObjectKind::Blob, br#"{"title":"T","version":3}"#.to_vec()),
    ];
    for (_, bytes) in extra_blobs {
        objects.push((ObjectKind::Blob, bytes));
    }
    objects.push((ObjectKind::Tree, tree));
    objects.push((ObjectKind::Commit, commit));
    let pack = base_pack(&objects);
    (pack, objects, commit_oid)
}

#[test]
fn wrong_tree_shape_sort_order_and_duplicates_are_rejected() {
    let note = object_id(ObjectKind::Blob, b"uno\n");
    let doc = object_id(
        ObjectKind::Blob,
        br#"{"version":3,"title":"T","blocks":[]}"#,
    );
    let meta = object_id(ObjectKind::Blob, br#"{"title":"T","version":3}"#);
    let attr = object_id(ObjectKind::Blob, b"* ident\n");
    let (pack, _, commit_oid) = commit_with_tree(
        vec![
            ("note.md", note),
            ("doc.json", doc),
            ("meta.json", meta),
            (".gitattributes", attr),
        ],
        vec![(".gitattributes", b"* ident\n".to_vec())],
    );
    let bundle = bundle_with_pack(commit_oid, commit_oid, &pack);
    let error = import_bundle(&bundle, u64::MAX).unwrap_err();
    assert!(error.contains("historial inválido"), "{error}");

    let mut raw_tree = Vec::new();
    raw_tree.extend_from_slice(b"100644 note.md\0");
    raw_tree.extend_from_slice(note.as_slice());
    raw_tree.extend_from_slice(b"100644 doc.json\0");
    raw_tree.extend_from_slice(doc.as_slice());
    raw_tree.extend_from_slice(b"100644 meta.json\0");
    raw_tree.extend_from_slice(meta.as_slice());
    let tree_oid = object_id(ObjectKind::Tree, &raw_tree);
    let commit = commit_bytes(&tree_oid, None, "unsorted");
    let commit_oid = object_id(ObjectKind::Commit, &commit);
    let objects = vec![
        (ObjectKind::Blob, b"uno\n".to_vec()),
        (
            ObjectKind::Blob,
            br#"{"version":3,"title":"T","blocks":[]}"#.to_vec(),
        ),
        (ObjectKind::Blob, br#"{"title":"T","version":3}"#.to_vec()),
        (ObjectKind::Tree, raw_tree),
        (ObjectKind::Commit, commit),
    ];
    let pack = base_pack(&objects);
    let bundle = bundle_with_pack(commit_oid, commit_oid, &pack);
    let error = import_bundle(&bundle, u64::MAX).unwrap_err();
    assert!(
        error.contains("orden") || error.contains("historial inválido"),
        "{error}"
    );

    let mut duplicate_tree = Vec::new();
    duplicate_tree.extend_from_slice(b"100644 doc.json\0");
    duplicate_tree.extend_from_slice(doc.as_slice());
    duplicate_tree.extend_from_slice(b"100644 doc.json\0");
    duplicate_tree.extend_from_slice(doc.as_slice());
    duplicate_tree.extend_from_slice(b"100644 meta.json\0");
    duplicate_tree.extend_from_slice(meta.as_slice());
    duplicate_tree.extend_from_slice(b"100644 note.md\0");
    duplicate_tree.extend_from_slice(note.as_slice());
    let tree_oid = object_id(ObjectKind::Tree, &duplicate_tree);
    let commit = commit_bytes(&tree_oid, None, "duplicate");
    let commit_oid = object_id(ObjectKind::Commit, &commit);
    let objects = vec![
        (ObjectKind::Blob, b"uno\n".to_vec()),
        (
            ObjectKind::Blob,
            br#"{"version":3,"title":"T","blocks":[]}"#.to_vec(),
        ),
        (ObjectKind::Blob, br#"{"title":"T","version":3}"#.to_vec()),
        (ObjectKind::Tree, duplicate_tree),
        (ObjectKind::Commit, commit),
    ];
    let pack = base_pack(&objects);
    let bundle = bundle_with_pack(commit_oid, commit_oid, &pack);
    let error = import_bundle(&bundle, u64::MAX).unwrap_err();
    assert!(
        error.contains("duplicada") || error.contains("historial inválido"),
        "{error}"
    );
}

#[test]
fn malformed_pack_entries_under_a_valid_trailer_never_panic() {
    let missing = ObjectId::from_hex(b"1111111111111111111111111111111111111111").unwrap();

    // Truncated compressed entry with a recomputed, valid pack trailer.
    let full = deflate(b"hello");
    let truncated = pack_with_compressed(&[(Header::Blob, 5, full[..1].to_vec())]);
    let truncated_bundle = bundle_with_pack(missing, missing, &truncated);
    let caught = std::panic::catch_unwind(|| import_bundle(&truncated_bundle, u64::MAX));
    let error = caught
        .expect("import_bundle panicked on a truncated entry")
        .unwrap_err();
    assert!(error.contains("historial"), "{error}");

    // Malformed delta instructions (reserved command 0) with a valid trailer.
    let base_oid = object_id(ObjectKind::Blob, b"hello");
    let bad_delta = vec![5, 5, 0];
    let malformed = raw_pack(&[
        (Header::Blob, 5, b"hello".to_vec()),
        (
            Header::RefDelta { base_id: base_oid },
            bad_delta.len() as u64,
            bad_delta,
        ),
    ]);
    let malformed_bundle = bundle_with_pack(missing, missing, &malformed);
    let caught = std::panic::catch_unwind(|| import_bundle(&malformed_bundle, u64::MAX));
    let error = caught
        .expect("import_bundle panicked on a malformed delta")
        .unwrap_err();
    assert!(
        error.contains("historial") || error.contains("delta"),
        "{error}"
    );
}

#[test]
fn fan_out_delta_bundle_decodes_fast_without_rewalking_chains() {
    let (mut entries, commit_oid) = valid_history_entries();
    let base = vec![b'a'; 32];
    let base_oid = object_id(ObjectKind::Blob, &base);
    entries.push((Header::Blob, base.len() as u64, base.clone()));
    let mut previous = base;
    let mut previous_oid = base_oid;
    for step in 0..40usize {
        let result = format!("chain-{step:03}-abcdefghijklmnopqrst").into_bytes();
        let delta = literal_delta(previous.len(), &result);
        entries.push((
            Header::RefDelta {
                base_id: previous_oid,
            },
            delta.len() as u64,
            delta,
        ));
        previous = result;
        previous_oid = object_id(ObjectKind::Blob, &previous);
    }
    let chain_tip_oid = previous_oid;
    for leaf in 0..10_000u32 {
        let result = format!("leaf-{leaf:010}-xx").into_bytes();
        let delta = literal_delta(previous.len(), &result);
        entries.push((
            Header::RefDelta {
                base_id: chain_tip_oid,
            },
            delta.len() as u64,
            delta,
        ));
    }
    let pack = raw_pack(&entries);
    let bundle = bundle_with_pack(commit_oid, commit_oid, &pack);
    let started = Instant::now();
    let repo = import_bundle(&bundle, u64::MAX).unwrap();
    assert_eq!(status(&repo).total, 1);
    assert!(
        started.elapsed().as_secs() < 5,
        "fan-out delta bundle took {:?}",
        started.elapsed()
    );
}

#[test]
fn fan_out_delta_work_exceeding_the_host_budget_is_rejected_in_spanish() {
    let (mut entries, commit_oid) = valid_history_entries();
    let base = vec![b'a'; 2048];
    let base_oid = object_id(ObjectKind::Blob, &base);
    entries.push((Header::Blob, base.len() as u64, base.clone()));
    let mut previous = base;
    let mut previous_oid = base_oid;
    for step in 0..40usize {
        let mut result = previous.clone();
        result[..6].copy_from_slice(format!("{step:06}").as_bytes());
        let delta = literal_delta(previous.len(), &result);
        entries.push((
            Header::RefDelta {
                base_id: previous_oid,
            },
            delta.len() as u64,
            delta,
        ));
        previous = result;
        previous_oid = object_id(ObjectKind::Blob, &previous);
    }
    let chain_tip_oid = previous_oid;
    for leaf in 0..2_000u32 {
        let result = leaf.to_be_bytes().to_vec();
        let delta = literal_delta(previous.len(), &result);
        entries.push((
            Header::RefDelta {
                base_id: chain_tip_oid,
            },
            delta.len() as u64,
            delta,
        ));
    }
    let pack = raw_pack(&entries);
    let bundle = bundle_with_pack(commit_oid, commit_oid, &pack);
    let needs = history_needs(&bundle).unwrap();
    let budget = needs.bytes + needs.payload_bytes + needs.compressed_bytes;
    let started = Instant::now();
    let error = import_bundle(&bundle, budget).unwrap_err();
    assert!(error.contains("historial"), "{error}");
    assert!(
        error.contains("memoria") || error.contains("trabajo"),
        "{error}"
    );
    assert!(started.elapsed().as_secs() < 5);
}

#[test]
fn more_than_twenty_thousand_objects_warn_but_import_when_the_host_budget_allows() {
    let (mut entries, commit_oid) = valid_history_entries();
    for index in 0..20_001u32 {
        let blob = format!("obj-{index:06}");
        entries.push((Header::Blob, blob.len() as u64, blob.into_bytes()));
    }
    let pack = raw_pack(&entries);
    let bundle = bundle_with_pack(commit_oid, commit_oid, &pack);
    let needs = history_needs(&bundle).unwrap();
    assert!(needs.objects > 20_000);
    assert!(
        needs
            .warnings
            .iter()
            .any(|warning| warning.contains("20 000")),
        "{:?}",
        needs.warnings
    );
    let budget = needs.bytes + needs.payload_bytes + needs.compressed_bytes;
    let repo = import_bundle(&bundle, budget).unwrap();
    assert_eq!(status(&repo).total, 1);
}

#[test]
fn four_hundred_commits_sharing_a_100k_assets_tree_finish_quickly() {
    let asset = b"asset".to_vec();
    let asset_oid = object_id(ObjectKind::Blob, &asset);
    let mut assets_tree = Vec::with_capacity(100_000 * 36);
    for index in 0..100_000u32 {
        assets_tree.extend_from_slice(b"100644 f");
        assets_tree.extend_from_slice(format!("{index:06}").as_bytes());
        assets_tree.push(0);
        assets_tree.extend_from_slice(asset_oid.as_slice());
    }
    let assets_oid = object_id(ObjectKind::Tree, &assets_tree);
    let note = b"nota\n".to_vec();
    let note_oid = object_id(ObjectKind::Blob, &note);
    let meta = br#"{"title":"T","version":3}"#.to_vec();
    let meta_oid = object_id(ObjectKind::Blob, &meta);

    let mut objects: Vec<(ObjectKind, Vec<u8>)> = vec![
        (ObjectKind::Blob, asset.clone()),
        (ObjectKind::Blob, note.clone()),
        (ObjectKind::Blob, meta.clone()),
        (ObjectKind::Tree, assets_tree),
    ];
    let mut parent: Option<ObjectId> = None;
    let mut tip = None;
    for index in 0..400u32 {
        let doc = format!(r#"{{"version":3,"title":"c{index}","blocks":[]}}"#).into_bytes();
        let doc_oid = object_id(ObjectKind::Blob, &doc);
        objects.push((ObjectKind::Blob, doc));
        let mut root_entries: Vec<u8> = Vec::new();
        let mut entries: Vec<(&[u8], ObjectId)> = vec![
            (b"assets".as_slice(), assets_oid),
            (b"doc.json".as_slice(), doc_oid),
            (b"meta.json".as_slice(), meta_oid),
            (b"note.md".as_slice(), note_oid),
        ];
        entries.sort_by(|left, right| {
            gix_object::tree::name_order(
                left.0,
                left.0 == b"assets".as_slice(),
                right.0,
                right.0 == b"assets".as_slice(),
            )
        });
        for (name, oid) in entries {
            if name == b"assets" {
                root_entries.extend_from_slice(b"40000 ");
            } else {
                root_entries.extend_from_slice(b"100644 ");
            }
            root_entries.extend_from_slice(name);
            root_entries.push(0);
            root_entries.extend_from_slice(oid.as_slice());
        }
        let root_oid = object_id(ObjectKind::Tree, &root_entries);
        objects.push((ObjectKind::Tree, root_entries));
        let mut commit = String::new();
        commit.push_str(&format!("tree {}\n", root_oid.to_hex()));
        if let Some(parent) = parent {
            commit.push_str(&format!("parent {}\n", parent.to_hex()));
        }
        commit.push_str("author capy notes <notes@capy.local> 1700000000 +0000\n");
        commit.push_str("committer capy notes <notes@capy.local> 1700000000 +0000\n\n");
        commit.push_str(&format!("c{index}\n"));
        let commit_bytes = commit.into_bytes();
        let commit_oid = object_id(ObjectKind::Commit, &commit_bytes);
        objects.push((ObjectKind::Commit, commit_bytes));
        parent = Some(commit_oid);
        tip = Some(commit_oid);
    }
    let tip = tip.unwrap();
    let main = tip;
    let pack = base_pack(&objects);
    let bundle = bundle_with_pack(main, tip, &pack);
    let started = Instant::now();
    let repo = import_bundle(&bundle, u64::MAX).unwrap();
    let elapsed = started.elapsed();
    assert_eq!(status(&repo).total, 400);
    assert!(
        elapsed.as_secs() < 5,
        "import of 400 commits sharing a 100k-entry assets tree took {elapsed:?}"
    );
}

#[test]
fn many_tiny_objects_with_a_small_budget_fail_with_a_spanish_memory_error() {
    use carpinote_history::OBJECT_OVERHEAD_BYTES;
    let (mut entries, commit_oid) = valid_history_entries();
    for index in 0..5_000u32 {
        let blob = vec![(index % 251) as u8, (index / 251) as u8];
        entries.push((Header::Blob, blob.len() as u64, blob));
    }
    let pack = raw_pack(&entries);
    let bundle = bundle_with_pack(commit_oid, commit_oid, &pack);
    let needs = history_needs(&bundle).unwrap();
    assert!(needs.objects >= 5_000);
    let overhead = needs.objects as u64 * OBJECT_OVERHEAD_BYTES;
    assert!(needs.bytes > overhead);
    let content_budget = needs
        .bytes
        .saturating_sub(overhead)
        .saturating_add(needs.payload_bytes)
        .saturating_add(needs.compressed_bytes);
    let started = Instant::now();
    let error = import_bundle(&bundle, content_budget).unwrap_err();
    assert!(error.contains("historial"), "{error}");
    assert!(
        error.contains("memoria") || error.contains("demasiados objetos"),
        "{error}"
    );
    assert!(started.elapsed().as_secs() < 5);
}
