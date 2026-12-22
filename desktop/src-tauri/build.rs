fn main() {
    // Listing the commands makes each one need a permission (capabilities/main.json).
    let commands = tauri_build::AppManifest::new().commands(&["run_claude", "cancel_claude"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands)).expect("build script failed");
}
