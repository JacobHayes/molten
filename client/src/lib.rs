//! The Molten client: a frame around the screens that Molten servers serve themselves. See `docs/client.md`.
mod dialogs;
mod frame;
#[cfg(desktop)]
mod menu;
mod servers;

use servers::{Book, Server};
use std::{
    collections::HashMap,
    hash::{BuildHasher, Hasher, RandomState},
    path::PathBuf,
    sync::{Mutex, atomic::AtomicBool},
    time::Instant,
};
use tauri::{AppHandle, Manager, State};

pub struct Client {
    path: PathBuf,
    book: Mutex<Book>,
    /// Which server each webview shows. One that shows the servers screen is not here.
    shown: Mutex<HashMap<String, Server>>,
    /// What tells the client's own script in a page from the frames inside that page. Made anew at every start.
    key: String,
    started: AtomicBool,
    opened: Mutex<Option<Instant>>,
    /// What the servers screen is to say the next time it looks.
    trouble: Mutex<Option<String>>,
    /// The servers that the menu has, to draw it again only when they changed.
    #[cfg(desktop)]
    drawn: Mutex<Option<Vec<(String, String)>>>,
}

impl Client {
    fn shown(&self, label: &str) -> Option<Server> {
        self.shown.lock().unwrap().get(label).cloned()
    }

    fn show(&self, label: &str, server: Option<Server>) {
        let mut shown = self.shown.lock().unwrap();
        match server {
            Some(server) => shown.insert(label.into(), server),
            None => shown.remove(label),
        };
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

async fn look(origin: &tauri::Url) -> Result<servers::Found, String> {
    let origin = origin.clone();
    tauri::async_runtime::spawn_blocking(move || servers::look(&origin)).await.map_err(|error| error.to_string())?
}

/// Ask a server that is known whether it is there, and show it if so.
async fn visit(app: &AppHandle, id: &str) -> Result<(), String> {
    let client = app.state::<Client>();
    let server = client.book.lock().unwrap().get(id).cloned().ok_or("That server is not on the list any more.")?;
    // A window that is open already shows how its server is.
    let is_open = cfg!(desktop) && app.get_webview_window(&frame::label_of(&server)).is_some();
    let server = if is_open {
        client.change(|book| book.last = Some(server.id.clone()))?;
        server
    } else {
        let found = look(&servers::address(&server.origin)?.origin).await?;
        client.change(|book| {
            let server = book.keep(found);
            book.last = Some(server.id.clone());
            server
        })?
    };
    renamed(app);
    frame::show_server(app, &server, None)
}

fn renamed(app: &AppHandle) {
    #[cfg(desktop)]
    if let Err(error) = menu::draw(app) {
        eprintln!("cannot draw the menu: {error}");
    }
    #[cfg(mobile)]
    let _ = app;
}

/// The first thing the servers screen asks. Once in the life of the client it opens the last server.
#[tauri::command]
async fn start(app: AppHandle) -> Result<(), String> {
    if !frame::first_time(&app) {
        return Ok(());
    }
    let last = app.state::<Client>().book.lock().unwrap().last.clone();
    match last {
        Some(id) => visit(&app, &id).await,
        None => Ok(()),
    }
}

#[derive(serde::Serialize)]
struct Listing {
    servers: Vec<Server>,
    last: Option<String>,
    trouble: Option<String>,
}

#[tauri::command]
fn servers(client: State<'_, Client>) -> Listing {
    let Book { servers, last } = client.book.lock().unwrap().clone();
    Listing { servers, last, trouble: client.trouble.lock().unwrap().take() }
}

#[tauri::command]
async fn add(app: AppHandle, typed: String) -> Result<(), String> {
    let address = servers::address(&typed)?;
    let found = look(&address.origin).await?;
    let server = app.state::<Client>().change(|book| {
        let server = book.keep(found);
        book.last = Some(server.id.clone());
        server
    })?;
    renamed(&app);
    frame::show_server(&app, &server, address.hash.as_deref())
}

#[tauri::command]
async fn open(app: AppHandle, id: String) -> Result<(), String> {
    visit(&app, &id).await
}

/// Take a server off the list, and sign this device out of it.
#[tauri::command]
async fn remove(app: AppHandle, id: String) -> Result<(), String> {
    let client = app.state::<Client>();
    let Some(server) = client.change(|book| book.remove(&id))? else { return Ok(()) };
    #[cfg(desktop)]
    if let Some(window) = app.get_webview_window(&frame::label_of(&server)) {
        let _ = window.close();
    }
    client.show(&frame::label_of(&server), None);
    renamed(&app);
    forget(&app, &server);
    Ok(())
}

/// Let go of what a server has kept here, its sign-in first of all.
#[cfg(not(any(target_vendor = "apple", target_os = "android")))]
fn forget(app: &AppHandle, server: &Server) {
    if let Ok(store) = frame::store_of(app, server) {
        let _ = std::fs::remove_dir_all(store);
    }
}

#[cfg(any(target_vendor = "apple", target_os = "android"))]
fn forget(app: &AppHandle, server: &Server) {
    let Some(url) = server.url(None) else { return };
    // Cookies know no ports, so another server on that host may be signed in with the same ones.
    let shares = app.state::<Client>().book.lock().unwrap().servers.iter().any(|s| s.url(None).is_some_and(|other| other.host_str() == url.host_str()));
    if let Some(webview) = app.get_webview_window(frame::MAIN).filter(|_| !shares) {
        for cookie in webview.cookies_for_url(url).unwrap_or_default() {
            let _ = webview.delete_cookie(cookie);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        // Without its script, which would take the links of every page and call a command that no page may.
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .invoke_handler(tauri::generate_handler![start, servers, add, open, remove])
        .setup(|app| {
            let path = app.path().app_data_dir()?.join("servers.json");
            let book = Book::read(&path).map_err(|error| format!("cannot read {}: {error}", path.display()))?;
            let word = || RandomState::new().build_hasher().finish();
            app.manage(Client {
                path,
                book: Mutex::new(book),
                shown: Mutex::default(),
                key: format!("{:016x}{:016x}", word(), word()),
                started: AtomicBool::new(false),
                opened: Mutex::default(),
                trouble: Mutex::default(),
                #[cfg(desktop)]
                drawn: Mutex::default(),
            });
            renamed(app.handle());
            frame::build(app.handle(), frame::MAIN, None)?;
            Ok(())
        });
    #[cfg(desktop)]
    let builder = builder.on_menu_event(|app, event| menu::chosen(app, event.id().as_ref()));
    builder.run(tauri::generate_context!()).expect("the client could not start");
}
