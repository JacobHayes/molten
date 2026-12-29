//! The webviews that a server's own shell is shown in, and where they may go.
//!
//! What a server sends is a guest. It can call none of the client's commands (`capabilities/` names no remote
//! address, and Tauri refuses whatever is not named). What it can do is go somewhere, which `whither` decides.
use crate::{Client, dialogs, servers::Server};
use std::{
    path::PathBuf,
    sync::atomic::Ordering,
    time::{Duration, Instant},
};
use tauri::{
    AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    webview::{DownloadEvent, NewWindowResponse},
};
use tauri_plugin_opener::OpenerExt;

/// The window of the servers screen. On a phone, which has one window, the servers' own shells are shown in it too.
pub const MAIN: &str = "main";

/// What a page asks for by going to `molten://…`. The way back is all there is. A link from outside, or a verb that
/// gives something away, would come in here, and needs more proof than `key`.
const SCHEME: &str = "molten";

#[derive(Debug, PartialEq)]
enum Way {
    /// It is the same server, or the client's own screen.
    Stay,
    /// To the servers screen.
    Servers,
    /// It is not this server's, and is for the browser of the system.
    Out,
    /// Nowhere.
    No,
}

/// Where a webview that shows `server` (or the client's own screen) may go. It is asked about frames inside a page
/// as well, and cannot tell them from the page. `key` is what the client's script in a page says with its verbs.
fn whither(url: &Url, server: Option<&Url>, key: &str) -> Way {
    match url.scheme() {
        "about" | "blob" | "data" => Way::Stay,
        "http" | "https" if server.is_some_and(|s| s.origin() == url.origin()) => Way::Stay,
        // The servers screen itself, which a window that shows a server never becomes, but a phone's one webview does.
        "tauri" if server.is_none() || cfg!(mobile) => Way::Stay,
        "http" | "https" if url.host_str() == Some("tauri.localhost") && (cfg!(target_os = "android") || (cfg!(windows) && server.is_none())) => Way::Stay,
        "http" | "https" | "mailto" | "tel" => Way::Out,
        SCHEME if url.host_str() == Some("servers") && url.query() == Some(key) => Way::Servers,
        _ => Way::No,
    }
}

/// Whether a webview goes to `url` itself. If not, whatever else is to be done about it is done.
fn may_go(app: &AppHandle, url: &Url, server: Option<&Url>) -> bool {
    match whither(url, server, &app.state::<Client>().key) {
        Way::Stay => return true,
        Way::Servers => {
            let app = app.clone();
            // The webview waits for this answer, and cannot be told to go elsewhere meanwhile.
            tauri::async_runtime::spawn(async move { show_servers(&app) });
        }
        Way::Out => open_outside(app, url),
        Way::No => {}
    }
    false
}

/// A link that wants a window of its own. One into this server's shell is followed where the person is, as they are
/// signed in there and not in the browser of the system. Answers whether the window may open.
pub fn new_window(app: &AppHandle, label: &str, url: &Url) -> bool {
    let server = app.state::<Client>().shown(label);
    if url.scheme() == "blob" {
        return cfg!(desktop);
    }
    let shell = server.as_ref().and_then(|s| s.url(None));
    if let (Some(shell), Some(webview)) = (&shell, app.get_webview_window(label))
        && url.origin() == shell.origin()
        && url.path() == shell.path()
    {
        let url = url.clone();
        tauri::async_runtime::spawn(async move { webview.navigate(url) });
    } else if matches!(url.scheme(), "http" | "https" | "mailto" | "tel") {
        open_outside(app, url);
    }
    false
}

fn open_outside(app: &AppHandle, url: &Url) {
    let client = app.state::<Client>();
    let mut last = client.opened.lock().unwrap();
    // A frame in a page can go somewhere with nobody pressing anything, and is not to fill the browser with tabs.
    if last.is_some_and(|at| at.elapsed() < Duration::from_millis(700)) {
        return;
    }
    *last = Some(Instant::now());
    if let Err(error) = app.opener().open_url(url.as_str(), None::<&str>) {
        eprintln!("cannot open {url}: {error}");
    }
}

/// Show the servers screen, whatever is open.
pub fn show_servers(app: &AppHandle) {
    let done = match app.get_webview_window(MAIN) {
        Some(window) if cfg!(mobile) => {
            app.state::<Client>().show(MAIN, None);
            let own = if cfg!(target_os = "android") { "http://tauri.localhost/" } else { "tauri://localhost/" };
            window.navigate(own.parse().expect("an address"))
        }
        Some(window) => window.show().and_then(|()| focus(&window)),
        None => build(app, MAIN, None).map(|_| ()),
    };
    if let Err(error) = done {
        eprintln!("cannot show the servers: {error}");
    }
}

/// Show a server's shell: in its own window, or on a phone in the one there is.
pub fn show_server(app: &AppHandle, server: &Server, hash: Option<&str>) -> Result<(), String> {
    let url = server.url(hash).ok_or("This server's address cannot be read.")?;
    let client = app.state::<Client>();
    let label = if cfg!(mobile) { MAIN.to_string() } else { label_of(server) };
    client.show(&label, Some(server.clone()));
    let done = match app.get_webview_window(&label) {
        // What is on the screen of a window that is there stays as it is, unless there is something to do.
        Some(window) if cfg!(mobile) || hash.is_some() => window.navigate(url).and_then(|()| focus(&window)),
        Some(window) => focus(&window),
        None => build(app, &label, Some((server, url))).map(|_| ()),
    };
    done.map_err(|error| format!("The server could not be shown: {error}"))?;
    #[cfg(desktop)]
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.close();
    }
    Ok(())
}

pub fn label_of(server: &Server) -> String {
    format!("server-{}", server.id)
}

