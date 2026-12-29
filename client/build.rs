fn main() {
    // Naming the commands puts them behind permissions, so that only what `capabilities/` lists may call them.
    let commands = tauri_build::AppManifest::new().commands(&["start", "list", "add", "open", "make", "answer", "remove", "leave"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands)).expect("the client's configuration");
}
