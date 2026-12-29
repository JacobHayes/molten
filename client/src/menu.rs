//! The menu on a computer: the servers with a key each, and what a browser would have around a page.
use crate::{Client, frame};
use tauri::{
    AppHandle, Manager,
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
};

pub fn draw(app: &AppHandle) -> tauri::Result<()> {
    let client = app.state::<Client>();
    let servers: Vec<_> = client.book.lock().unwrap().servers.iter().map(|s| (s.id.clone(), s.title.clone())).collect();
    if client.drawn.lock().unwrap().as_ref() == Some(&servers) {
        return Ok(());
    }
    let menu = Menu::default(app)?;
    let item = |id: &str, words: &str, keys: Option<&str>| MenuItem::with_id(app, id, words, true, keys);
    let page = Submenu::with_items(
        app,
        "Page",
        true,
        &[&item("back", "Back", Some("CmdOrCtrl+["))?, &item("forward", "Forward", Some("CmdOrCtrl+]"))?, &item("reload", "Reload", Some("CmdOrCtrl+R"))?],
    )?;
    let list = Submenu::with_items(app, "Servers", true, &[&item("servers", "Servers\u{2026}", Some("CmdOrCtrl+Shift+S"))?, &PredefinedMenuItem::separator(app)?])?;
    for (n, (id, title)) in servers.iter().enumerate() {
        let keys = (n < 9).then(|| format!("CmdOrCtrl+{}", n + 1));
        list.append(&item(&format!("open:{id}"), title, keys.as_deref())?)?;
    }
    menu.append(&page)?;
    menu.append(&list)?;
    app.set_menu(menu)?;
    *client.drawn.lock().unwrap() = Some(servers);
    Ok(())
}

pub fn chosen(app: &AppHandle, id: &str) {
    if id == "servers" {
        return frame::show_servers(app);
    }
    if let Some(id) = id.strip_prefix("open:") {
        let (app, id) = (app.clone(), id.to_string());
        tauri::async_runtime::spawn(async move {
            if let Err(words) = crate::visit(&app, &id).await {
                *app.state::<Client>().trouble.lock().unwrap() = Some(words);
                frame::show_servers(&app);
            }
        });
        return;
    }
    let Some(window) = app.webview_windows().into_values().find(|w| w.is_focused().unwrap_or(false)) else { return };
    let _ = match id {
        "back" => window.eval("history.back()"),
        "forward" => window.eval("history.forward()"),
        "reload" => window.reload(),
        _ => Ok(()),
    };
}
