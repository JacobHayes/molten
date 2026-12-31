//! The Quicksilver client: a frame around the screens that Quicksilver servers serve themselves. See `docs/client.md`.
#[cfg(target_os = "android")]
mod android;
mod cookies;
mod crash;
mod dialogs;
#[cfg(feature = "drive")]
mod drive;
mod frame;
mod handover;
#[cfg(desktop)]
mod menu;
mod proof;
mod servers;

use base64::{
    Engine,
    engine::general_purpose::{STANDARD as BASE64, URL_SAFE_NO_PAD},
};
use frame::{How, Shown};
use handover::Handover;
use servers::{Address, Book, Found, Known, Look, Said, Server};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{Mutex, atomic::AtomicBool},
    time::Instant,
};
use tauri::{AppHandle, Manager, State, Url};

pub struct Client {
    path: PathBuf,
    book: Mutex<Book>,
    /// Which server each webview shows. The one that shows the list is not here.
    shown: Mutex<HashMap<String, Shown>>,
    /// The window of the server that was looked at last.
    front: Mutex<Option<String>>,
    /// What tells the client's own script in a page from the frames inside that page. Made anew at every start.
    key: String,
    started: AtomicBool,
    opened: Mutex<Option<Instant>>,
    /// What the list is to say the next time it looks.
    trouble: Mutex<Option<String>>,
    /// What the list is to ask, before a server that was found is opened.
    ask: Mutex<Option<Ask>>,
    /// The servers that did not answer when they were last looked for.
    unreached: Mutex<HashSet<String>>,
    /// Where a link that the system gave the app leads, if it came before the list was there.
    link: Mutex<Option<Url>>,
    /// What the browser was asked to sign the app in with, until it answers or something else is asked.
    handover: Mutex<Option<Handover>>,
    /// Whether a server's page asked for the camera, until the list has heard it.
    scans: AtomicBool,
    /// Where each file that is being fetched is kept, by its address, which some systems do not say again at the end.
    pub saving: Mutex<HashMap<String, PathBuf>>,
    /// The forges that the menu has, to draw it again only when they changed.
    #[cfg(desktop)]
    drawn: Mutex<Option<menu::Places>>,
}

/// What somebody has to say before a server is opened.
#[derive(Clone)]
enum Ask {
    /// A server was found, and one in the book that it has to do with. Either they have one key, so that it is the same
    /// server at another address, or somebody else answers at the address of the one in the book.
    Found { is_same: bool, known: Box<Server>, new: Box<Server>, hash: Option<String> },
    /// A link from outside does more than to show a screen of a server that is in the book.
    Link { to: Address, called: String, is_known: bool },
}

impl Client {
    fn shown(&self, label: &str) -> Option<Shown> {
        self.shown.lock().unwrap().get(label).cloned()
    }

    fn show(&self, label: &str, shown: Option<Shown>) {
        let mut all = self.shown.lock().unwrap();
        match shown {
            Some(shown) => all.insert(label.into(), shown),
            None => all.remove(label),
        };
    }

    fn change_shown(&self, label: &str, change: impl FnOnce(&mut Shown)) {
        if let Some(shown) = self.shown.lock().unwrap().get_mut(label) {
            change(shown);
        }
    }

    /// The servers that something is kept of here: those in the book, and those that are only being looked at.
    fn stores(&self) -> Vec<[u8; 16]> {
        let mut stores: Vec<_> = self.book.lock().unwrap().servers.iter().map(Server::store).collect();
        stores.extend(self.shown.lock().unwrap().values().map(|s| s.server.store()));
        stores
    }

    /// Change the book and keep it.
    fn change<T>(&self, change: impl FnOnce(&mut Book) -> T) -> Result<T, String> {
        let mut book = self.book.lock().unwrap();
        let mut next = book.clone();
        let made = change(&mut next);
        next.write(&self.path).map_err(|error| format!("The list of servers could not be kept: {error}"))?;
        *book = next;
        Ok(made)
    }
}

/// Go to a server that is at `origin`: ask who is there, and show its shell if it is who it was or nobody knows it.
async fn reach(app: &AppHandle, origin: Url, called: Option<String>, how: How) -> Result<(), String> {
    match look(&origin, None, called).await? {
        Look::Quicksilver(found) => settle(app, found, None, how).await,
        Look::Door => {
            let known = app.state::<Client>().book.lock().unwrap().servers.iter().find(|s| s.origin == origin.origin().ascii_serialization()).cloned();
            frame::show_server(app, &known.unwrap_or_else(|| servers::unseen(&origin)), How { door: true, ..how })
        }
    }
}

