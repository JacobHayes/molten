//! The webviews that a server's own shell is shown in, and where they may go.
//!
//! What a server sends is a guest. It can call none of the client's commands (`capabilities/` names no remote
//! address, and Tauri refuses whatever is not named). What it can do is go somewhere, which `whither` decides.
use crate::{
    Client, dialogs,
    servers::{Server, is_private},
};
use base64::{Engine, engine::general_purpose::STANDARD as BASE64};
use std::{
    path::PathBuf,
    sync::atomic::Ordering,
    time::{Duration, Instant},
};
use tauri::{
    AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    webview::{DownloadEvent, NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse},
};
use tauri_plugin_opener::OpenerExt;

/// The window of the client's own screen, the list of forges.
pub const MAIN: &str = "main";

/// What a page asks for by going to `qs://…?key`: the list, that the list has its forges, or to be signed in by the
/// browser. A link from outside has the same scheme, but comes by the system and never here: `come_by` in `lib.rs`.
const SCHEME: &str = "qs";

/// What a webview shows.
#[derive(Clone)]
pub struct Shown {
    pub server: Server,
    /// Whether something in front of the server is still asking who this is.
    pub door: bool,
    /// What the shell is to be opened with once the door is passed. Until then it is nobody else's to see.
    pub hash: Option<String>,
    /// Whether whoever answers there showed that it is who it was. Until then the page is what was kept of it, and
    /// asks nobody anything.
    pub is_proven: bool,
    /// Whether any page has come yet. Until one has, WebKit's webview answers nothing it is asked.
    pub has_come: bool,
}

#[derive(Debug, PartialEq)]
enum Way {
    /// It is the same server, or the client's own screen.
    Stay,
    /// Through a door of the server's, which is at this address.
    Door(String),
    /// To the list.
    List,
    /// To the browser of the system, for it to sign the app in here.
    SignIn,
    /// To the list, to read a link off another screen with the camera.
    Scan,
    /// Nowhere, and this file of the page's is to be saved.
    Save(String),
    /// Nowhere, and this is what the page says of its forges.
    Said(String),
    /// It is not this server's, and is for the browser of the system.
    Out,
    /// Nowhere, and this link is to be followed out of the page.
    Link(Url),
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
        // Android opens a link that wants a window of its own right here. The shell has but one page.
        _ if is_web
            && own.as_ref().is_some_and(|own| own.origin() == url.origin())
            && cfg!(target_os = "android")
            && shown.is_some_and(|s| !s.door && s.server.doors.is_empty() && s.server.url(None).is_some_and(|shell| shell.path() != url.path())) =>
        {
            Way::Out
        }
        _ if is_web && own.is_some_and(|own| own.origin() == url.origin()) => Way::Stay,
        // The client's own screen, which a window that shows a server never becomes.
        "tauri" if shown.is_none() => Way::Stay,
        _ if is_web && url.host_str() == Some("tauri.localhost") && cfg!(any(windows, target_os = "android")) && shown.is_none() => Way::Stay,
        _ if is_web && shown.is_some_and(|s| s.door || s.server.doors.contains(&at)) && (url.scheme() == "https" || is_private(url)) => Way::Door(at),
        "http" | "https" | "mailto" | "tel" => Way::Out,
        SCHEME if url.query() == Some(key) => match url.host_str() {
            Some("servers") => Way::List,
            Some("out") if shown.is_some() => {
                let link = BASE64.decode(url.fragment().unwrap_or_default()).ok().and_then(|link| String::from_utf8(link).ok()).and_then(|link| Url::parse(&link).ok());
                link.map_or(Way::No, Way::Link)
            }
            Some("sign-in") if shown.is_some() => Way::SignIn,
            Some("scan") if shown.is_some() => Way::Scan,
            Some("save") if shown.is_some() && cfg!(target_os = "android") => Way::Save(url.fragment().unwrap_or_default().to_string()),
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
        Way::SignIn => drop(tauri::async_runtime::spawn(async move { crate::sign_in_with_browser(&app, &label) })),
        Way::Scan => {
            client.scans.store(true, Ordering::SeqCst);
            drop(tauri::async_runtime::spawn(async move { show_list(&app) }));
        }
        #[cfg(target_os = "android")]
        Way::Save(id) => drop(std::thread::spawn(move || {
            if let Some(window) = app.get_webview_window(&label) {
                crate::android::save(&window, &id);
            }
        })),
        #[cfg(not(target_os = "android"))]
        Way::Save(_) => {}
        Way::Link(link) => drop(tauri::async_runtime::spawn(async move { new_window(&app, &label, &link) })),
        Way::Out => lead_out(&app, url),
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
        lead_out(app, url);
    }
    false
}

