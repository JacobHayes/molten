//! The webviews that a server's own shell is shown in, and where they may go.
//!
//! What a server sends is a guest. It can call none of the client's commands (`capabilities/` names no remote
//! address, and Tauri refuses whatever is not named). What it can do is go somewhere, which `whither` decides.
use crate::{
    Client, dialogs,
    servers::{Server, is_private},
};
use std::{
    path::PathBuf,
    sync::atomic::Ordering,
    time::{Duration, Instant},
};
use tauri::{
    AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    webview::{DownloadEvent, NewWindowResponse, PageLoadEvent},
};
use tauri_plugin_opener::OpenerExt;

/// The window of the client's own screen, the list of forges.
pub const MAIN: &str = "main";

/// Android has one window, so the servers' own shells are shown in that of the list.
const ONE: bool = cfg!(target_os = "android");

/// What a page asks for by going to `molten://…`: the list, or that the list has its forges. A link from outside, or a
/// verb that gives something away, would come in here, and needs more proof than `key`.
const SCHEME: &str = "molten";

/// What a webview shows.
#[derive(Clone)]
pub struct Shown {
    pub server: Server,
    /// Whether something in front of the server is still asking who this is.
    pub door: bool,
    /// What the shell is to be opened with once the door is passed. Until then it is nobody else's to see.
    pub hash: Option<String>,
}

#[derive(Debug, PartialEq)]
enum Way {
    /// It is the same server, or the client's own screen.
    Stay,
    /// Through a door of the server's, which is at this address.
    Door(String),
    /// To the list.
    List,
    /// Nowhere, and this is what the page says of its forges.
    Said(String),
    /// It is not this server's, and is for the browser of the system.
    Out,
    /// Nowhere.
    No,
}

/// Where a webview that shows `shown` (or the client's own screen) may go. It is asked about frames inside a page
/// as well, and cannot tell them from the page. `key` is what the client's script in a page says with its verbs.
///
/// While something in front of a server asks who this is, it may go wherever that leads, as people sign in at their
/// company's or with a code from their mail. Once they are in, only the addresses that led there are still followed.
fn whither(url: &Url, shown: Option<&Shown>, key: &str) -> Way {
    let is_web = matches!(url.scheme(), "http" | "https");
    let own = shown.and_then(|s| Url::parse(&s.server.origin).ok());
    let at = url.origin().ascii_serialization();
    match url.scheme() {
        "about" | "blob" | "data" => Way::Stay,
        _ if is_web && own.is_some_and(|own| own.origin() == url.origin()) => Way::Stay,
        // The client's own screen, which a window that shows a server never becomes, but Android's one webview does.
        "tauri" if shown.is_none() => Way::Stay,
        _ if is_web && url.host_str() == Some("tauri.localhost") && (ONE || (cfg!(windows) && shown.is_none())) => Way::Stay,
        _ if is_web && shown.is_some_and(|s| s.door || s.server.doors.contains(&at)) && (url.scheme() == "https" || is_private(url)) => Way::Door(at),
        "http" | "https" | "mailto" | "tel" => Way::Out,
        SCHEME if url.query() == Some(key) => match url.host_str() {
            Some("servers") => Way::List,
            Some("forges") if shown.is_some() => Way::Said(url.fragment().unwrap_or_default().to_string()),
            _ => Way::No,
        },
        _ => Way::No,
    }
}

/// Whether the webview `label` goes to `url` itself. If not, whatever else is to be done about it is done.
fn may_go(app: &AppHandle, label: &str, url: &Url) -> bool {
    let client = app.state::<Client>();
    let (app, label) = (app.clone(), label.to_string());
    match whither(url, client.shown(&label).as_ref(), &client.key) {
        Way::Stay => return true,
        Way::Door(at) => {
            client.change_shown(&label, |shown| {
                if shown.door && !shown.server.doors.contains(&at) && shown.server.doors.len() < 20 {
                    shown.server.doors.push(at);
                }
            });
            return true;
        }
        // The webview waits for this answer, and cannot be told to do anything else meanwhile.
        Way::List => drop(tauri::async_runtime::spawn(async move { show_list(&app) })),
        Way::Said(words) => drop(tauri::async_runtime::spawn(async move { crate::said(&app, &label, &words) })),
        Way::Out => open_outside(&app, url),
        Way::No => {}
    }
    false
}