async fn look(origin: &Url, cookies: Option<String>, called: Option<String>) -> Result<Look, String> {
    let origin = origin.clone();
    tauri::async_runtime::spawn_blocking(move || servers::look(&origin, cookies.as_deref(), called.as_deref())).await.map_err(|error| error.to_string())?
}

/// Something is known now of the server at an address. `seen` is what its window has shown so far, if it has one.
async fn settle(app: &AppHandle, found: Found, seen: Option<Server>, how: How) -> Result<(), String> {
    let client = app.state::<Client>();
    let knows = client.book.lock().unwrap().knows(&found);
    let is_same = matches!(knows, Known::Moved(_));
    let (Known::Moved(known) | Known::Changed(known)) = knows else {
        let known = if let Known::Fine(Some(known)) = knows { Some(known.id) } else { None };
        let server = client.change(|book| {
            let server = match &known {
                Some(id) => book.renew(id, found, seen),
                // Here a server is new, and its window is about to open. A step that is about this computer and this
                // server, such as offering it as a machine, belongs after that: `docs/client.md`, "Machines".
                None => {
                    let new = as_found(seen, found);
                    book.put(new.clone(), None);
                    Some(new)
                }
            }?;
            book.last = Some(server.id.clone());
            Some(server)
        })?;
        let server = server.ok_or("That server is not on the list any more.")?;
        changed(app);
        return frame::show_server(app, &server, How { door: false, ..how });
    };
    // Whoever answers at the address of another server has no use of what that one was given.
    let seen = seen.filter(|seen| seen.id != known.id);
    *client.ask.lock().unwrap() = Some(Ask::Found { is_same, known: Box::new(known), new: Box::new(as_found(seen, found)), hash: how.hash });
    frame::show_list(app);
    Ok(())
}

/// A server that is new here, as it was found. If its window is open already, it is the one that window shows.
fn as_found(seen: Option<Server>, found: Found) -> Server {
    let new = Server::new(found);
    match seen {
        Some(seen) => Server { id: seen.id, forges: seen.forges, at: seen.at, doors: seen.doors, waits: seen.waits, ..new },
        None => new,
    }
}

/// A window whose server has something in front of it shows the shell. If that is because this person was let in, the
/// server says now who it is.
async fn arrived(app: AppHandle, label: String) {
    let client = app.state::<Client>();
    let (Some(shown), Some(window)) = (client.shown(&label), app.get_webview_window(&label)) else { return };
    let Ok(origin) = Url::parse(&shown.server.origin) else { return };
    let cookies = cookies::sent_to(&window, &origin).await;
    let done = match look(&origin, Some(cookies), None).await {
        // It was the door that showed itself at the shell's address.
        Ok(Look::Door) => return,
        Ok(Look::Quicksilver(found)) => {
            // It may have come twice meanwhile.
            let mut was_door = false;
            client.change_shown(&label, |shown| was_door = std::mem::take(&mut shown.door));
            if !was_door {
                return;
            }
            let seen = client.shown(&label).map_or(shown.server, |s| s.server);
            settle(&app, found, Some(seen), How { hash: shown.hash, ..How::default() }).await
        }
        Err(words) => Err(words),
    };
    if let Err(words) = done {
        tell(&app, words);
    }
}

/// What the shell in `label` says of its forges.
fn said(app: &AppHandle, label: &str, words: &str) {
    let Some(Said { forges, at, waits }) = BASE64.decode(words).ok().and_then(|bytes| String::from_utf8(bytes).ok()).and_then(|text| Said::read(&text)) else { return };
    let client = app.state::<Client>();
    let Some(shown) = client.shown(label) else { return };
    // The server may not be in the book yet, and takes this with it when it is.
    client.change_shown(label, |shown| (shown.server.forges, shown.server.at, shown.server.waits) = (forges.clone(), at.clone(), waits));
    let is_news = client.book.lock().unwrap().get(&shown.server.id).is_some_and(|s| s.forges != forges || s.at != at || s.waits != waits);
    if is_news {
        let done = client.change(|book| {
            if let Some(server) = book.servers.iter_mut().find(|s| s.id == shown.server.id) {
                (server.forges, server.at, server.waits) = (forges, at, waits);
            }
        });
        if let Err(words) = done {
            eprintln!("{words}");
        }
        changed(app);
    }
}

