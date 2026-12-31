//! What a script needs to use the app as a person does and to see what came of it (`e2e/client.mjs`). It is in no build
//! but one made for that, and listens on this computer alone, at the port that `QUICKSILVER_DRIVE` says.
//!
//! On a Mac this presses: an event is sent to the window as the system would send it, so it is WebKit that finds what
//! is under it. That needs neither leave to control the computer nor an unlocked screen, which tools from outside do.
//! On the simulator `idb` presses, from outside, and this only looks. So does `adb` for Android, where nobody can give
//! an app an environment, so the port is always the same one.
#[cfg(not(debug_assertions))]
compile_error!("`drive` lets anybody on this computer use the app, and is for debug builds alone");

use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc::channel,
    },
    time::Duration,
};
use tauri::{AppHandle, Manager};

const LONG: Duration = Duration::from_secs(10);

/// The last address that was for the browser of the system.
pub static OUTSIDE: Mutex<Option<String>> = Mutex::new(None);
static DRIVEN: AtomicBool = AtomicBool::new(false);

pub fn is_driven() -> bool {
    DRIVEN.load(Ordering::Relaxed)
}

pub fn listen(app: &AppHandle) {
    let port = std::env::var("QUICKSILVER_DRIVE").ok().and_then(|port| port.parse::<u16>().ok());
    let Some(port) = port.or(cfg!(target_os = "android").then_some(18990)) else { return };
    let listener = TcpListener::bind(("127.0.0.1", port)).expect("the port to be driven from");
    let app = app.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            DRIVEN.store(true, Ordering::Relaxed);
            let app = app.clone();
            std::thread::spawn(move || {
                let Ok(mut answers) = stream.try_clone() else { return };
                for line in BufReader::new(stream).lines().map_while(Result::ok) {
                    let done = serde_json::from_str(&line).map_err(|error| error.to_string()).and_then(|asked: Value| obey(&app, &asked));
                    let answer = done.map_or_else(|error| json!({ "error": error }), |ok| json!({ "ok": ok }));
                    if writeln!(answers, "{answer}").is_err() {
                        return;
                    }
                }
            });
        }
    });
}

fn obey(app: &AppHandle, asked: &Value) -> Result<Value, String> {
    let text = |name: &str| asked[name].as_str().map(str::to_string).ok_or(format!("no {name}"));
    let window = || app.get_webview_window(asked["window"].as_str().unwrap_or_default()).ok_or("no such window");
    match text("do")?.as_str() {
        "windows" => {
            let front = app.state::<crate::Client>().front.lock().unwrap().clone();
            Ok(app.webview_windows().values().map(|w| json!({ "label": w.label(), "title": w.title().unwrap_or_default(), "visible": w.is_visible().unwrap_or(false), "front": front.as_deref() == Some(w.label()) })).collect())
        }
        "outside" => Ok(json!(OUTSIDE.lock().unwrap().take())),
        "eval" => {
            #[cfg(target_os = "macos")]
            mac::in_sight(&window()?)?;
            let (say, said) = channel();
            let js = format!(
                "(() => {{ try {{ return JSON.stringify({{ ok: ({}) ?? null }}); }} catch (error) {{ return JSON.stringify({{ error: String(error) }}); }} }})()",
                text("js")?
            );
            window()?.eval_with_callback(js, move |answer| drop(say.send(answer))).map_err(|error| error.to_string())?;
            let answer = said.recv_timeout(LONG).map_err(|_| "the page does not answer")?;
            // The page's answer is JSON in a text, which comes here as JSON once more.
            let answer = serde_json::from_str::<String>(&answer).map_err(|error| format!("{error}: {answer}"))?;
            let answer: Value = serde_json::from_str(&answer).map_err(|error| error.to_string())?;
            answer.get("ok").cloned().ok_or_else(|| answer["error"].to_string())
        }
        // What is kept here for each server, by the place it is kept in.
        #[cfg(target_vendor = "apple")]
        "stores" => {
            let stores = tauri::async_runtime::block_on(app.fetch_profile_identifiers()).map_err(|error| error.to_string())?;
            stores.iter().map(|store| Ok((format!("{:032x}", u128::from_be_bytes(*store)), apple::kept(*store)?))).collect()
        }
        #[cfg(target_os = "android")]
        "stores" => {
            let list = app.get_webview_window(crate::frame::MAIN).ok_or("no list")?;
            Ok(crate::android::stores(&list).split(',').filter(|name| !name.is_empty()).map(|name| (name.replace("server-", ""), json!(["cookies"]))).collect())
        }
        #[cfg(target_os = "macos")]
        other => mac::obey(other, asked, window().ok()),
        #[cfg(not(target_os = "macos"))]
        other => Err(format!("cannot {other} here")),
    }
}