/// A link that wants a window of its own. One into this server's shell is followed where the person is, as they are
/// signed in there and not in the browser of the system. So is one at the server's door. Answers whether the window
/// may open.
pub fn new_window(app: &AppHandle, label: &str, url: &Url) -> bool {
    if url.scheme() == "blob" {
        return cfg!(desktop);
    }
    let shown = app.state::<Client>().shown(label);
    let is_here = shown.is_some_and(|s| s.door || s.server.url(None).is_some_and(|shell| url.origin() == shell.origin() && url.path() == shell.path()));
    if is_here && let Some(webview) = app.get_webview_window(label) {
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

/// Show the list of forges, whatever is open.
pub fn show_list(app: &AppHandle) {
    let done = match app.get_webview_window(MAIN) {
        Some(window) if ONE => {
            app.state::<Client>().show(MAIN, None);
            window.navigate("http://tauri.localhost/".parse().expect("an address"))
        }
        Some(window) => {
            crate::changed(app);
            window.show().and_then(|()| focus(&window))
        }
        None => build(app, MAIN, WebviewUrl::App("index.html".into()), None).map(|_| ()),
    };
    if let Err(error) = done {
        eprintln!("cannot show the list: {error}");
    }
}

/// Put the list away again. Answers whether there was anything else to look at.
pub fn leave_list(app: &AppHandle) -> bool {
    let front = app.state::<Client>().front.lock().unwrap().clone();
    let Some(front) = front.and_then(|label| app.get_webview_window(&label)) else { return false };
    let _ = front.show().and_then(|()| focus(&front));
    put_list_away(app);
    true
}

fn put_list_away(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN).filter(|_| !ONE) {
        let _ = if cfg!(mobile) { window.hide() } else { window.close() };
    }
}

/// How a server's shell is to be shown.
#[derive(Clone, Default)]
pub struct How {
    /// What the shell is to be opened with, after the `#`.
    pub hash: Option<String>,
    /// Beside the window that is in front, and not in its place.
    pub beside: bool,
    /// Something in front of the server asks who this is first.
    pub door: bool,
}

/// Show a server's shell. It has a window of its own, which takes the place of the one in front, so that going from a
/// forge on one server to a forge on another is as going from one to another on the same.
pub fn show_server(app: &AppHandle, server: &Server, how: How) -> Result<(), String> {
    let client = app.state::<Client>();
    let label = if ONE { MAIN.to_string() } else { label_of(server) };
    let there = app.get_webview_window(&label);
    let is_open = there.is_some() && client.shown(&label).is_some();
    // Whoever is at the door goes on from where they are.
    let door = how.door || (is_open && client.shown(&label).is_some_and(|s| s.door));
    let hash = how.hash.as_deref();
    let url = server.url(if door { None } else { hash }).ok_or("This server's address cannot be read.")?;
    client.show(&label, Some(Shown { server: server.clone(), door, hash: how.hash.clone().filter(|_| door) }));
    let shown = match there {
        // What is on the screen of a window that is there stays as it is, unless there is something to do.
        Some(window) if ONE || (is_open && hash.is_some() && !door) => window.navigate(url).map(|()| window),
        Some(window) => Ok(window),
        None => build(app, &label, WebviewUrl::External(url), Some(server)),
    };
    shown.and_then(|window| bring(app, &window, how.beside)).map_err(|error| format!("The server could not be shown: {error}"))?;
    put_list_away(app);
    Ok(())
}

/// Put a server's window in front: where the one before it was, which is then out of sight but stays as it is.
fn bring(app: &AppHandle, window: &WebviewWindow, beside: bool) -> tauri::Result<()> {
    let was = app.state::<Client>().front.lock().unwrap().replace(window.label().to_string());
    let was = was.filter(|label| label != window.label() && !beside && !ONE).and_then(|label| app.get_webview_window(&label));
    #[cfg(desktop)]
    let was = was.filter(|was| was.is_visible().unwrap_or(false) && !was.is_fullscreen().unwrap_or(false));
    #[cfg(desktop)]
    if let Some(was) = &was {
        window.set_size(was.inner_size()?)?;
        window.set_position(was.outer_position()?)?;
    }
    window.show()?;
    focus(window)?;
    was.map_or(Ok(()), |was| was.hide())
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
fn focus(window: &WebviewWindow) -> tauri::Result<()> {
    if ONE { Ok(()) } else { window.set_focus() }
}

/// The script that a server's page has beside its own: `src/page.js`.
fn page_script(key: &str, server: Option<&Server>) -> String {
    include_str!("page.js")
        .replace("{{version}}", env!("CARGO_PKG_VERSION"))
        .replace("{{key}}", key)
        .replace("{{origin}}", server.map_or("", |s| &s.origin))
        .replace("\"{{phone}}\"", if cfg!(mobile) { "true" } else { "false" })
}

pub fn build(app: &AppHandle, label: &str, url: WebviewUrl, server: Option<&Server>) -> tauri::Result<WebviewWindow> {
    let client = app.state::<Client>();
    let (at, of) = (app.clone(), label.to_string());
    let mut builder = WebviewWindowBuilder::new(app, label, url)
        .on_navigation(move |url| may_go(&at, &of, url))
        .on_new_window({
            let (app, label) = (app.clone(), label.to_string());
            move |url, _| if new_window(&app, &label, &url) { NewWindowResponse::Allow } else { NewWindowResponse::Deny }
        })
        .on_page_load(|window, load| {
            // The shell has come, so whoever stood in front of it may have let this person in.
            let shown = window.state::<Client>().shown(window.label());
            if let (PageLoadEvent::Finished, Some(Shown { door: true, server, .. })) = (load.event(), shown)
                && server.url(None).is_some_and(|shell| shell.origin() == load.url().origin() && shell.path() == load.url().path())
            {
                tauri::async_runtime::spawn(crate::arrived(window.app_handle().clone(), window.label().to_string()));
            }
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
    if ONE || server.is_some() {
        builder = builder.initialization_script(page_script(&client.key, server));
    }
    // What each server keeps here is its own: cookies know no ports, so without this two servers on one host would sign
    // each other out. On Linux, windows that share a place share their downloads as well, and one that was closed
    // refuses those of the others.
    #[cfg(any(target_vendor = "apple", windows))]
    if let Some(server) = server {
        builder = builder.profile_identifier(server.store());
    }
    #[cfg(target_os = "linux")]
    if let Some(server) = server {
        builder = builder.data_directory(stores(app)?.join(&server.id));
    }
    #[cfg(desktop)]
    {
        let (width, height) = if server.is_some() { (1200.0, 820.0) } else { (520.0, 640.0) };
        builder = builder
            .title(server.map_or("Forges", |s| &s.title))
            .inner_size(width, height)
            .min_inner_size(340.0, 420.0)
            // `bring` shows it, once it is where it is to be.
            .visible(server.is_none())
            // The page takes files that are dropped on it itself.
            .disable_drag_drop_handler();
        if let Some(server) = server.map(|s| s.title.clone()) {
            builder = builder.on_document_title_changed(move |window, title| {
                let _ = window.set_title(&if title.is_empty() || title == server { server.clone() } else { format!("{title} \u{2014} {server}") });
            });
        } else {
            builder = builder.center();
        }
    }
    let window = builder.build()?;
    dialogs::install(&window);
    Ok(window)
}

/// Where each server has a folder for what it keeps here.
#[cfg(target_os = "linux")]
fn stores(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_local_data_dir()?.join("servers"))
}

/// Close what shows a server and delete what it kept here, its sign-in first of all.
pub async fn forget(app: &AppHandle, server: &Server) {
    let label = label_of(server);
    app.state::<Client>().show(&label, None);
    if let Some(window) = app.get_webview_window(&label) {
        // A phone goes on with the webview of a window that is destroyed, and has what it kept in use until the client
        // starts again. So that is emptied here, and only the empty place is left for `sweep` to delete then.
        #[cfg(target_os = "ios")]
        {
            let _ = window.navigate("about:blank".parse().expect("an address"));
            // A page that is still there would write again what it has.
            for _ in 0..40 {
                if page_is_gone(&window).await {
                    break;
                }
            }
            let _ = window.clear_all_browsing_data();
            app.state::<Client>().front.lock().unwrap().take_if(|front| *front == label);
        }
        let _ = window.destroy();
    }
    sweep(app).await;
}

/// Whether a webview that is to be empty is, asked for a tenth of a second at most.
#[cfg(target_os = "ios")]
async fn page_is_gone(window: &WebviewWindow) -> bool {
    let (say, said) = std::sync::mpsc::channel();
    let _ = window.eval_with_callback("location.href", move |at| drop(say.send(at)));
    tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(Duration::from_millis(50));
        said.recv_timeout(Duration::from_millis(50)).is_ok_and(|at| at.contains("about:blank"))
    })
    .await
    .unwrap_or(false)
}

/// Delete whatever is kept here of servers that are not in the book, nor in a window.
#[cfg(any(target_vendor = "apple", windows))]
pub async fn sweep(app: &AppHandle) {
    // A place is let go of a moment after the window that had it is closed. What is left even then goes at the next start.
    for _ in 0..20 {
        let kept = app.state::<Client>().stores();
        let there = app.fetch_profile_identifiers().await.unwrap_or_default();
        let mut are_gone = true;
        for store in there.into_iter().filter(|store| !kept.contains(store)) {
            are_gone &= app.remove_profile(store).await.is_ok();
        }
        if are_gone {
            return;
        }
        let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_millis(250))).await;
    }
}

