//! `alert` and `confirm` of a page, on Apple's systems. WebKit leaves them to the app, and wry, which Tauri shows
//! pages with, has neither: `confirm` answers no without a word, so nothing that asks first can be done. The shell
//! asks that way, and so do the pages of apps, which can ask in no other. So wry's delegate learns both here.
#[cfg(not(target_vendor = "apple"))]
pub fn install(_: &tauri::WebviewWindow) {}

#[cfg(target_vendor = "apple")]
pub use apple::install;
#[cfg(target_os = "ios")]
pub use apple::share;

#[cfg(target_vendor = "apple")]
mod apple {
    use block2::Block;
    use objc2::{
        ffi::class_addMethod,
        msg_send,
        runtime::{AnyClass, AnyObject, Bool, Imp, Sel},
        sel,
    };
    use objc2_foundation::{MainThreadMarker, NSString};
    use std::mem::transmute;

    pub fn install(window: &tauri::WebviewWindow) {
        #[cfg(target_os = "ios")]
        let (app, label) = (tauri::Manager::app_handle(window).clone(), window.label().to_string());
        let done = window.with_webview(move |webview| {
            let view = webview.inner().cast::<AnyObject>();
            #[cfg(target_os = "ios")]
            links::learn(view, app, label);
            // SAFETY: `view` is the live WKWebView of this window, and this runs on the main thread. The functions
            // have the signatures that WKUIDelegate gives these selectors, which the encodings say too.
            unsafe {
                let delegate: *mut AnyObject = msg_send![view, UIDelegate];
                let Some(class) = delegate.as_ref().map(AnyObject::class) else { return };
                let class = std::ptr::from_ref::<AnyClass>(class).cast_mut();
                // Adding one that is there already does nothing.
                class_addMethod(
                    class,
                    sel!(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:),
                    transmute::<AlertFn, Imp>(alert),
                    c"v@:@@@@?".as_ptr(),
                );
                class_addMethod(
                    class,
                    sel!(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:),
                    transmute::<ConfirmFn, Imp>(confirm),
                    c"v@:@@@@?".as_ptr(),
                );
                #[cfg(target_os = "ios")]
                links::add(class);
                // WebKit asked the delegate what it can do when it was set, so it is set again.
                let none: *mut AnyObject = std::ptr::null_mut();
                let () = msg_send![view, setUIDelegate: none];
                let () = msg_send![view, setUIDelegate: delegate];
            }
        });
        if let Err(error) = done {
            eprintln!("the page cannot ask anything: {error}");
        }
    }

    type AlertFn = unsafe extern "C-unwind" fn(&AnyObject, Sel, &AnyObject, &NSString, &AnyObject, &Block<dyn Fn()>);
    type ConfirmFn = unsafe extern "C-unwind" fn(&AnyObject, Sel, &AnyObject, &NSString, &AnyObject, &Block<dyn Fn(Bool)>);

    unsafe extern "C-unwind" fn alert(_: &AnyObject, _: Sel, view: &AnyObject, words: &NSString, _: &AnyObject, done: &Block<dyn Fn()>) {
        let done = done.copy();
        ask(view, words, false, move |_| done.call(()));
    }

    unsafe extern "C-unwind" fn confirm(_: &AnyObject, _: Sel, view: &AnyObject, words: &NSString, _: &AnyObject, done: &Block<dyn Fn(Bool)>) {
        let done = done.copy();
        ask(view, words, true, move |yes| done.call((Bool::new(yes),)));
    }

    /// The first line of what a page asks is the question, and the rest explains it.
    fn parts(words: &NSString) -> (objc2::rc::Retained<NSString>, objc2::rc::Retained<NSString>) {
        let words = words.to_string();
        let (first, rest) = words.split_once('\n').unwrap_or((&words, ""));
        (NSString::from_str(first), NSString::from_str(rest.trim()))
    }

    #[cfg(target_os = "macos")]
    fn ask(_: &AnyObject, words: &NSString, may_refuse: bool, answer: impl Fn(bool) + 'static) {
        use objc2_app_kit::{NSAlert, NSAlertFirstButtonReturn};
        let main = MainThreadMarker::new().expect("WebKit asks on the main thread");
        let (first, rest) = parts(words);
        let alert = NSAlert::new(main);
        alert.setMessageText(&first);
        alert.setInformativeText(&rest);
        alert.addButtonWithTitle(&NSString::from_str("OK"));
        if may_refuse {
            alert.addButtonWithTitle(&NSString::from_str("Cancel"));
        }
        answer(alert.runModal() == NSAlertFirstButtonReturn);
    }

