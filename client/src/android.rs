//! What Android needs beside Tauri: `android/Quicksilver.kt`, called by name on the activity that a webview is in.
use jni::{
    JNIEnv,
    objects::{JObject, JString, JValue},
};
use std::{sync::mpsc::channel, time::Duration};
use tauri::WebviewWindow;

pub const LIST: &str = "MainActivity";
pub const SERVER: &str = "ServerActivity";
/// How much of a file goes through a page's answer at once, before it is written as text.
const PART: usize = 768 * 1024;

fn on(window: &WebviewWindow, work: impl FnOnce(&mut JNIEnv, &JObject) -> jni::errors::Result<()> + Send + 'static) {
    let done = window.with_webview(move |webview| {
        webview.jni_handle().exec(move |env, activity, _| {
            if let Err(error) = work(env, activity) {
                let _ = env.exception_describe();
                let _ = env.exception_clear();
                eprintln!("android: {error}");
            }
        });
    });
    if let Err(error) = done {
        eprintln!("android: {error}");
    }
}

/// Call something that takes texts, and gives nothing back.
fn call(window: &WebviewWindow, name: &'static str, texts: Vec<String>) {
    on(window, move |env, activity| {
        let texts = texts.iter().map(|text| env.new_string(text)).collect::<Result<Vec<_>, _>>()?;
        let given: Vec<JValue> = texts.iter().map(|text| JValue::Object(text)).collect();
        env.call_method(activity, name, format!("({})V", "Ljava/lang/String;".repeat(given.len())), &given).map(|_| ())
    });
}

pub fn to_front(window: &WebviewWindow) {
    call(window, "toFront", vec![]);
}

pub fn close(window: &WebviewWindow) {
    call(window, "finish", vec![]);
}

pub fn load_kept(window: &WebviewWindow, url: &str) {
    call(window, "loadKept", vec![url.into()]);
}

pub fn ask_again(window: &WebviewWindow) {
    call(window, "askAgain", vec![]);
}

pub fn forget(list: &WebviewWindow, name: &str) {
    call(list, "forget", vec![name.into()]);
}

pub fn sweep(list: &WebviewWindow, kept: &[String]) {
    call(list, "sweep", vec![kept.join(",")]);
}

/// The cookies that a server's own store has for an address, as a request says them.
pub fn cookies(window: &WebviewWindow, url: &str) -> String {
    let (say, said) = channel();
    let (name, url) = (window.label().to_string(), url.to_string());
    on(window, move |env, activity| {
        let (name, url) = (env.new_string(name)?, env.new_string(url)?);
        let found = env.call_method(activity, "cookies", "(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;", &[(&name).into(), (&url).into()])?.l()?;
        let found = JString::from(found);
        let _ = say.send(String::from(env.get_string(&found)?));
        Ok(())
    });
    said.recv_timeout(Duration::from_secs(5)).unwrap_or_default()
}

/// The profiles that anybody is signed in with, for a check.
#[cfg(feature = "drive")]
pub fn stores(list: &WebviewWindow) -> String {
    let (say, said) = channel();
    on(list, move |env, activity| {
        let found = JString::from(env.call_method(activity, "stores", "()Ljava/lang/String;", &[])?.l()?);
        let _ = say.send(String::from(env.get_string(&found)?));
        Ok(())
    });
    said.recv_timeout(Duration::from_secs(5)).unwrap_or_default()
}

/// Write a file that the page `window` shows has ready (`quicksilverApp.file` in `page.js`) into the phone's downloads.
/// A webview hands nobody the bytes of what a page made, so they are asked for piece by piece.
pub fn save(window: &WebviewWindow, id: &str) {
    let ask = |js: String| -> Option<serde_json::Value> {
        let (say, said) = channel();
        window.eval_with_callback(js, move |answer| drop(say.send(answer))).ok()?;
        serde_json::from_str(&said.recv_timeout(Duration::from_secs(20)).ok()?).ok()
    };
    let id = serde_json::to_string(id).unwrap_or_default();
    let Some(about) = ask(format!("quicksilverApp.file({id})")) else { return };
    let (Some(name), Some(size)) = (about["name"].as_str().map(str::to_string), about["size"].as_u64()) else { return };
    let (say, said) = channel();
    on(window, move |env, activity| {
        let name = env.new_string(name)?;
        let _ = say.send(env.call_method(activity, "saveBegin", "(Ljava/lang/String;)Z", &[(&name).into()])?.z()?);
        Ok(())
    });
    if !said.recv_timeout(Duration::from_secs(10)).unwrap_or(false) {
        return;
    }
    let is_whole = (0..size).step_by(PART).all(|from| {
        let part = ask(format!("quicksilverApp.file({id}, {from}, {PART})"));
        let Some(part) = part.as_ref().and_then(serde_json::Value::as_str) else { return false };
        call(window, "saveMore", vec![part.to_string()]);
        true
    });
    on(window, move |env, activity| env.call_method(activity, "saveEnd", "(Z)V", &[is_whole.into()]).map(|_| ()));
    let _ = ask(format!("quicksilverApp.file({id}, null)"));
}