#[cfg(desktop)]
fn focus(window: &WebviewWindow) -> tauri::Result<()> {
    window.unminimize()?;
    window.set_focus()
}
#[cfg(mobile)]
fn focus(_: &WebviewWindow) -> tauri::Result<()> {
    Ok(())
}

/// The script that a server's page has beside its own: `src/page.js`.
fn page_script(key: &str) -> String {
    include_str!("page.js").replace("{{version}}", env!("CARGO_PKG_VERSION")).replace("{{key}}", key).replace("\"{{phone}}\"", if cfg!(mobile) { "true" } else { "false" })
}

pub fn build(app: &AppHandle, label: &str, server: Option<(&Server, Url)>) -> tauri::Result<WebviewWindow> {
    let shows = server.as_ref().map(|(server, _)| server.title.clone());
    #[cfg(not(any(target_vendor = "apple", target_os = "android")))]
    let store = server.as_ref().map(|(server, _)| store_of(app, server)).transpose()?;
    let url = server.map_or(WebviewUrl::App("index.html".into()), |(_, url)| WebviewUrl::External(url));
    let client = app.state::<Client>();
    let (at, of) = (app.clone(), label.to_string());
    let mut builder = WebviewWindowBuilder::new(app, label, url)
        .on_navigation(move |url| {
            let server = at.state::<Client>().shown(&of).and_then(|s| Url::parse(&s.origin).ok());
            may_go(&at, url, server.as_ref())
        })
        .on_new_window({
            let (app, label) = (app.clone(), label.to_string());
            move |url, _| if new_window(&app, &label, &url) { NewWindowResponse::Allow } else { NewWindowResponse::Deny }
        })
        .on_download(|webview, event| {
            match event {
                DownloadEvent::Requested { destination, .. } => {
                    if cfg!(mobile) {
                        match in_documents(webview.app_handle(), destination) {
                            Some(path) => *destination = path,
                            None => return false,
                        }
                    }
                }
                DownloadEvent::Finished { success, .. } => {
                    let words = match (success, cfg!(mobile)) {
                        (true, false) => "Saved in your downloads",
                        (true, true) => "Saved. The Files app has it, under Molten",
                        (false, _) => "The download failed",
                    };
                    let _ = webview.eval(include_str!("say.js").replace("\"{{words}}\"", &format!("{words:?}")));
                }
                _ => {}
            }
            true
        });
    if cfg!(mobile) || shows.is_some() {
        builder = builder.initialization_script(page_script(&client.key));
    }
    #[cfg(not(any(target_vendor = "apple", target_os = "android")))]
    if let Some(store) = store {
        builder = builder.data_directory(store);
    }
    #[cfg(desktop)]
    {
        let (width, height) = if shows.is_some() { (1200.0, 820.0) } else { (520.0, 620.0) };
        builder = builder
            .title(shows.as_deref().unwrap_or("Molten"))
            .inner_size(width, height)
            .min_inner_size(340.0, 420.0)
            // The page takes files that are dropped on it itself.
            .disable_drag_drop_handler();
        if let Some(server) = shows {
            builder = builder.on_document_title_changed(move |window, title| {
                let _ = window.set_title(&if title.is_empty() || title == server { server.clone() } else { format!("{title} \u{2014} {server}") });
            });
        }
    }
    let window = builder.build()?;
    dialogs::install(&window);
    Ok(window)
}

/// Where a server's cookies and the like are kept, where the system lets each have a place of its own. Two servers on
/// one host then do not sign each other out, since cookies know no ports. On Linux there is a second reason: windows
/// that share a place share their downloads as well, and one that was closed refuses those of the others.
#[cfg(not(any(target_vendor = "apple", target_os = "android")))]
pub fn store_of(app: &AppHandle, server: &Server) -> tauri::Result<PathBuf> {
    Ok(app.path().app_local_data_dir()?.join("servers").join(&server.id))
}

/// Where a phone keeps a file: in the app's documents, under a name that nothing there has.
fn in_documents(app: &AppHandle, wanted: &std::path::Path) -> Option<PathBuf> {
    let dir = app.path().document_dir().ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    let stem = wanted.file_stem()?.to_string_lossy();
    let ending = wanted.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    (0..1000).map(|n| dir.join(if n == 0 { format!("{stem}{ending}") } else { format!("{stem} ({n}){ending}") })).find(|path| !path.exists())
}

/// Whether the last server is still to be opened, which is so once in the life of the client.
pub fn first_time(app: &AppHandle) -> bool {
    !app.state::<Client>().started.swap(true, Ordering::SeqCst)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_stays_on_its_server_and_other_links_go_out() {
        let server: Url = "https://m.example".parse().unwrap();
        let way = |to: &str| whither(&to.parse().unwrap(), Some(&server), "k");
        for own in ["https://m.example/apps/molten/ui/#/f/x", "https://m.example:443/", "about:srcdoc", "blob:https://m.example/1"] {
            assert_eq!(way(own), Way::Stay, "{own}");
        }
        for other in ["https://other.example/", "http://m.example/", "https://m.example:8443/", "https://m.example.evil.example/", "mailto:a@b.example"] {
            assert_eq!(way(other), Way::Out, "{other}");
        }
        for never in ["file:///etc/passwd", "javascript:alert(1)", "ssh://m.example", "tauri://localhost/", "ipc://localhost/open"] {
            assert_eq!(way(never), Way::No, "{never}");
        }
    }

    #[test]
    fn the_way_back_takes_the_key() {
        let way = |to: &str| whither(&to.parse().unwrap(), None, "k");
        assert_eq!(way("molten://servers?k"), Way::Servers);
        for no in ["molten://servers", "molten://servers?x", "molten://attach?k"] {
            assert_eq!(way(no), Way::No, "{no}");
        }
    }
}
