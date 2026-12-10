fn main() {
    embed_antigravity_hans();
    // Tauri 默认只追踪配置；原生资源也需显式追踪，否则替换图标后增量构建仍可能沿用旧 EXE 图标。
    for icon in [
        "icons/icon.ico",
        "icons/icon.png",
        "icons/icon-macos.png",
        "icons/tray-template.png",
    ] {
        println!("cargo:rerun-if-changed={icon}");
    }
    let windows = tauri_build::WindowsAttributes::new()
        .app_manifest(include_str!("windows-app-manifest.xml"));
    let attrs = tauri_build::Attributes::new().windows_attributes(windows);
    tauri_build::try_build(attrs).expect("failed to run Tauri build script");
}

fn embed_antigravity_hans() {
    // 路径指向当前构建目标对应的 v0.5.7 附件，可从仓库外提供。
    const BUNDLE_PATH: &str = "ROSECODE_ANTIGRAVITY_HANS";
    println!("cargo:rerun-if-env-changed={BUNDLE_PATH}");
    let out =
        std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("antigravity-hans.bin");
    if let Some(source) = std::env::var_os(BUNDLE_PATH).filter(|path| !path.is_empty()) {
        let source = std::path::PathBuf::from(source);
        println!("cargo:rerun-if-changed={}", source.display());
        std::fs::copy(&source, out).unwrap_or_else(|error| {
            panic!(
                "could not bundle Antigravity-Hans from {}: {error}",
                source.display()
            );
        });
    } else {
        std::fs::write(out, []).expect("could not initialize optional Antigravity-Hans resource");
    }
}
