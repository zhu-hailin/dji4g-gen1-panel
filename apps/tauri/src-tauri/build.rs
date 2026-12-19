fn main() {
    // Embedding is done by tauri::generate_context! below. Watch the complete asset tree,
    // not only its directory: bundlers often replace files in place with unchanged dir mtimes.
    watch_frontend(std::path::Path::new("../dist"));

    println!("cargo:rerun-if-env-changed=DJI4G_OFFLINE_ZIP");
    println!("cargo:rerun-if-env-changed=DJI4G_OFFLINE_SHA256");
    // Port of the old panel's build-time offline payload embedding.  The Tauri crate does not
    // consume this runtime table yet (the legacy updater is intentionally not linked here).
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    let bundle = if let Some(path) = std::env::var_os("DJI4G_OFFLINE_ZIP") {
        println!("cargo:rerun-if-changed={}", path.to_string_lossy());
        let hash = std::env::var("DJI4G_OFFLINE_SHA256").expect("offline payload hash required");
        assert!(hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()));
        let copied = out.join("offline-payload.zip");
        std::fs::copy(path, &copied).expect("copy offline payload");
        format!(
            "const PAYLOAD: &[u8] = include_bytes!({:?});\nconst HASH: &str = {:?};\n",
            copied, hash
        )
    } else {
        "const PAYLOAD: &[u8] = &[];\nconst HASH: &str = \"\";\n".to_owned()
    };
    std::fs::write(out.join("offline_bundle.rs"), bundle).unwrap();
    println!("cargo:rerun-if-env-changed=DJI4G_STANDALONE_DIR");
    println!("cargo:rerun-if-env-changed=DJI4G_STANDALONE_ID");
    let mut standalone = String::from("const FILES: &[(&str, &[u8])] = &[\n");
    let mut identity = String::new();
    if let Some(directory) = std::env::var_os("DJI4G_STANDALONE_DIR") {
        let directory = std::path::PathBuf::from(directory).canonicalize().unwrap();
        identity = std::env::var("DJI4G_STANDALONE_ID").expect("standalone identity required");
        assert!(identity.len() == 64 && identity.bytes().all(|b| b.is_ascii_hexdigit()));
        embed_directory(&directory, &directory, &mut standalone);
    }
    standalone.push_str(&format!("];\nconst BUNDLE_ID: &str = {identity:?};\n"));
    std::fs::write(out.join("standalone_bundle.rs"), standalone).unwrap();
    tauri_build::build();
}

fn watch_frontend(path: &std::path::Path) {
    println!("cargo:rerun-if-changed={}", path.display());
    let Ok(entries) = std::fs::read_dir(path) else {
        return;
    };
    for entry in entries.flatten() {
        let entry_path = entry.path();
        if entry_path.is_dir() {
            watch_frontend(&entry_path);
        } else {
            println!("cargo:rerun-if-changed={}", entry_path.display());
        }
    }
}

// Same canonical relative-path layout as the old script; read-only recursion, symlinks rejected.
fn embed_directory(root: &std::path::Path, dir: &std::path::Path, source: &mut String) {
    println!("cargo:rerun-if-changed={}", dir.display());
    let mut entries: Vec<_> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap())
        .collect();
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        let path = entry.path();
        let kind = entry.file_type().unwrap();
        assert!(!kind.is_symlink(), "payload cannot contain symlinks");
        if kind.is_dir() {
            embed_directory(root, &path, source);
        } else {
            assert!(kind.is_file());
            println!("cargo:rerun-if-changed={}", path.display());
            let name = path
                .strip_prefix(root)
                .unwrap()
                .to_str()
                .unwrap()
                .replace('\\', "/");
            source.push_str(&format!("({name:?}, include_bytes!({path:?})),\n"));
        }
    }
}