/// Follow a link that is not this server's: into another one that is in the book, or out of the app.
fn lead_out(app: &AppHandle, url: &Url) {
    if crate::is_ours(app, url) {
        if is_again(app) {
            return;
        }
        tauri::async_runtime::spawn(crate::come_by(app.clone(), url.clone()));
    } else {
        open_outside(app, url);
    }
}

/// Whether something was opened a moment ago. A frame in a page can go somewhere with nobody pressing anything, and is
/// not to fill the browser with tabs.
fn is_again(app: &AppHandle) -> bool {
    let last = app.state::<Client>().opened.lock().unwrap().replace(Instant::now());
    last.is_some_and(|at| at.elapsed() < Duration::from_millis(700))
}

pub fn open_outside(app: &AppHandle, url: &Url) {
    if is_again(app) {
        return;
    }
    // A script that uses the app looks at where it would have gone, and has no browser come up.
    #[cfg(feature = "drive")]
    if crate::drive::is_driven() {
        *crate::drive::OUTSIDE.lock().unwrap() = Some(url.to_string());
        return;
    }
    if let Err(error) = app.opener().open_url(url.as_str(), None::<&str>) {
        eprintln!("cannot open {url}: {error}");
    }
}

/// Show the list of forges, whatever is open.
pub fn show_list(app: &AppHandle) {
    let done = match app.get_webview_window(MAIN) {
        Some(window) => {
            crate::changed(app);
            raise(&window)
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
    let _ = raise(&front);
    put_list_away(app);
    true
}

fn put_list_away(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.hide();
    }
}

/// Have a window on the screen, over the others.
fn raise(window: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "android")]
    crate::android::to_front(window);
    #[cfg(desktop)]
    window.unminimize()?;
    window.show()?;
    window.set_focus()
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
    let label = label_of(server);
    let there = app.get_webview_window(&label);
    let before = client.shown(&label).filter(|_| there.is_some());
    let is_early = before.as_ref().is_some_and(|s| !s.is_proven);
    let before_came = before.as_ref().is_some_and(|s| s.has_come);
    let is_open = before.is_some() && !is_early;
    // Whoever is at the door goes on from where they are.
    let door = how.door || (is_open && before.is_some_and(|s| s.door));
    let hash = how.hash.as_deref();
    let url = server.url(if door { None } else { hash }).ok_or("This server's address cannot be read.")?;
    client.show(&label, Some(Shown { server: server.clone(), door, hash: how.hash.clone().filter(|_| door), is_proven: true, has_come: before_came }));
    let shown = match there {
        Some(window) if is_early => {
            #[cfg(target_os = "android")]
            crate::android::ask_again(&window);
            if before_came { begin(&window, url).map(|()| window) } else { window.navigate(url).map(|()| window) }
        }
        // What is on the screen of a window that is there stays as it is, unless there is something to do.
        Some(window) if is_open && hash.is_some() && !door => window.navigate(url).map(|()| window),
        Some(window) => Ok(window),
        None => build(app, &label, WebviewUrl::External(url), Some(server)),
    };
    shown.and_then(|window| bring(app, &window, how.beside)).map_err(|error| format!("The server could not be shown: {error}"))?;
    put_list_away(app);
    Ok(())
}