/// Go to a server in the book, at one of its forges if `hash` says so.
async fn visit(app: &AppHandle, id: &str, how: How) -> Result<(), String> {
    let client = app.state::<Client>();
    let server = client.book.lock().unwrap().get(id).cloned().ok_or("That server is not on the list any more.")?;
    // A window that is open already shows how its server is.
    if client.shown(&frame::label_of(&server)).is_some_and(|shown| shown.is_proven) {
        client.change(|book| book.last = Some(server.id.clone()))?;
        return frame::show_server(app, &server, how);
    }
    let was = client.front.lock().unwrap().clone();
    let is_early = frame::show_early(app, &server, &how)?;
    let done = reach(app, servers::address(&server.origin)?.origin, Some(server.title.clone()), how).await;
    let mut unreached = client.unreached.lock().unwrap();
    let is_news = if done.is_ok() { unreached.remove(&server.id) } else { unreached.insert(server.id.clone()) };
    drop(unreached);
    if is_news {
        changed(app);
    }
    // It did not say that it is who it was, so what is kept of it is not to be looked at as if it had.
    if is_early && client.shown(&frame::label_of(&server)).is_some_and(|shown| !shown.is_proven) {
        frame::withdraw(app, &server, was);
        if let Err(words) = done {
            tell(app, words);
        }
        return Ok(());
    }
    done
}

/// Go where an address leads, in a server that is in the book or is not yet.
async fn follow(app: &AppHandle, to: Address) -> Result<(), String> {
    let how = How { hash: to.hash.clone(), ..How::default() };
    match known_at(app, &to) {
        Some(server) => visit(app, &server.id, how).await,
        None => reach(app, to.origin, None, how).await,
    }
}

fn known_at(app: &AppHandle, to: &Address) -> Option<Server> {
    let origin = to.origin.origin().ascii_serialization();
    app.state::<Client>().book.lock().unwrap().servers.iter().find(|s| s.origin == origin).cloned()
}

/// Whether an address is one of the screens of a server in the book.
fn is_ours(app: &AppHandle, url: &Url) -> bool {
    let client = app.state::<Client>();
    let book = client.book.lock().unwrap();
    book.servers.iter().filter_map(|server| server.url(None)).any(|shell| shell.origin() == url.origin() && shell.path() == url.path())
}

/// Do what a link says that came from outside: from the system, another app, or a page. Anybody can make one, so
/// whatever changes who is signed in where, or what is on the list, is asked first.
async fn come_by(app: AppHandle, url: Url) {
    let client = app.state::<Client>();
    let done = match (url.scheme(), url.host_str()) {
        ("qs", Some("in")) => {
            let asked = client.handover.lock().unwrap().take_if(|asked| asked.is_for(&url));
            let Some((server, hash)) = asked.and_then(|asked| Some((asked.server.clone(), asked.open(&url)?))) else {
                return tell(&app, "That sign-in is not one the app asked for, or it took too long. Ask the browser once more.".into());
            };
            visit(&app, &server, How { hash: Some(hash), ..How::default() }).await
        }
        ("qs", Some("open")) | ("https" | "http", _) => {
            let typed = if url.scheme() == "qs" { handover::part(&url, "u").unwrap_or_default() } else { url.into() };
            match servers::address(&typed) {
                Ok(to) => {
                    let known = known_at(&app, &to);
                    if known.is_some() && does(to.hash.as_deref()).is_none() {
                        follow(&app, to).await
                    } else {
                        let called = known.as_ref().map_or_else(|| servers::host_of(&to.origin), |s| s.title.clone());
                        *client.ask.lock().unwrap() = Some(Ask::Link { to, called, is_known: known.is_some() });
                        frame::show_list(&app);
                        changed(&app);
                        Ok(())
                    }
                }
                Err(words) => Err(words),
            }
        }
        _ => return,
    };
    if let Err(words) = done {
        tell(&app, words);
    }
}

/// What a link does when it is opened, besides showing a screen.
fn does(hash: Option<&str>) -> Option<&'static str> {
    [("device=", "sign-in"), ("join=", "invite"), ("claim=", "own"), ("app=", "nothing")]
        .into_iter()
        .find(|(is, _)| hash.is_some_and(|hash| hash.starts_with(is)))
        .map(|(_, what)| what)
}

