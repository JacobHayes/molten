//! The Molten client: a frame around the screens that Molten servers serve themselves. See `docs/client.md`.
mod dialogs;
#[cfg(feature = "drive")]
mod drive;
mod frame;
#[cfg(desktop)]
mod menu;
mod proof;
mod servers;

use base64::{Engine, engine::general_purpose::STANDARD as BASE64};
use frame::{How, Shown};
use servers::{Book, Found, Known, Look, Said, Server};
use std::{
    collections::HashMap,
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
    /// The forges that the menu has, to draw it again only when they changed.
    #[cfg(desktop)]
    drawn: Mutex<Option<menu::Places>>,
}

/// A server that was found, and one in the book that it has to do with.
#[derive(Clone)]
struct Ask {
    /// Whether they have one key, so that it is the same server at another address. If not, somebody else answers at
    /// the address of the one in the book.
    is_same: bool,
    known: Server,
    new: Server,
    hash: Option<String>,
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
    #[cfg(not(target_os = "android"))]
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
async fn reach(app: &AppHandle, origin: Url, how: How) -> Result<(), String> {
    match look(&origin, None).await? {
        Look::Molten(found) => settle(app, found, None, how).await,
        Look::Door => {
            let known = app.state::<Client>().book.lock().unwrap().servers.iter().find(|s| s.origin == origin.origin().ascii_serialization()).cloned();
            frame::show_server(app, &known.unwrap_or_else(|| servers::unseen(&origin)), How { door: true, ..how })
        }
    }
}

async fn look(origin: &Url, cookies: Option<String>) -> Result<Look, String> {
    let origin = origin.clone();
    tauri::async_runtime::spawn_blocking(move || servers::look(&origin, cookies.as_deref())).await.map_err(|error| error.to_string())?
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
    *client.ask.lock().unwrap() = Some(Ask { is_same, known, new: as_found(seen, found), hash: how.hash });
    frame::show_list(app);
    Ok(())
}

/// A server that is new here, as it was found. If its window is open already, it is the one that window shows.
fn as_found(seen: Option<Server>, found: Found) -> Server {
    let new = Server::new(found);
    match seen {
        Some(seen) => Server { id: seen.id, forges: seen.forges, at: seen.at, doors: seen.doors, ..new },
        None => new,
    }
}

/// A window whose server has something in front of it shows the shell. If that is because this person was let in, the
/// server says now who it is.
async fn arrived(app: AppHandle, label: String) {
    let client = app.state::<Client>();
    let (Some(shown), Some(window)) = (client.shown(&label), app.get_webview_window(&label)) else { return };
    let Ok(origin) = Url::parse(&shown.server.origin) else { return };
    let cookies = window.cookies_for_url(origin.clone()).unwrap_or_default();
    let cookies = cookies.iter().map(|c| format!("{}={}", c.name(), c.value())).collect::<Vec<_>>().join("; ");
    let done = match look(&origin, Some(cookies)).await {
        // It was the door that showed itself at the shell's address.
        Ok(Look::Door) => return,
        Ok(Look::Molten(found)) => {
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
    let Some(Said { forges, at }) = BASE64.decode(words).ok().and_then(|bytes| String::from_utf8(bytes).ok()).and_then(|text| Said::read(&text)) else { return };
    let client = app.state::<Client>();
    let Some(shown) = client.shown(label) else { return };
    // The server may not be in the book yet, and takes this with it when it is.
    client.change_shown(label, |shown| (shown.server.forges, shown.server.at) = (forges.clone(), at.clone()));
    let is_news = client.book.lock().unwrap().get(&shown.server.id).is_some_and(|s| s.forges != forges || s.at != at);
    if is_news {
        let done = client.change(|book| {
            if let Some(server) = book.servers.iter_mut().find(|s| s.id == shown.server.id) {
                (server.forges, server.at) = (forges, at);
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
    if client.shown(&frame::label_of(&server)).is_some() {
        client.change(|book| book.last = Some(server.id.clone()))?;
        return frame::show_server(app, &server, how);
    }
    reach(app, servers::address(&server.origin)?.origin, how).await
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
        let _ = window.eval("dispatchEvent(new Event('molten-changed'))");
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
    /// Whether there is a server's window to go back to.
    is_over: bool,
}

#[derive(serde::Serialize)]
struct Asked {
    is_same: bool,
    title: String,
    was: String,
    now: String,
}

#[tauri::command]
fn list(client: State<'_, Client>) -> Listing {
    let Book { servers, last } = client.book.lock().unwrap().clone();
    let ask = client.ask.lock().unwrap().clone().map(|ask| Asked { is_same: ask.is_same, title: ask.known.title, was: ask.known.origin, now: ask.new.origin });
    Listing { servers, last, trouble: client.trouble.lock().unwrap().take(), ask, is_over: client.front.lock().unwrap().is_some() }
}

/// Go to what somebody typed or pasted: a server, or a link into one.
#[tauri::command]
async fn add(app: AppHandle, typed: String) -> Result<(), String> {
    let address = servers::address(&typed)?;
    let origin = address.origin.origin().ascii_serialization();
    let how = How { hash: address.hash, ..How::default() };
    let known = app.state::<Client>().book.lock().unwrap().servers.iter().find(|s| s.origin == origin).map(|s| s.id.clone());
    match known {
        Some(id) => visit(&app, &id, how).await,
        None => reach(&app, address.origin, how).await,
    }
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

/// What the list asked of a server that was found. Yes is its new address, or whoever has the old one now; no leaves the
/// one in the book as it is, and has a server at a new address beside it.
#[tauri::command]
async fn answer(app: AppHandle, yes: bool) -> Result<(), String> {
    let client = app.state::<Client>();
    let Some(Ask { is_same, known, new, hash }) = client.ask.lock().unwrap().take() else { return Ok(()) };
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
            let path = app.path().app_data_dir()?.join("servers.json");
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
    builder.run(tauri::generate_context!()).expect("the client could not start");
}