/// Show what is kept here of a server's shell while the server is asked who it is, so that its forge is there at once.
/// The page comes from the cache alone, and holds all it wants to ask until `begin`. Answers whether there was a way
/// to.
pub fn show_early(app: &AppHandle, server: &Server, how: &How) -> Result<bool, String> {
    if !cfg!(any(target_vendor = "apple", target_os = "android")) || server.key.is_none() || !server.waits || !server.doors.is_empty() {
        return Ok(false);
    }
    let Some(url) = server.url(how.hash.as_deref()) else { return Ok(false) };
    let label = label_of(server);
    let shown = match app.get_webview_window(&label) {
        Some(window) => Ok(window),
        None => {
            app.state::<Client>().show(&label, Some(Shown { server: server.clone(), door: false, hash: None, is_proven: false, has_come: false }));
            build(app, &label, WebviewUrl::External("about:blank".parse().expect("an address")), Some(server))
        }
    };
    let shown = shown.and_then(|window| load_kept(&window, &url).and_then(|()| bring(app, &window, how.beside)));
    shown.map_err(|error| format!("The server could not be shown: {error}"))?;
    put_list_away(app);
    Ok(true)
}

#[cfg(target_vendor = "apple")]
fn load_kept(window: &WebviewWindow, url: &Url) -> tauri::Result<()> {
    use objc2::{msg_send, rc::Retained, runtime::AnyObject};
    use objc2_foundation::{NSMutableURLRequest, NSString, NSURL, NSURLRequestCachePolicy};
    let url = url.to_string();
    window.with_webview(move |webview| {
        let Some(url) = NSURL::URLWithString(&NSString::from_str(&url)) else { return };
        let request = NSMutableURLRequest::requestWithURL(&url);
        request.setCachePolicy(NSURLRequestCachePolicy::ReturnCacheDataDontLoad);
        // SAFETY: this is the live WKWebView of the window, on the main thread.
        let _: Option<Retained<AnyObject>> = unsafe { msg_send![webview.inner().cast::<AnyObject>(), loadRequest: &*request] };
    })
}
#[cfg(target_os = "android")]
fn load_kept(window: &WebviewWindow, url: &Url) -> tauri::Result<()> {
    crate::android::load_kept(window, url.as_str());
    Ok(())
}
#[cfg(not(any(target_vendor = "apple", target_os = "android")))]
fn load_kept(_: &WebviewWindow, _: &Url) -> tauri::Result<()> {
    Ok(())
}

/// The server of a window that `show_early` made is who it was, so its page may ask it. If nothing was kept, or it was
/// of a shell that does not wait, the page is fetched now.
fn begin(window: &WebviewWindow, url: Url) -> tauri::Result<()> {
    let there = window.clone();
    window.eval_with_callback("!!window.quicksilverEarly", move |is_there| {
        let _ = if is_there == "true" { there.eval(SURE) } else { there.navigate(url.clone()) };
    })
}

/// What `page.js` waits for.
const SURE: &str = "dispatchEvent(new Event('quicksilver-sure'))";

/// Take a server off the screen that did not show that it is who it was. Its page stays out of sight, where it asks
/// nobody anything, until the server is looked for again. `was` had the front before it.
pub fn withdraw(app: &AppHandle, server: &Server, was: Option<String>) {
    if let Some(window) = app.get_webview_window(&label_of(server)) {
        *app.state::<Client>().front.lock().unwrap() = was.filter(|label| app.get_webview_window(label).is_some());
        show_list(app);
        let _ = window.hide();
    }
}