    #[cfg(target_os = "ios")]
    fn ask(view: &AnyObject, words: &NSString, may_refuse: bool, answer: impl Fn(bool) + 'static) {
        use block2::RcBlock;
        use objc2_ui_kit::{UIAlertAction, UIAlertActionStyle, UIAlertController, UIAlertControllerStyle};
        use std::{ptr::NonNull, rc::Rc};
        let main = MainThreadMarker::new().expect("WebKit asks on the main thread");
        // WebKit has to be answered, or it ends the app.
        let Some(top) = top_of(view) else { return answer(false) };
        let (first, rest) = parts(words);
        let alert = UIAlertController::alertControllerWithTitle_message_preferredStyle(Some(&first), Some(&rest), UIAlertControllerStyle::Alert, main);
        let answer = Rc::new(answer);
        let button = |title: &str, style, yes: bool| {
            let answer = answer.clone();
            let pressed = RcBlock::new(move |_: NonNull<UIAlertAction>| answer(yes));
            alert.addAction(&UIAlertAction::actionWithTitle_style_handler(Some(&NSString::from_str(title)), style, Some(&pressed), main));
        };
        if may_refuse {
            button("Cancel", UIAlertActionStyle::Cancel, false);
        }
        button("OK", UIAlertActionStyle::Default, true);
        top.presentViewController_animated_completion(&alert, true, None);
    }

    /// What is on the screen over everything else in the window that `view`, a webview, is in.
    #[cfg(target_os = "ios")]
    fn top_of(view: &AnyObject) -> Option<objc2::rc::Retained<objc2_ui_kit::UIViewController>> {
        // SAFETY: a WKWebView is a UIView.
        let view = unsafe { &*std::ptr::from_ref(view).cast::<objc2_ui_kit::UIView>() };
        let mut top = view.window()?.rootViewController()?;
        while let Some(over) = top.presentedViewController() {
            top = over;
        }
        Some(top)
    }

    /// Ask what is to be done with a file that was saved: the system's own sheet, with every app that takes such a file.
    #[cfg(target_os = "ios")]
    pub fn share(webview: &tauri::Webview, path: &std::path::Path) {
        use objc2::MainThreadOnly;
        use objc2_foundation::{NSArray, NSURL};
        use objc2_ui_kit::{UIActivityViewController, UIView};
        let path = path.to_string_lossy().into_owned();
        let done = webview.with_webview(move |webview| {
            let main = MainThreadMarker::new().expect("a webview is on the main thread");
            // SAFETY: this is the live WKWebView, which is a UIView.
            let (view, object) = unsafe { (&*webview.inner().cast::<UIView>(), &*webview.inner().cast::<AnyObject>()) };
            let Some(top) = top_of(object) else { return };
            let file = NSURL::fileURLWithPath(&NSString::from_str(&path));
            let items = NSArray::from_retained_slice(&[objc2::rc::Retained::<AnyObject>::from(file)]);
            // SAFETY: a file's address is something that the sheet takes.
            let sheet = unsafe { UIActivityViewController::initWithActivityItems_applicationActivities(UIActivityViewController::alloc(main), &items, None) };
            // An iPad shows it beside something, and ends the app if nobody says what.
            if let Some(popover) = sheet.popoverPresentationController() {
                popover.setSourceView(Some(view));
                let whole = view.bounds();
                popover.setSourceRect(objc2_foundation::NSRect::new(
                    objc2_foundation::NSPoint::new(whole.size.width / 2.0, whole.size.height / 2.0),
                    objc2_foundation::NSSize::new(1.0, 1.0),
                ));
            }
            top.presentViewController_animated_completion(&sheet, true, None);
        });
        if let Err(error) = done {
            eprintln!("cannot ask where the file is to go: {error}");
        }
    }

    /// Links that want a window of their own. wry hands them on everywhere but on iOS, where they did nothing.
    #[cfg(target_os = "ios")]
    mod links {
        use super::*;
        use std::{collections::HashMap, sync::Mutex};
        use tauri::{AppHandle, Url};

        /// The window that each webview is in. A webview that is gone may have its address taken by the next, which is
        /// then learnt in its place.
        static WINDOWS: Mutex<Option<HashMap<usize, (AppHandle, String)>>> = Mutex::new(None);

        pub fn learn(view: *mut AnyObject, app: AppHandle, label: String) {
            WINDOWS.lock().unwrap().get_or_insert_default().insert(view.addr(), (app, label));
        }

        type OpenFn = unsafe extern "C-unwind" fn(&AnyObject, Sel, &AnyObject, &AnyObject, &AnyObject, &AnyObject) -> *mut AnyObject;

        /// # Safety
        /// `class` is the class of a WKUIDelegate.
        pub unsafe fn add(class: *mut AnyClass) {
            unsafe {
                class_addMethod(class, sel!(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:), transmute::<OpenFn, Imp>(open), c"@@:@@@@".as_ptr());
            }
        }

        unsafe extern "C-unwind" fn open(_: &AnyObject, _: Sel, view: &AnyObject, _: &AnyObject, action: &AnyObject, _: &AnyObject) -> *mut AnyObject {
            use objc2::rc::Retained;
            use objc2_foundation::{NSURL, NSURLRequest};
            // SAFETY: a WKNavigationAction has a request.
            let request: Retained<NSURLRequest> = unsafe { msg_send![action, request] };
            let url = request.URL().and_then(|url: Retained<NSURL>| url.absoluteString()).and_then(|s| Url::parse(&s.to_string()).ok());
            let window = WINDOWS.lock().unwrap().as_ref().and_then(|all| all.get(&std::ptr::from_ref(view).addr()).cloned());
            if let (Some((app, label)), Some(url)) = (window, url) {
                crate::frame::new_window(&app, &label, &url);
            }
            std::ptr::null_mut()
        }
    }
}
