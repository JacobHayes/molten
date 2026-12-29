//! The menu on a computer: the forges with a key each, and what a browser would have around a page.
use crate::{Client, at_forge, frame, frame::How};
use tauri::{
    AppHandle, Manager,
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
};

/// The forges as `Book::places` has them.
pub type Places = Vec<(String, Option<String>, String)>;

pub fn draw(app: &AppHandle) -> tauri::Result<()> {
    let client = app.state::<Client>();
    let places = client.book.lock().unwrap().places();
    if client.drawn.lock().unwrap().as_ref() == Some(&places) {
        return Ok(());
    }
    let titles: Vec<_> = client.book.lock().unwrap().servers.iter().map(|s| (s.id.clone(), s.title.clone())).collect();
    let menu = Menu::default(app)?;
    let item = |id: &str, words: &str, keys: Option<&str>| MenuItem::with_id(app, id, words, true, keys);
    let page = Submenu::with_items(
        app,
        "Page",
        true,
        &[&item("back", "Back", Some("CmdOrCtrl+["))?, &item("forward", "Forward", Some("CmdOrCtrl+]"))?, &item("reload", "Reload", Some("CmdOrCtrl+R"))?],
    )?;
    let list = Submenu::with_items(app, "Forges", true, &[&item("list", "Switch Forge\u{2026}", Some("CmdOrCtrl+Shift+K"))?])?;
    let mut under = None;
    for (n, (server, forge, title)) in places.iter().enumerate() {
        if under != Some(server) {
            under = Some(server);
            list.append(&PredefinedMenuItem::separator(app)?)?;
            // Which server it is matters to whoever has more than one.
            if titles.len() > 1 && forge.is_some() {
                let title = titles.iter().find(|(id, _)| id == server).map_or("", |(_, title)| title);
                list.append(&MenuItem::with_id(app, format!("of:{server}"), title, false, None::<&str>)?)?;
            }
        }
        let keys = (n < 9).then(|| format!("CmdOrCtrl+{}", n + 1));
        list.append(&item(&format!("open:{server}:{}", forge.as_deref().unwrap_or_default()), title, keys.as_deref())?)?;
    }
    menu.append(&page)?;
    menu.append(&list)?;
    app.set_menu(menu)?;
    *client.drawn.lock().unwrap() = Some(places);
    Ok(())
}

pub fn chosen(app: &AppHandle, id: &str) {
    if id == "list" {
        // The same keys put it away again.
        let is_there = app.get_webview_window(frame::MAIN).is_some_and(|w| w.is_focused().unwrap_or(false));
        if !(is_there && frame::leave_list(app)) {
            frame::show_list(app);
        }
        return;
    }
    if let Some((server, forge)) = id.strip_prefix("open:").and_then(|to| to.split_once(':')) {
        let (app, server, hash) = (app.clone(), server.to_string(), at_forge(Some(forge).filter(|f| !f.is_empty())));
        tauri::async_runtime::spawn(async move {
            if let Err(words) = crate::visit(&app, &server, How { hash, ..How::default() }).await {
                crate::tell(&app, words);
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
