//! What a webview holds of a server's cookies, those that no page may read among them.

/// The cookies that go to `url`, as a request says them.
#[cfg(target_os = "android")]
pub async fn sent_to(window: &tauri::WebviewWindow, url: &tauri::Url) -> String {
    crate::android::cookies(window, url.as_str())
}

/// The cookies that go to `url`, as a request says them.
#[cfg(not(any(target_vendor = "apple", target_os = "android")))]
pub async fn sent_to(window: &tauri::WebviewWindow, url: &tauri::Url) -> String {
    let cookies = window.cookies_for_url(url.clone()).unwrap_or_default();
    cookies.iter().map(|c| format!("{}={}", c.name(), c.value())).collect::<Vec<_>>().join("; ")
}

#[cfg(target_vendor = "apple")]
pub use apple::sent_to;

/// WebKit answers later, on the main thread. Tauri's own `cookies_for_url` waits for that inside its event loop by
/// running the main loop there once more, which on iOS ends the app: its event loop is not to be entered twice, and says
/// so with a panic whenever the answer takes longer than a moment. So WebKit is asked here, and nothing on the main
/// thread waits.
#[cfg(target_vendor = "apple")]
mod apple {
    use block2::RcBlock;
    use objc2::{msg_send, rc::Retained, runtime::AnyObject};
    use objc2_foundation::{NSArray, NSString};
    use tauri::{Url, WebviewWindow, async_runtime::channel};

    pub async fn sent_to(window: &WebviewWindow, url: &Url) -> String {
        // Whatever becomes of the webview, the sender goes with it, so this does not wait for ever.
        let (say, mut said) = channel(1);
        let url = url.clone();
        let asked = window.with_webview(move |webview| {
            let answer = RcBlock::new(move |cookies: *mut NSArray<AnyObject>| {
                // SAFETY: WebKit hands over an array of NSHTTPCookie, which have these.
                let cookies = unsafe { cookies.as_ref() }.map(NSArray::to_vec).unwrap_or_default();
                let sent = cookies.iter().filter_map(|cookie| unsafe {
                    let text = |text: Retained<NSString>| text.to_string();
                    let (domain, is_secure): (String, bool) = (text(msg_send![cookie, domain]), msg_send![cookie, isSecure]);
                    goes_to(&domain, is_secure, &url).then(|| format!("{}={}", text(msg_send![cookie, name]), text(msg_send![cookie, value])))
                });
                let _ = say.try_send(sent.collect::<Vec<_>>().join("; "));
            });
            // SAFETY: this is the live WKWebView of the window, on the main thread.
            unsafe {
                let view = &*webview.inner().cast::<AnyObject>();
                let configuration: Retained<AnyObject> = msg_send![view, configuration];
                let store: Retained<AnyObject> = msg_send![&configuration, websiteDataStore];
                let cookies: Retained<AnyObject> = msg_send![&store, httpCookieStore];
                let () = msg_send![&cookies, getAllCookies: &*answer];
            }
        });
        if asked.is_err() {
            return String::new();
        }
        said.recv().await.unwrap_or_default()
    }

    /// Whether a cookie of `domain` goes to `url`. One that is for the hosts below its own as well begins with a dot.
    fn goes_to(domain: &str, is_secure: bool, url: &Url) -> bool {
        let host = url.host_str().unwrap_or_default();
        let is_its = host == domain.trim_start_matches('.') || (domain.starts_with('.') && host.ends_with(domain));
        is_its && (!is_secure || url.scheme() == "https" || matches!(host, "localhost" | "127.0.0.1"))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn a_cookie_goes_to_its_own_host_and_to_those_below_only_if_it_says_so() {
            let goes = |domain, is_secure, url: &str| goes_to(domain, is_secure, &url.parse().unwrap());
            assert!(goes("m.example", true, "https://m.example"));
            assert!(goes(".example", true, "https://m.example"));
            assert!(goes("127.0.0.1", false, "http://127.0.0.1:1"));
            assert!(!goes("example", false, "https://m.example"));
            assert!(!goes(".example", false, "https://notexample"));
            assert!(!goes("m.example", true, "http://m.example"));
        }
    }
}