/// Put a server's window in front: where the one before it was, which is then out of sight but stays as it is.
fn bring(app: &AppHandle, window: &WebviewWindow, beside: bool) -> tauri::Result<()> {
    let was = app.state::<Client>().front.lock().unwrap().replace(window.label().to_string());
    let was = was.filter(|label| label != window.label() && !beside).and_then(|label| app.get_webview_window(&label));
    #[cfg(desktop)]
    let was = was.filter(|was| was.is_visible().unwrap_or(false) && !was.is_fullscreen().unwrap_or(false));
    #[cfg(desktop)]
    if let Some(was) = &was {
        window.set_size(was.inner_size()?)?;
        window.set_position(was.outer_position()?)?;
    }
    raise(window)?;
    #[cfg(target_os = "android")]
    if let Some(was) = &was {
        crate::android::close(was);
        was.destroy()?;
    }
    was.map_or(Ok(()), |was| was.hide())
}

pub fn label_of(server: &Server) -> String {
    format!("server-{}", server.id)
}

/// The script that a server's page has beside its own: `src/page.js`.
/// `has_passkeys` is whether the system lets this window make and use those of this server.
fn page_script(key: &str, server: &Server, version: &str, is_early: bool, has_passkeys: bool) -> String {
    include_str!("page.js")
        .replace("{{version}}", version)
        .replace("{{key}}", key)
        .replace("{{origin}}", &server.origin)
        .replace("\"{{early}}\"", if is_early { "true" } else { "false" })
        .replace("\"{{passkeys}}\"", if has_passkeys { "true" } else { "false" })
        .replace("\"{{android}}\"", if cfg!(target_os = "android") { "true" } else { "false" })
        .replace("\"{{phone}}\"", if cfg!(mobile) { "true" } else { "false" })
}

/// Whether this app was built for a server (`QUICKSILVER_APP_DOMAINS`). An iPhone has WebKit make passkeys in an app's own
/// frame for those servers alone, and nothing else that the app runs on has it make any.
fn has_passkeys(app: &AppHandle, server: &Server) -> bool {
    let Some(host) = Url::parse(&server.origin).ok().filter(|at| at.scheme() == "https").and_then(|at| at.host_str().map(str::to_string)) else { return false };
    let named = app.config().plugins.0.get("quicksilver").and_then(|said| said.get("passkeys")).and_then(|said| said.as_array());
    cfg!(target_os = "ios") && named.is_some_and(|all| all.iter().any(|one| one.as_str() == Some(&host)))
}

