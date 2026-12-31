//! Signing the app in with this device's own browser, where the person is signed in already.
//!
//! The app opens the browser at the server with a key that it made for this alone. The shell there asks the person,
//! makes a sign-in link as for any other device, seals it to that key, and goes to `qs://in?k=…&s=…`. Any app may
//! say that it opens `qs://`, so an address that came so is worth nothing by itself: one that this key does not
//! open is nobody's, and each key opens one. How it is sealed is said in `system/sealing.mjs`, which the shell seals with.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as BASE64};
use ring::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
use std::time::{Duration, Instant};
use tauri::Url;
use x_wing::{CIPHERTEXT_SIZE, Ciphertext, Decapsulate, DecapsulationKey, Decapsulator, Generate, KeyExport};

/// How long somebody has to say yes in the browser.
const LONG: Duration = Duration::from_secs(10 * 60);
/// What the shell seals it for.
const ABOUT: &[u8] = b"quicksilver app sign-in";
/// Each text has a key of its own, so the nonce is always this one.
const NONCE: [u8; 12] = [0; 12];

pub struct Handover {
    key: DecapsulationKey,
    /// The key's public half, as the browser is given it.
    pub said: String,
    /// The server that this is for, by our id of it.
    pub server: String,
    since: Instant,
}

impl Handover {
    pub fn new(server: String) -> Handover {
        let key = DecapsulationKey::generate();
        let said = BASE64.encode(key.encapsulation_key().to_bytes());
        Handover { key, said, server, since: Instant::now() }
    }

    /// Whether `back` is an answer to this one, which may still be told from one that is made up.
    pub fn is_for(&self, back: &Url) -> bool {
        self.since.elapsed() < LONG && part(back, "k").is_some_and(|k| k.len() >= 16 && self.said.starts_with(&k))
    }

    /// What the shell is to be opened with, from the address that the browser went to.
    pub fn open(self, back: &Url) -> Option<String> {
        let sealed = BASE64.decode(part(back, "s")?).ok()?;
        let (cipher, text) = sealed.split_at_checked(CIPHERTEXT_SIZE)?;
        let secret = self.key.decapsulate(&Ciphertext::try_from(cipher).ok()?);
        let mut text = text.to_vec();
        let opened = sealer(&secret).open_in_place(Nonce::assume_unique_for_key(NONCE), Aad::from(ABOUT), &mut text).ok()?;
        let link = String::from_utf8(opened.to_vec()).ok()?;
        link.bytes().all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b)).then(|| format!("device={link}"))
    }
}

fn sealer(secret: &[u8]) -> LessSafeKey {
    LessSafeKey::new(UnboundKey::new(&AES_256_GCM, secret).expect("a shared secret is as long as a key"))
}