#[cfg(target_os = "linux")]
pub async fn sweep(app: &AppHandle) {
    let kept = app.state::<Client>().stores();
    let Some(there) = stores(app).ok().and_then(|dir| std::fs::read_dir(dir).ok()) else { return };
    for dir in there.flatten() {
        let store = dir.file_name().to_str().and_then(|id| u128::from_str_radix(id, 16).ok());
        if store.is_none_or(|store| !kept.contains(&store.to_be_bytes())) {
            let _ = std::fs::remove_dir_all(dir.path());
        }
    }
}

/// Android has one place for all of them.
#[cfg(target_os = "android")]
pub async fn sweep(_: &AppHandle) {}

/// A window of ours came to the front or went.
pub fn happened(window: &tauri::Window, event: &tauri::WindowEvent) {
    let client = window.state::<Client>();
    let (app, label) = (window.app_handle(), window.label());
    match event {
        tauri::WindowEvent::Focused(true) if label != MAIN => *client.front.lock().unwrap() = Some(label.to_string()),
        tauri::WindowEvent::Destroyed => {
            client.show(label, None);
            client.front.lock().unwrap().take_if(|front| front == label);
            // Those that are out of sight are no reason to go on when the last one in sight was closed.
            #[cfg(desktop)]
            if !app.webview_windows().values().any(|w| w.label() != label && w.is_visible().unwrap_or(false)) {
                app.exit(0);
            }
            #[cfg(mobile)]
            let _ = app;
        }
        _ => {}
    }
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

    fn showing(door: bool, doors: &[&str]) -> Shown {
        let mut server = crate::servers::unseen(&"https://m.example".parse().unwrap());
        server.doors = doors.iter().map(ToString::to_string).collect();
        Shown { server, door, hash: None }
    }

    #[test]
    fn a_page_stays_on_its_server_and_other_links_go_out() {
        let shown = showing(false, &[]);
        let way = |to: &str| whither(&to.parse().unwrap(), Some(&shown), "k");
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
    fn a_door_leads_where_it_leads_until_it_is_passed() {
        let way = |to: &str, shown: &Shown| whither(&to.parse().unwrap(), Some(shown), "k");
        let at = "https://sign-in.example";
        assert_eq!(way("https://sign-in.example/x", &showing(true, &[])), Way::Door(at.into()));
        // As a session that ran out leads there again.
        assert_eq!(way("https://sign-in.example/x", &showing(false, &[at])), Way::Door(at.into()));
        assert_eq!(way("https://other.example/x", &showing(false, &[at])), Way::Out);
        for never in ["http://sign-in.example/", "tauri://localhost/", "file:///etc/passwd", "ipc://localhost/open"] {
            assert!(matches!(way(never, &showing(true, &[])), Way::Out | Way::No), "{never}");
        }
    }

    #[test]
    fn what_a_page_asks_for_takes_the_key() {
        let shown = showing(false, &[]);
        let way = |to: &str| whither(&to.parse().unwrap(), Some(&shown), "k");
        assert_eq!(way("molten://servers?k"), Way::List);
        assert_eq!(way("molten://forges?k#{}"), Way::Said("{}".into()));
        for no in ["molten://servers", "molten://servers?x", "molten://forges?x#{}", "molten://attach?k"] {
            assert_eq!(way(no), Way::No, "{no}");
        }
        assert_eq!(whither(&"molten://forges?k#{}".parse().unwrap(), None, "k"), Way::No, "the list has none of its own");
    }
}