/// As whom a link says that it signs this device in: the third part of `device=<id>.<code>.<name>`.
fn signs_in_as(hash: Option<&str>) -> Option<String> {
    let said = URL_SAFE_NO_PAD.decode(hash?.strip_prefix("device=")?.splitn(3, '.').nth(2)?).ok()?;
    Some(String::from_utf8(said).ok()?.trim().chars().take(40).collect()).filter(|name: &String| !name.is_empty())
}

/// The system has a link for the app.
#[cfg(any(target_vendor = "apple", target_os = "android"))]
fn opened(app: &AppHandle, url: Url) {
    let client = app.state::<Client>();
    if client.started.load(std::sync::atomic::Ordering::SeqCst) {
        tauri::async_runtime::spawn(come_by(app.clone(), url));
    } else {
        *client.link.lock().unwrap() = Some(url);
    }
}

/// Have the browser of this device sign the app in to the server that `label` shows.
fn sign_in_with_browser(app: &AppHandle, label: &str) {
    let client = app.state::<Client>();
    let Some(server) = client.shown(label).map(|shown| shown.server) else { return };
    let asked = Handover::new(server.id.clone());
    // With the page's own name in it, so that no system gives this address back to the app.
    let url = server.url(Some(&format!("app={}", asked.said))).and_then(|mut url| {
        url.path_segments_mut().ok()?.pop_if_empty().push("index.html");
        Some(url)
    });
    let Some(url) = url else { return };
    *client.handover.lock().unwrap() = Some(asked);
    frame::open_outside(app, &url);
}

fn at_forge(forge: Option<&str>) -> Option<String> {
    forge.map(|forge| format!("/f/{forge}"))
}

/// The book is another than it was: the menu and the list show what it has now.
fn changed(app: &AppHandle) {
    #[cfg(desktop)]
    if let Err(error) = menu::draw(app) {
        eprintln!("cannot draw the menu: {error}");
    }
    if let Some(window) = app.get_webview_window(frame::MAIN) {
        let _ = window.eval("dispatchEvent(new Event('quicksilver-changed'))");
    }
}

/// Say on the list what went wrong elsewhere.
fn tell(app: &AppHandle, words: String) {
    *app.state::<Client>().trouble.lock().unwrap() = Some(words);
    frame::show_list(app);
}

/// The first thing the list asks. Once in the life of the client it opens the last server.
#[tauri::command]
async fn start(app: AppHandle) -> Result<(), String> {
    if !frame::first_time(&app) {
        return Ok(());
    }
    frame::sweep(&app).await;
    // A link that the app was started with is what somebody wants to see now.
    let link = app.state::<Client>().link.lock().unwrap().take();
    if let Some(link) = link {
        come_by(app, link).await;
        return Ok(());
    }
    let last = app.state::<Client>().book.lock().unwrap().last.clone();
    match last {
        Some(id) => visit(&app, &id, How::default()).await,
        None => Ok(()),
    }
}

#[derive(serde::Serialize)]
struct Listing {
    servers: Vec<Server>,
    last: Option<String>,
    trouble: Option<String>,
    ask: Option<Asked>,
    unreached: HashSet<String>,
    /// Whether there is a server's window to go back to.
    is_over: bool,
    /// Whether the camera is wanted now, as a server's page asked. It is said once.
    scans: bool,
}

#[derive(serde::Serialize)]
struct Asked {
    /// `same`, `other` or `link`.
    what: &'static str,
    title: String,
    was: String,
    now: String,
    /// What a link does: `sign-in`, `invite`, `own`, or nothing but to add the server.
    does: Option<&'static str>,
    /// As whom a link that signs in says it does.
    who: Option<String>,
    is_known: bool,
}

#[tauri::command]
fn list(client: State<'_, Client>) -> Listing {
    let Book { servers, last } = client.book.lock().unwrap().clone();
    let ask = client.ask.lock().unwrap().clone().map(|ask| match ask {
        Ask::Found { is_same, known, new, .. } => {
            Asked { what: if is_same { "same" } else { "other" }, title: known.title, was: known.origin, now: new.origin, does: None, who: None, is_known: true }
        }
        Ask::Link { to, called, is_known } => {
            let origin = to.origin.origin().ascii_serialization();
            Asked { what: "link", title: called, was: origin.clone(), now: origin, does: does(to.hash.as_deref()), who: signs_in_as(to.hash.as_deref()), is_known }
        }
    });
    let unreached = client.unreached.lock().unwrap().clone();
    Listing {
        servers,
        last,
        trouble: client.trouble.lock().unwrap().take(),
        ask,
        unreached,
        is_over: client.front.lock().unwrap().is_some(),
        scans: client.scans.swap(false, std::sync::atomic::Ordering::SeqCst),
    }
}