/// One of the things that an address says after its `?`.
pub fn part(url: &Url, name: &str) -> Option<String> {
    url.query_pairs().find(|(is, _)| is == name).map(|(_, value)| value.into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use x_wing::{Encapsulate, EncapsulationKey};

    /// What `system/sealing.mjs` made of `id.code` for the key of 32 sevens.
    const FROM_THE_SHELL: &str = "EohrckWhe5VXtJfL0Ydm5_O4da0uyLkb81wCVzN3eTX13JHxOmBYvXJ0uFEgsWfNLX4Sv9EDKzlRkvZJr0ljl1JrFmKoVdTz7dOy-wOcrQKTs-mKnedlk09TJT0feEUyPtv5PRwMxfOLfSjjtONjKkfnvOmKcGoKfT7l1WLtVqBjAk9bBbR2Ovtbn_VRhYpUcNiPRIFQJIP-qnHgeqLO-Ub-Zbuygca8buWr_TuOEWBl29M2Alse9aybWCrtS4H1nfEBD3sMWiIJTEQYG2BLZvE5PGQTbGSsIvQfu6hEAzIR_j6l0eR1NQyAwzOJp0MB9RERvw1A4gwoFXPPKQCQxK75dWed5L39bjkLguO2ikOPzpFRDTzpyX2xakME5QBKBSWIIacgRtjKouzpnIZX46b7uVySQ6EEMrEHHrJpP16pYZFMpzDb4RIjTOBjzupTajBHBq-gtrwtL_A-JL3J7K0WVH_PCiiV43osVcAcgefGDDJ0M9aL7IVUL-lgeT6r1vZOJBn6IO6ZjCJ0MwGiXGdguphuAh1Zxxb6FGovM06C4iAmMH7qYhnpFHTyOTbt0IqlgxbP7jeF7v8rWJ4m5EBeAssAm9uBe13V2AM7nt6sNSAEmh_BMHjfT4FM6Rb8EeV7as3O5GIhAM4XqW5MN2JgLE6EXQrwbyGRR-agrYMEdIWtUlRYcOpRYHgiiBcIAWByByeJo5sqx_IIHwQza56QlgHUyJ1SZaelpTEN3o9vMr34IIeAJnrpBNciHBkNhgp2R_cZDkwqfI3JM_qeutV1kxO_APLK1k4ypbifUG7WiwWG1aNtZ1gpWCUk2qCZFfA_o_YJ68yKF9eeysyM4bMh-hZjLu-2c1ayiProzz1yKuzJnCbpT8CewkIpVM7BdlCRTYi7HGuIc92o6PiHsjuYi5lGWUXU_QDPkyqsMxmdhC97mYnSDCOa0OmhMjf3cTsGaNaUClcUS5QbSPgOI872SSgMcpnP6XaVgZTse08alwlyGFrSJcD1Gk5apuq8qb1GduglYb7s-zZyqqWpcbjPpT6gSV0Dd-DCMjP10B5WEK0--qFDeUbPJBy0NtXB1BWyFsedrwGIXKa_lMJArWwU5nLWRRBSJ316BzxdJZszO2mTRBjheXVgrPF6Gm_iw9KJTD1MCcqs20fzxk0BBKsVLLyippSzkHZrx-8VzFfaQKDiAZGZe4vYOf_rB1Kvt8NZlxO4tqGWs3gDmV_9fNNDLO8lBD4W7egZrYwmAimQ-lzlt-Fv0mQ1gagjAb97YbCeyB6DstAURPhjxofDfvnn8vV1rRrNTelOIXxKNh-CLB9RSpglkEFwjmisTYHFAonaF8d7t4Rigknr4puHm6YYTTOp9QUeO8LlbAnbZZsTHSD6qhneLr_0A9hwo3GSd_pzEVE-RLgT2zgglJoRpK2oQxHwPPMkrCPV6NBe4s3IiHDjJtGc1bhF_rfcMfNwqXMdVhJp1KFNBBKsjtL6LHtlsAdOG1Do7H9FdGOXI9lMCokDXshs";

    /// What the shell does.
    fn sealed(said: &str, text: &str) -> String {
        let key = EncapsulationKey::try_from(&BASE64.decode(said).unwrap()[..]).unwrap();
        let (cipher, secret) = key.encapsulate();
        let mut text = text.as_bytes().to_vec();
        sealer(&secret).seal_in_place_append_tag(Nonce::assume_unique_for_key(NONCE), Aad::from(ABOUT), &mut text).unwrap();
        BASE64.encode([&cipher[..], &text].concat())
    }

    fn back(said: &str, sealed: &str) -> Url {
        format!("qs://in?k={}&s={sealed}", &said[..16]).parse().unwrap()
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
        for made_up in ["", "AAAA", &BASE64.encode([4; 1200])] {
            let asked = Handover::new("m".into());
            let url = back(&asked.said, made_up);
            assert_eq!(asked.open(&url), None, "{made_up}");
        }
        let key = DecapsulationKey::from([7; 32]);
        let asked = Handover { said: BASE64.encode(key.encapsulation_key().to_bytes()), key, ..Handover::new("m".into()) };
        let url = back(&asked.said, FROM_THE_SHELL);
        assert_eq!(asked.open(&url).as_deref(), Some("device=id.code"));

        let asked = Handover::new("m".into());
        let url = back(&asked.said, &sealed(&asked.said, "x&join=f.c"));
        assert_eq!(asked.open(&url), None, "it says a sign-in link and nothing else");
    }
}
