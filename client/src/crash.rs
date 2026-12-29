//! What a panic said, kept in a file beside the list of servers. A phone shows what an app prints to nobody, and a panic
//! in the event loop ends the app before anything else could be asked about it. `e2e/client.mjs` fails on what it finds here.
use std::{backtrace::Backtrace, fs, io::Write, path::PathBuf, time::SystemTime};

pub const FILE: &str = "crashed.txt";
/// More than this is thrown away at the next start.
const MOST: u64 = 256 * 1024;

pub fn keep(path: PathBuf) {
    if fs::metadata(&path).is_ok_and(|file| file.len() > MOST) {
        let _ = fs::remove_file(&path);
    }
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |panic| {
        let at = SystemTime::UNIX_EPOCH.elapsed().map_or(0, |since| since.as_secs());
        let thread = std::thread::current();
        let words = format!("{at} {} {:?}: {panic}\n{}\n", env!("CARGO_PKG_VERSION"), thread.name(), Backtrace::force_capture());
        // Added to what is there, since one panic may lead to another and it is the first that matters.
        let _ = path.parent().map(fs::create_dir_all);
        let _ = fs::OpenOptions::new().create(true).append(true).open(&path).and_then(|mut file| file.write_all(words.as_bytes()));
        before(panic);
    }));
}
