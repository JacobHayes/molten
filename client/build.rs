fn main() {
    // Naming the commands puts them behind permissions, so that only what `capabilities/` lists may call them.
    let commands = tauri_build::AppManifest::new().commands(&["start", "servers", "add", "open", "remove"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands)).expect("the client's configuration");
}
