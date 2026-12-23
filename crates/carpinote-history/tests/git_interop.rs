use carpinote_history::{
    checkpoint, export_bundle, export_bundle_with_stats, history_needs, import_bundle, jump,
    status, trim, CheckpointAsset, CheckpointFiles, ObjectKind, Repository,
};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

fn git_available() -> bool {
    Command::new("git")
        .arg("--version")
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

fn skip_without_git(test: &str) -> bool {
    if git_available() {
        return false;
    }
    eprintln!("saltando {test}: git no está disponible en este entorno");
    true
}

fn temp_dir(tag: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!("carpinote-history-{tag}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&path);
    fs::create_dir_all(&path).unwrap();
    path
}

fn run_git(dir: &Path, args: &[&str]) -> std::process::Output {
    Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .unwrap()
}

fn git_ok(dir: &Path, args: &[&str]) -> String {
    let output = run_git(dir, args);
    assert!(
        output.status.success(),
        "git {args:?} falló: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

fn git_clone(args: &[&str]) -> std::process::Output {
    Command::new("git")
        .args(["-c", "core.autocrlf=false", "clone"])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .unwrap()
}

fn init_repo(dir: &Path) {
    fs::create_dir_all(dir).unwrap();
    git_ok(dir, &["init", "-q", "-b", "main"]);
    git_ok(dir, &["config", "user.name", "capy notes"]);
    git_ok(dir, &["config", "user.email", "notes@capy.local"]);
    git_ok(dir, &["config", "core.autocrlf", "false"]);
}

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

fn expected_objects(build: &Path) -> Vec<(String, String, u64)> {
    let listing = git_ok(build, &["cat-file", "--batch-all-objects", "--batch-check"]);
    let mut objects: Vec<(String, String, u64)> = listing
        .lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            Some((
                parts.next()?.to_string(),
                parts.next()?.to_string(),
                parts.next()?.parse().ok()?,
            ))
        })
        .collect();
    objects.sort();
    objects
}

fn actual_objects(repo: &Repository) -> Vec<(String, String, u64)> {
    let mut objects: Vec<(String, String, u64)> = repo
        .object_ids()
        .into_iter()
        .map(|oid| {
            let (kind, data) = repo.object(&oid).unwrap();
            let kind = match kind {
                ObjectKind::Commit => "commit",
                ObjectKind::Tree => "tree",
                ObjectKind::Blob => "blob",
                ObjectKind::Tag => "tag",
            };
            (
                oid.to_hex().to_string(),
                kind.to_string(),
                data.len() as u64,
            )
        })
        .collect();
    objects.sort();
    objects
}

fn build_twenty_commit_repo(dir: &Path) -> PathBuf {
    let build = dir.join("build");
    init_repo(&build);
    for index in 1..=20 {
        let mut doc = String::from(r#"{"version":3,"title":"T","blocks":[],"lines":["#);
        for line in 1..=index {
            if line > 1 {
                doc.push(',');
            }
            doc.push_str(&format!("\"line {line}\""));
        }
        doc.push_str("]}\n");
        fs::write(build.join("note.md"), "# T\n").unwrap();
        fs::write(build.join("doc.json"), doc).unwrap();
        fs::write(build.join("meta.json"), r#"{"version":3,"title":"T"}"#).unwrap();
        git_ok(&build, &["add", "-A"]);
        git_ok(&build, &["commit", "-q", "-m", &format!("commit {index}")]);
    }
    git_ok(&build, &["update-ref", "refs/capy/tip", "main"]);
    build
}

#[test]
fn own_bundle_passes_git_bundle_verify_and_git_clone_restores_main() {
    if skip_without_git("own_bundle_passes_git_bundle_verify_and_git_clone_restores_main") {
        return;
    }
    let dir = temp_dir("own-bundle");
    let mut repo = Repository::new();
    let first = checkpoint(
        &mut repo,
        &files("uno", &[("01-foto.png", b"\x89PNGdata")]),
        "first",
        1_700_000_000_000,
    )
    .unwrap()
    .unwrap();
    let second = checkpoint(
        &mut repo,
        &files("dos", &[("01-foto.png", b"\x89PNGother")]),
        "second",
        1_700_000_060_000,
    )
    .unwrap()
    .unwrap();
    let bundle = export_bundle(&repo).unwrap().unwrap();
    let bundle_path = dir.join("own.bundle");
    fs::write(&bundle_path, &bundle).unwrap();

    let verify_dir = dir.join("verify");
    init_repo(&verify_dir);
    let verify = run_git(
        &verify_dir,
        &["bundle", "verify", bundle_path.to_str().unwrap()],
    );
    assert!(
        verify.status.success(),
        "git bundle verify: {}",
        String::from_utf8_lossy(&verify.stderr)
    );
    let verify_text = format!(
        "{}{}",
        String::from_utf8_lossy(&verify.stdout),
        String::from_utf8_lossy(&verify.stderr)
    );
    assert!(verify_text.contains("is okay"), "{verify_text}");

    let clone_dir = dir.join("clone");
    let clone = git_clone(&[
        "-q",
        bundle_path.to_str().unwrap(),
        clone_dir.to_str().unwrap(),
    ]);
    assert!(
        clone.status.success(),
        "git clone: {}",
        String::from_utf8_lossy(&clone.stderr)
    );
    assert_eq!(git_ok(&clone_dir, &["rev-parse", "HEAD"]), second);
    assert_eq!(
        fs::read_to_string(clone_dir.join("note.md")).unwrap(),
        "dos\n"
    );
    assert_eq!(
        fs::read(clone_dir.join("assets/01-foto.png")).unwrap(),
        b"\x89PNGother"
    );

    let jumped = jump(&mut repo, &first).unwrap();
    assert_eq!(jumped.markdown, "uno\n");
    let jumped_bundle = export_bundle(&repo).unwrap().unwrap();
    let jumped_path = dir.join("jumped.bundle");
    fs::write(&jumped_path, &jumped_bundle).unwrap();
    let jumped_clone = dir.join("clone-jumped");
    let clone = git_clone(&[
        "-q",
        jumped_path.to_str().unwrap(),
        jumped_clone.to_str().unwrap(),
    ]);
    assert!(
        clone.status.success(),
        "git clone jumped: {}",
        String::from_utf8_lossy(&clone.stderr)
    );
    assert_eq!(
        fs::read_to_string(jumped_clone.join("note.md")).unwrap(),
        "uno\n"
    );
    assert_eq!(git_ok(&jumped_clone, &["rev-parse", "HEAD"]), first);
}

#[test]
fn git_bundle_with_ofs_deltas_imports_matches_cat_file_and_reexports_without_deflating() {
    if skip_without_git(
        "git_bundle_with_ofs_deltas_imports_matches_cat_file_and_reexports_without_deflating",
    ) {
        return;
    }
    let dir = temp_dir("ofs-deltas");
    let build = build_twenty_commit_repo(&dir);
    let bundle_path = dir.join("ofs.bundle");
    git_ok(
        &build,
        &[
            "bundle",
            "create",
            "-q",
            bundle_path.to_str().unwrap(),
            "main",
            "refs/capy/tip",
        ],
    );
    let bundle = fs::read(&bundle_path).unwrap();
    let repo = import_bundle(&bundle, u64::MAX).unwrap();
    let expected = expected_objects(&build);
    assert_eq!(actual_objects(&repo), expected);
    let state = status(&repo);
    assert_eq!(state.total, 20);
    assert_eq!(state.commits[0].message, "commit 20");
    let needs = history_needs(&bundle).unwrap();
    assert_eq!(needs.objects, expected.len());
    assert!(needs.bytes > 0 && needs.payload_bytes > 0);

    let (exported, stats) = export_bundle_with_stats(&repo).unwrap().unwrap();
    assert_eq!(stats.deflated, 0);
    assert_eq!(stats.reused, expected.len());
    let exported_path = dir.join("reexported.bundle");
    fs::write(&exported_path, &exported).unwrap();
    let verify = run_git(
        &build,
        &["bundle", "verify", exported_path.to_str().unwrap()],
    );
    assert!(
        verify.status.success(),
        "git bundle verify: {}",
        String::from_utf8_lossy(&verify.stderr)
    );
    let reimported = import_bundle(&exported, u64::MAX).unwrap();
    assert_eq!(actual_objects(&reimported), expected);
}

#[test]
fn git_pack_with_ref_deltas_imports_and_matches_git_cat_file() {
    if skip_without_git("git_pack_with_ref_deltas_imports_and_matches_git_cat_file") {
        return;
    }
    let dir = temp_dir("ref-deltas");
    let build = build_twenty_commit_repo(&dir);
    let objects = git_ok(&build, &["rev-list", "--objects", "--all"]);
    let mut child = Command::new("git")
        .arg("-C")
        .arg(&build)
        .args(["pack-objects", "--stdout"])
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(objects.as_bytes())
        .unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(
        output.status.success(),
        "git pack-objects: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let pack = output.stdout;
    let main = git_ok(&build, &["rev-parse", "main"]);
    let tip = git_ok(&build, &["rev-parse", "refs/capy/tip"]);
    let header =
        format!("# v2 git bundle\n{main} HEAD\n{main} refs/heads/main\n{tip} refs/capy/tip\n\n");
    let mut bundle = header.into_bytes();
    bundle.extend_from_slice(&pack);
    let repo = import_bundle(&bundle, u64::MAX).unwrap();
    assert_eq!(actual_objects(&repo), expected_objects(&build));
    assert_eq!(status(&repo).total, 20);
    assert_eq!(status(&repo).commits[0].message, "commit 20");
    let needs = history_needs(&bundle).unwrap();
    assert_eq!(needs.objects, expected_objects(&build).len());
}

#[test]
fn capy_fixture_bundle_imports_with_its_two_commits_and_trailers() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let bundle =
        fs::read(dir.join("../carpinote-core/tests/fixtures/v3-history/files/history.bundle"))
            .unwrap();
    let repo = import_bundle(&bundle, u64::MAX).unwrap();
    let state = status(&repo);
    assert_eq!(state.total, 2);
    assert_eq!(state.commits[0].message, "Con historial");
    assert_eq!(state.commits[1].message, "Primera versión");
    assert!(state.commits[0].trailers.is_empty());
    assert!(state.commits[1].trailers.is_empty());
    let tip = state.commits[0].id.clone();
    let mut repo = repo;
    let files = jump(&mut repo, &tip).unwrap();
    let input: serde_json::Value = serde_json::from_slice(
        &fs::read(dir.join("../carpinote-core/tests/fixtures/v3-history/input.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(files.markdown, input["markdown"].as_str().unwrap());
    assert_eq!(files.doc_json.as_deref(), input["docJson"].as_str());
    let needs = history_needs(&bundle).unwrap();
    assert_eq!(needs.objects, 10);
    assert!(needs.bytes > 0 && needs.payload_bytes > 0);
}

#[test]
fn fixture_inputs_build_the_capy_tree_id() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let input: serde_json::Value = serde_json::from_slice(
        &fs::read(dir.join("../carpinote-core/tests/fixtures/v3-history/input.json")).unwrap(),
    )
    .unwrap();
    let files = CheckpointFiles {
        markdown: input["markdown"].as_str().unwrap().to_string(),
        doc_json: input["docJson"].as_str().unwrap().to_string(),
        title: input["title"].as_str().unwrap().to_string(),
        assets: Vec::new(),
    };
    let mut repo = Repository::new();
    let commit = checkpoint(&mut repo, &files, "Con historial", 1_700_000_000_000)
        .unwrap()
        .unwrap();
    let oid = carpinote_history::ObjectId::from_hex(commit.as_bytes()).unwrap();
    let (kind, data) = repo.object(&oid).unwrap();
    assert_eq!(kind, ObjectKind::Commit);
    let text = String::from_utf8_lossy(data);
    let tree = text.lines().next().unwrap().strip_prefix("tree ").unwrap();
    assert_eq!(tree, "962d5660279a146699e35ca7036513932c00e3bc");
}

#[test]
fn trim_matches_capy_on_an_85_commit_history() {
    if skip_without_git("trim_matches_capy_on_an_85_commit_history") {
        return;
    }
    let dir = temp_dir("trim-parity");
    let build = dir.join("build");
    init_repo(&build);
    let base_time = 1_700_000_000u64;
    for index in 0..85u64 {
        fs::write(build.join("note.md"), format!("v{index}\n")).unwrap();
        fs::write(
            build.join("doc.json"),
            format!(r#"{{"version":3,"title":"edit {index}","blocks":[]}}"#),
        )
        .unwrap();
        fs::write(
            build.join("meta.json"),
            format!("{{\n  \"title\": \"edit {index}\",\n  \"version\": 3\n}}"),
        )
        .unwrap();
        git_ok(&build, &["add", "-A"]);
        let date = format!("@{} +0000", base_time + index);
        let output = Command::new("git")
            .arg("-C")
            .arg(&build)
            .args(["commit", "-q", "-m", &format!("edit {index}")])
            .env("GIT_AUTHOR_DATE", &date)
            .env("GIT_COMMITTER_DATE", &date)
            .output()
            .unwrap();
        assert!(output.status.success());
    }
    git_ok(&build, &["update-ref", "refs/capy/tip", "main"]);
    let bundle_path = dir.join("history.bundle");
    git_ok(
        &build,
        &[
            "bundle",
            "create",
            "-q",
            bundle_path.to_str().unwrap(),
            "main",
            "refs/capy/tip",
        ],
    );
    let bundle = fs::read(&bundle_path).unwrap();
    let mut repo = import_bundle(&bundle, u64::MAX).unwrap();
    assert_eq!(status(&repo).total, 85);
    trim(&mut repo, 80).unwrap();
    let state = status(&repo);
    assert_eq!(state.total, 80);
    assert_eq!(state.commits[0].message, "edit 84");
    assert_eq!(state.commits[79].message, "edit 5");

    let capy = dir.join("capy-trim");
    let clone = git_clone(&[
        "-q",
        "--no-local",
        build.to_str().unwrap(),
        capy.to_str().unwrap(),
    ]);
    assert!(
        clone.status.success(),
        "git clone: {}",
        String::from_utf8_lossy(&clone.stderr)
    );
    git_ok(&capy, &["config", "user.name", "capy notes"]);
    git_ok(&capy, &["config", "user.email", "notes@capy.local"]);
    git_ok(&capy, &["update-ref", "refs/capy/tip", "main"]);
    let list = git_ok(&capy, &["rev-list", "--reverse", "refs/capy/tip"]);
    let all: Vec<&str> = list.lines().collect();
    let keep = &all[all.len() - 80..];
    let main = git_ok(&capy, &["rev-parse", "main"]);
    let mut parent: Option<String> = None;
    let mut new_main: Option<String> = None;
    for hash in keep {
        let info = git_ok(&capy, &["log", "-1", "--format=%ct%x1f%s", hash]);
        let (at, message) = info.split_once('\x1f').unwrap();
        let tree = format!("{hash}^{{tree}}");
        let mut args = vec!["commit-tree", tree.as_str(), "-m", message];
        if let Some(parent) = parent.as_deref() {
            args.extend(["-p", parent]);
        }
        let date = format!("@{at} +0000");
        let output = Command::new("git")
            .arg("-C")
            .arg(&capy)
            .args(&args)
            .env("GIT_AUTHOR_DATE", &date)
            .env("GIT_COMMITTER_DATE", &date)
            .output()
            .unwrap();
        assert!(output.status.success());
        let rewritten = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if *hash == main {
            new_main = Some(rewritten.clone());
        }
        parent = Some(rewritten);
    }
    let tip = parent.unwrap();
    let main_target = new_main.unwrap_or_else(|| tip.clone());
    git_ok(&capy, &["update-ref", "refs/heads/main", &main_target]);
    git_ok(&capy, &["update-ref", "refs/capy/tip", &tip]);

    let capy_log = git_ok(
        &capy,
        &["log", "-n80", "--format=%H%x1f%ct%x1f%s", "refs/capy/tip"],
    );
    let expected: Vec<(String, u64, String)> = capy_log
        .lines()
        .map(|line| {
            let mut parts = line.split('\x1f');
            (
                parts.next().unwrap().to_string(),
                parts.next().unwrap().parse::<u64>().unwrap(),
                parts.next().unwrap().to_string(),
            )
        })
        .collect();
    assert_eq!(state.commits.len(), expected.len());
    for (actual, (id, seconds, message)) in state.commits.iter().zip(&expected) {
        assert_eq!(actual.id, *id);
        assert_eq!(actual.time, seconds * 1000);
        assert_eq!(actual.message, *message);
    }
    assert_eq!(state.current.as_deref(), Some(main_target.as_str()));
    assert_eq!(
        repo.main.map(|oid| oid.to_hex().to_string()),
        Some(main_target)
    );
    assert_eq!(repo.tip.map(|oid| oid.to_hex().to_string()), Some(tip));
}