/// Go to what somebody typed or pasted: a server, or a link into one.
#[tauri::command]
async fn add(app: AppHandle, typed: String) -> Result<(), String> {
    follow(&app, servers::address(&typed)?).await
}

#[tauri::command]
async fn open(app: AppHandle, id: String, forge: Option<String>, beside: bool) -> Result<(), String> {
    visit(&app, &id, How { hash: at_forge(forge.as_deref()), beside, door: false }).await
}

/// Where a server makes a forge, or lets somebody into one.
#[tauri::command]
async fn make(app: AppHandle, id: String) -> Result<(), String> {
    visit(&app, &id, How { hash: Some("/new".into()), ..How::default() }).await
}

/// What the list asked. Of a link, yes is to follow it. Of a server that was found, yes is its new address, or whoever has the old one now; no leaves the
/// one in the book as it is, and has a server at a new address beside it.
#[tauri::command]
async fn answer(app: AppHandle, yes: bool) -> Result<(), String> {
    let client = app.state::<Client>();
    let asked = client.ask.lock().unwrap().take();
    let (is_same, known, new, hash) = match asked {
        Some(Ask::Found { is_same, known, new, hash }) => (is_same, *known, *new, hash),
        Some(Ask::Link { to, .. }) if yes => return follow(&app, to).await,
        _ => return Ok(()),
    };
    if !yes && !is_same {
        frame::forget(&app, &new).await;
        return Ok(());
    }
    client.change(|book| {
        book.put(new.clone(), yes.then_some(known.id.as_str()));
        book.last = Some(new.id.clone());
    })?;
    if yes {
        frame::forget(&app, &known).await;
    }
    changed(&app);
    visit(&app, &new.id, How { hash, ..How::default() }).await
}

/// Take a server off the list, and sign this device out of it.
#[tauri::command]
async fn remove(app: AppHandle, id: String) -> Result<(), String> {
    let Some(server) = app.state::<Client>().change(|book| book.remove(&id))? else { return Ok(()) };
    frame::forget(&app, &server).await;
    changed(&app);
    Ok(())
}

/// Back to what was open, without going anywhere.
#[tauri::command]
fn leave(app: AppHandle) {
    frame::leave_list(&app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        // Without its script, which would take the links of every page and call a command that no page may.
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .invoke_handler(tauri::generate_handler![start, list, add, open, make, answer, remove, leave])
        .on_window_event(frame::happened)
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            crash::keep(dir.join(crash::FILE));
            let path = dir.join("servers.json");
            let book = Book::read(&path).map_err(|error| format!("cannot read {}: {error}", path.display()))?;
            app.manage(Client {
                path,
                book: Mutex::new(book),
                shown: Mutex::default(),
                front: Mutex::default(),
                key: proof::nonce(),
                started: AtomicBool::new(false),
                opened: Mutex::default(),
                trouble: Mutex::default(),
                ask: Mutex::default(),
                unreached: Mutex::default(),
                link: Mutex::default(),
                handover: Mutex::default(),
                scans: AtomicBool::new(false),
                saving: Mutex::default(),
                #[cfg(desktop)]
                drawn: Mutex::default(),
            });
            changed(app.handle());
            frame::show_list(app.handle());
            #[cfg(feature = "drive")]
            drive::listen(app.handle());
            Ok(())
        });
    #[cfg(desktop)]
    let builder = builder.on_menu_event(|app, event| menu::chosen(app, event.id().as_ref()));
    let app = builder.build(tauri::generate_context!()).expect("the client could not start");
    app.run(|app, event| {
        #[cfg(any(target_vendor = "apple", target_os = "android"))]
        if let tauri::RunEvent::Opened { urls } = event {
            urls.into_iter().for_each(|url| opened(app, url));
        }
        #[cfg(not(any(target_vendor = "apple", target_os = "android")))]
        let _ = (app, event);
    });
}