#[cfg(target_vendor = "apple")]
mod apple {
    use super::*;
    use block2::RcBlock;
    use dispatch2::DispatchQueue;
    use objc2::{class, msg_send, rc::Retained, runtime::AnyObject};
    use objc2_foundation::{NSArray, NSString, NSUUID};

    /// Do something on the main thread, also while a dialog holds it, which only the main queue gets through.
    pub fn on_main<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
        let (say, said) = channel();
        DispatchQueue::main().exec_async(move || drop(say.send(work())));
        said.recv_timeout(LONG).map_err(|_| "the app does not answer".into())
    }

    /// The sites that a store has something of.
    pub fn kept(store: [u8; 16]) -> Result<Value, String> {
        let (say, said) = channel();
        on_main(move || unsafe {
            let store: Retained<AnyObject> = msg_send![class!(WKWebsiteDataStore), dataStoreForIdentifier: &*NSUUID::from_bytes(store)];
            let all: Retained<AnyObject> = msg_send![class!(WKWebsiteDataStore), allWebsiteDataTypes];
            let found = RcBlock::new(move |records: *mut NSArray<AnyObject>| {
                let names = records.as_ref().map(|records| records.to_vec()).unwrap_or_default();
                let name = |record: &Retained<AnyObject>| -> String {
                    let name: Retained<NSString> = msg_send![record, displayName];
                    name.to_string()
                };
                drop(say.send(names.iter().map(name).collect::<Value>()));
            });
            let () = msg_send![&store, fetchDataRecordsOfTypes: &*all, completionHandler: &*found];
        })?;
        said.recv_timeout(LONG).map_err(|_| "the store does not answer".into())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{apple::on_main, *};
    use base64::{Engine, engine::general_purpose::STANDARD};
    use block2::RcBlock;
    use objc2::{class, msg_send, rc::Retained, runtime::AnyObject};
    use objc2_foundation::{NSArray, NSData, NSPoint, NSRect, NSString};

    const DOWN: usize = 1;
    const UP: usize = 2;
    const SHIFT: usize = 1 << 17;
    const COMMAND: usize = 1 << 20;

    fn app() -> Retained<AnyObject> {
        unsafe { msg_send![class!(NSApplication), sharedApplication] }
    }

    type Buttons = Vec<(String, Retained<AnyObject>)>;

    /// The buttons and the words in a view, and in those in it.
    fn parts(view: &AnyObject, buttons: &mut Buttons, words: &mut Vec<String>) {
        unsafe {
            let is = |class| -> bool { msg_send![view, isKindOfClass: class] };
            if is(class!(NSButton)) {
                let title: Retained<NSString> = msg_send![view, title];
                buttons.push((title.to_string(), Retained::retain(std::ptr::from_ref(view).cast_mut()).unwrap()));
            } else if is(class!(NSTextField)) {
                let text: Retained<NSString> = msg_send![view, stringValue];
                words.push(text.to_string());
            }
            let inside: Retained<NSArray<AnyObject>> = msg_send![view, subviews];
            for view in inside.to_vec() {
                parts(&view, buttons, words);
            }
        }
    }

    fn dialog() -> Option<(Buttons, Vec<String>)> {
        let window: Option<Retained<AnyObject>> = unsafe { msg_send![&app(), modalWindow] };
        let content: Option<Retained<AnyObject>> = unsafe { msg_send![&window?, contentView] };
        let (mut buttons, mut words) = (Vec::new(), Vec::new());
        parts(&*content?, &mut buttons, &mut words);
        Some((buttons, words))
    }

    /// Choose what a menu has at a key with Command. The keys themselves reach only the app that is in front, which
    /// under a locked screen none is. An item has its key in upper case, or Shift among its modifiers.
    unsafe fn choose(menu: &AnyObject, key: &str) -> bool {
        unsafe {
            let items: Retained<NSArray<AnyObject>> = msg_send![menu, itemArray];
            items.to_vec().iter().enumerate().any(|(n, item)| {
                let inside: Option<Retained<AnyObject>> = msg_send![item, submenu];
                if let Some(inside) = inside {
                    return choose(&inside, key);
                }
                let its: Retained<NSString> = msg_send![item, keyEquivalent];
                let held: usize = msg_send![item, keyEquivalentModifierMask];
                let its = if held & SHIFT != 0 { its.to_string().to_uppercase() } else { its.to_string() };
                if its != key || held & COMMAND == 0 {
                    return false;
                }
                let () = msg_send![menu, performActionForItemAtIndex: n as isize];
                true
            })
        }
    }

    /// The webview of a window. A page under a locked screen counts as out of sight, and would be drawn and timed as
    /// one, or put to sleep, so it is told that nothing covers it.
    pub fn in_sight(window: &tauri::WebviewWindow) -> Result<usize, String> {
        let (say, said) = channel();
        window
            .with_webview(move |webview| {
                let _ = say.send(webview.inner() as usize);
            })
            .map_err(|error| error.to_string())?;
        let view = said.recv_timeout(LONG).map_err(|_| "no webview")?;
        on_main(move || unsafe {
            let () = msg_send![&*(view as *const AnyObject), _setWindowOcclusionDetectionEnabled: false];
        })?;
        Ok(view)
    }

    pub fn obey(what: &str, asked: &Value, window: Option<tauri::WebviewWindow>) -> Result<Value, String> {
        let number = |name: &str| asked[name].as_f64().ok_or(format!("no {name}"));
        let text = |name: &str| asked[name].as_str().map(str::to_string).ok_or(format!("no {name}"));
        let view = || in_sight(window.as_ref().ok_or("no such window")?);
        match what {
            "click" => {
                let (view, x, y, held) = (view()?, number("x")?, number("y")?, asked["command"].as_bool().unwrap_or(false));
                on_main(move || unsafe {
                    let view = &*(view as *const AnyObject);
                    let window: Retained<AnyObject> = msg_send![view, window];
                    let none: *const AnyObject = std::ptr::null();
                    // The view goes on under the title bar, and the page begins below it.
                    let (whole, clear): (NSRect, NSRect) = (msg_send![view, bounds], msg_send![&window, contentLayoutRect]);
                    let at: NSPoint = msg_send![view, convertPoint: NSPoint::new(x, y + whole.size.height - clear.size.height), toView: none];
                    let number: isize = msg_send![&window, windowNumber];
                    let event = |kind: usize| -> Retained<AnyObject> {
                        msg_send![class!(NSEvent), mouseEventWithType: kind, location: at, modifierFlags: if held { COMMAND } else { 0 }, timestamp: 0.0f64, windowNumber: number, context: none, eventNumber: 0isize, clickCount: 1isize, pressure: 1.0f32]
                    };
                    let _: bool = msg_send![&window, makeFirstResponder: view];
                    // To the view and not to the window, which keeps the first press for itself when another app is in front.
                    let () = msg_send![view, mouseDown: &*event(DOWN)];
                    let () = msg_send![view, mouseUp: &*event(UP)];
                    Value::Null
                })
            }
            "type" => {
                let (view, words) = (view()?, text("text")?);
                on_main(move || unsafe {
                    let view = &*(view as *const AnyObject);
                    let nowhere = objc2_foundation::NSRange::new(isize::MAX as usize, 0);
                    let () = msg_send![view, insertText: &*NSString::from_str(&words), replacementRange: nowhere];
                    Value::Null
                })
            }
            "keys" => {
                let (key, shift) = (text("key")?, asked["shift"].as_bool().unwrap_or(false));
                on_main(move || unsafe {
                    let menu: Retained<AnyObject> = msg_send![&app(), mainMenu];
                    json!(choose(&menu, &if shift { key.to_uppercase() } else { key }))
                })
            }
            "dialog" => {
                on_main(|| dialog().map_or(Value::Null, |(buttons, words)| json!({ "words": words, "buttons": buttons.iter().map(|(title, _)| title).collect::<Vec<_>>() })))
            }
            "press" => {
                let title = text("title")?;
                on_main(move || {
                    let found = dialog().and_then(|(buttons, _)| buttons.into_iter().find(|(is, _)| *is == title));
                    if let Some((_, button)) = &found {
                        let none: *const AnyObject = std::ptr::null();
                        let () = unsafe { msg_send![&**button, performClick: none] };
                    }
                    json!(found.is_some())
                })
            }
            "picture" => {
                let view = view()?;
                let (say, said) = channel();
                on_main(move || unsafe {
                    let taken = RcBlock::new(move |image: *mut AnyObject, _: *mut AnyObject| {
                        let picture = image.as_ref().map(|image| {
                            let tiff: Retained<NSData> = msg_send![image, TIFFRepresentation];
                            let bits: Retained<AnyObject> = msg_send![class!(NSBitmapImageRep), imageRepWithData: &*tiff];
                            let none: *const AnyObject = std::ptr::null();
                            let png: Retained<NSData> = msg_send![&bits, representationUsingType: 4usize, properties: none];
                            STANDARD.encode(png.to_vec())
                        });
                        drop(say.send(picture));
                    });
                    let none: *const AnyObject = std::ptr::null();
                    let () = msg_send![&*(view as *const AnyObject), takeSnapshotWithConfiguration: none, completionHandler: &*taken];
                })?;
                said.recv_timeout(LONG).ok().flatten().map(Value::String).ok_or_else(|| "no picture".into())
            }
            other => Err(format!("cannot {other}")),
        }
    }
}
