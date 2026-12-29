//! Signing the app in with this device's own browser, where the person is signed in already.
//!
//! The app opens the browser at the server with a key that it made for this alone. The shell there asks the person,
//! makes a sign-in link as for any other device, seals it to that key, and goes to `molten://in?k=…&s=…`. Any app may
//! say that it opens `molten://`, so an address that came so is worth nothing by itself: one that this key does not
//! open is nobody's, and each key opens one. `sealTo` in `shell/js/sealing.js` is the other side.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as BASE64};
use ring::{
    aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey},
    agreement::{ECDH_P256, EphemeralPrivateKey, UnparsedPublicKey, agree_ephemeral},
    hkdf::{HKDF_SHA256, Salt},
    rand::SystemRandom,
};
use std::time::{Duration, Instant};
use tauri::Url;

/// How long somebody has to say yes in the browser.
const LONG: Duration = Duration::from_secs(10 * 60);
const INFO: &[u8] = b"molten app sign-in";
/// A point of P-256, whole.
const POINT: usize = 65;

pub struct Handover {
    key: EphemeralPrivateKey,
    /// The key's public half, as the browser is given it.
    pub said: String,
    /// The server that this is for, by our id of it.
    pub server: String,
    since: Instant,
}

impl Handover {
    pub fn new(server: String) -> Handover {
        let key = EphemeralPrivateKey::generate(&ECDH_P256, &SystemRandom::new()).expect("the system has random bytes");
        let said = BASE64.encode(key.compute_public_key().expect("a key has a public half"));
        Handover { key, said, server, since: Instant::now() }
    }

    /// Whether `back` is an answer to this one, which may still be told from one that is made up.
    pub fn is_for(&self, back: &Url) -> bool {
        self.since.elapsed() < LONG && part(back, "k").is_some_and(|k| k.len() >= 16 && self.said.starts_with(&k))
    }

    /// What the shell is to be opened with, from the address that the browser went to.
    pub fn open(self, back: &Url) -> Option<String> {
        let sealed = BASE64.decode(part(back, "s")?).ok()?;
        let (theirs, text) = sealed.split_at_checked(POINT)?;
        let key = agree_ephemeral(self.key, &UnparsedPublicKey::new(&ECDH_P256, theirs), |shared| {
            let made = Salt::new(HKDF_SHA256, &[]).extract(shared);
            made.expand(&[INFO], &AES_256_GCM).map(UnboundKey::from)
        });
        let mut text = text.to_vec();
        let opened = LessSafeKey::new(key.ok()?.ok()?).open_in_place(Nonce::assume_unique_for_key([0; 12]), Aad::empty(), &mut text).ok()?;
        let link = String::from_utf8(opened.to_vec()).ok()?;
        link.bytes().all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b)).then(|| format!("device={link}"))
    }
}

/// One of the things that an address says after its `?`.
pub fn part(url: &Url, name: &str) -> Option<String> {
    url.query_pairs().find(|(is, _)| is == name).map(|(_, value)| value.into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What the shell does.
    fn sealed(said: &str, text: &str) -> String {
        let ours = EphemeralPrivateKey::generate(&ECDH_P256, &SystemRandom::new()).unwrap();
        let point = ours.compute_public_key().unwrap();
        let theirs = BASE64.decode(said).unwrap();
        let key = agree_ephemeral(ours, &UnparsedPublicKey::new(&ECDH_P256, theirs), |shared| {
            LessSafeKey::new(UnboundKey::from(Salt::new(HKDF_SHA256, &[]).extract(shared).expand(&[INFO], &AES_256_GCM).unwrap()))
        })
        .unwrap();
        let mut text = text.as_bytes().to_vec();
        key.seal_in_place_append_tag(Nonce::assume_unique_for_key([0; 12]), Aad::empty(), &mut text).unwrap();
        BASE64.encode([point.as_ref(), &text].concat())
    }

    fn back(said: &str, sealed: &str) -> Url {
        format!("molten://in?k={}&s={sealed}", &said[..16]).parse().unwrap()
    }

    #[test]
    fn only_what_is_sealed_to_the_key_signs_the_app_in() {
        let asked = Handover::new("m".into());
        let url = back(&asked.said, &sealed(&asked.said, "id.code"));
        assert!(asked.is_for(&url));
        assert_eq!(asked.open(&url).as_deref(), Some("device=id.code"));

        let other = Handover::new("m".into());
        assert!(!other.is_for(&url), "it was for another key");
        assert_eq!(other.open(&url), None);
        for made_up in ["", "AAAA", &BASE64.encode([4; 100])] {
            let asked = Handover::new("m".into());
            let url = back(&asked.said, made_up);
            assert_eq!(asked.open(&url), None, "{made_up}");
        }
        let asked = Handover::new("m".into());
        let url = back(&asked.said, &sealed(&asked.said, "x&join=f.c"));
        assert_eq!(asked.open(&url), None, "it says a sign-in link and nothing else");
    }
}