pub fn build(app: &AppHandle, label: &str, url: WebviewUrl, server: Option<&Server>) -> tauri::Result<WebviewWindow> {
    let client = app.state::<Client>();
    let (at, of) = (app.clone(), label.to_string());
    let is_own = server.is_none();
    let mut builder = WebviewWindowBuilder::new(app, label, url)
        // The camera is for the list, which reads a sign-in code with it. Without this a server's page would have it too, once
        // somebody has let the app use it.
        .on_permission_request(move |_, kind| match kind {
            PermissionKind::Camera if is_own => PermissionResponse::Allow,
            PermissionKind::Camera | PermissionKind::Microphone => PermissionResponse::Deny,
            _ => PermissionResponse::Default,
        })
        .on_navigation(move |url| may_go(&at, &of, url))
        .on_new_window({
            let (app, label) = (app.clone(), label.to_string());
            move |url, _| if new_window(&app, &label, &url) { NewWindowResponse::Allow } else { NewWindowResponse::Deny }
        })
        .on_page_load(|window, load| {
            if load.url().scheme() != "about" {
                window.state::<Client>().change_shown(window.label(), |shown| shown.has_come = true);
            }
            let shown = window.state::<Client>().shown(window.label());
            // Each page that comes waits anew. One that has heard it already does not mind.
            if shown.as_ref().is_some_and(|shown| shown.is_proven) {
                let _ = window.eval(SURE);
            }
            // The shell has come, so whoever stood in front of it may have let this person in.
            if let (PageLoadEvent::Finished, Some(Shown { door: true, server, .. })) = (load.event(), shown)
                && server.url(None).is_some_and(|shell| shell.origin() == load.url().origin() && shell.path() == load.url().path())
            {
                tauri::async_runtime::spawn(crate::arrived(window.app_handle().clone(), window.label().to_string()));
            }
        })
        .on_download(|webview, event| {
            match event {
                DownloadEvent::Requested { destination, url } => {
                    if cfg!(mobile) {
                        match in_documents(webview.app_handle(), destination) {
                            Some(path) => *destination = path,
                            None => return false,
                        }
                        webview.state::<Client>().saving.lock().unwrap().insert(url.into(), destination.clone());
                    }
                }
                DownloadEvent::Finished { success, url, .. } => {
                    let path = webview.state::<Client>().saving.lock().unwrap().remove(url.as_str());
                    #[cfg(target_os = "ios")]
                    if let (true, Some(path)) = (success, &path) {
                        dialogs::share(&webview, path);
                    }
                    let _ = path;
                    let words = match (success, cfg!(mobile)) {
                        (true, false) => "Saved in your downloads",
                        (true, true) => "Saved. The Files app has it, under Quicksilver",
                        (false, _) => "The download failed",
                    };
                    let _ = webview.eval(include_str!("say.js").replace("\"{{words}}\"", &format!("{words:?}")));
                }
                _ => {}
            }
            true
        });
    if let Some(server) = server {
        let is_early = client.shown(label).is_some_and(|shown| !shown.is_proven);
        builder = builder.initialization_script(page_script(&client.key, server, &app.package_info().version.to_string(), is_early, has_passkeys(app, server)));
    }
    // The first window is in the activity that the app starts with, which is that of the list.
    #[cfg(target_os = "android")]
    if server.is_some() || client.started.load(Ordering::SeqCst) {
        builder = builder.activity_name(if server.is_some() { crate::android::SERVER } else { crate::android::LIST });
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
        #[cfg(target_os = "android")]
        crate::android::close(&window);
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
    #[cfg(target_os = "android")]
    if let Some(list) = app.get_webview_window(MAIN) {
        crate::android::forget(&list, &label);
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

#[cfg(target_os = "android")]
pub async fn sweep(app: &AppHandle) {
    if let Some(list) = app.get_webview_window(MAIN) {
        let kept = app.state::<Client>().stores();
        let kept: Vec<_> = kept.into_iter().map(|store| format!("server-{:032x}", u128::from_be_bytes(store))).collect();
        crate::android::sweep(&list, &kept);
    }
}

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
        Shown { server, door, hash: None, is_proven: true, has_come: true }
    }

    #[test]
    fn a_page_stays_on_its_server_and_other_links_go_out() {
        let shown = showing(false, &[]);
        let way = |to: &str| whither(&to.parse().unwrap(), Some(&shown), "k");
        for own in ["https://m.example/apps/quicksilver/ui/#/f/x", "https://m.example:443/", "about:srcdoc", "blob:https://m.example/1"] {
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
        assert_eq!(way("qs://servers?k"), Way::List);
        assert_eq!(way("qs://sign-in?k"), Way::SignIn);
        assert_eq!(way("qs://scan?k"), Way::Scan);
        assert_eq!(way("qs://out?k#aHR0cHM6Ly9vLmV4YW1wbGUv"), Way::Link("https://o.example/".parse().unwrap()));
        assert_eq!(way("qs://forges?k#{}"), Way::Said("{}".into()));
        for no in [
            "qs://servers",
            "qs://servers?x",
            "qs://forges?x#{}",
            "qs://attach?k",
            "qs://out?k#x",
            "qs://out?x#aHR0cHM6Ly9vLmV4YW1wbGUv",
            "qs://open?u=m.example",
            "qs://in?k=x&s=y",
        ] {
            assert_eq!(way(no), Way::No, "{no}");
        }
        assert_eq!(whither(&"qs://forges?k#{}".parse().unwrap(), None, "k"), Way::No, "the list has none of its own");
    }
}
