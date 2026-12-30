//! Signing the app in with this device's own browser, where the person is signed in already.
//!
//! The app opens the browser at the server with a key that it made for this alone. The shell there asks the person,
//! makes a sign-in link as for any other device, seals it to that key, and goes to `molten://in?k=…&s=…`. Any app may
//! say that it opens `molten://`, so an address that came so is worth nothing by itself: one that this key does not
//! open is nobody's, and each key opens one. How it is sealed is said in `system/sealing.mjs`, which the shell seals with.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as BASE64};
use ring::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
use std::time::{Duration, Instant};
use tauri::Url;
use x_wing::{CIPHERTEXT_SIZE, Ciphertext, Decapsulate, DecapsulationKey, Decapsulator, Generate, KeyExport};

/// How long somebody has to say yes in the browser.
const LONG: Duration = Duration::from_secs(10 * 60);
/// What the shell seals it for.
const ABOUT: &[u8] = b"molten app sign-in";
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
    const FROM_THE_SHELL: &str = "Dwx8Hk5Jd6OJORalqowAkUmZ3DT91e8RwIgT9s3-RMwO095fMDfwid1rdOqwxC8lRJM-VEP25wMrxwNsZosh_O9bsHThxrCFIbrIGwebJAVpI7A4FMdwWuy6lx7itBUT4CA20KJZcYLOmvdWjQP8FsTlKUe8uE2B1Nz3Fo0xCrre1YRhcywrFN4Z-34AdODNDrizuBcctGHfBnTdHjfIwkmVCRBjtOVZQIlX0oikh16dNgq1uWoPVT1FMdsyoy8XrTGA0nCadcFcIpKHQfkk5WiYDffpkCLrr3f54Rc_q_hyuGCLoLvtlNr4fEVyr-bhTn_N4OwC3qX3yE8vDYqfxRCmPMfwsw3plh_nUNVlRVaeuu5UjuhKDTfTXn9RkO3kJ9XyK8HwE-qnbckJTIKbp3PNxrslu2Lc0e421yBPXJfoNXDm4QdztdM_hKHbFVbikLxv1-nPF9dsfOKX9NaJnPFuiRZZapi_rGvlWkAcPteykeIwMeaKqZflfyiGh65vKLmMxjhAzpDoMJRwg3hMHFgMW0zWw4X9S-l5cKTAHREkUQkxCTbmm-uQG6bcwicIdR5TNkv9gE7DR1r1YirQACSaHtxLgl4Urv_6YVU6aEPcRFNyLJGusPPLzsbyJqIXXb-o_85SFr3-zN-gOqodnugkwvrBtzJ6AqdFOBudz1CsjueokoPpo4-iE40V0Et_gZXhu5259-v81JeVjUiOr_nGcIfeyCbXBD7zCA-68DV4wWI8p05Nc3FEH3cInCEf7F1yfuguOb4-EtANG0EN6FpISLztfdLNuByLWoldOI3e0VVuBEqEzfnJs73wQ_jSssD6-IB0V0UpWkfLutp35lNvt9j9ieYDFFW1wIZTjucoJAqYDtlHU8NbZpkZzu_oj3pbFxr8fTZQP_qpy6UYr7GOJX8WhMnu8jggdgL29R6SHsEZ8sNfLr2W5IH541w0phNvtjtRXq1zadofRhThgO9WqoXGZSp71vv5demOSbWOEljytFZ6SsRdh44XmWBQvpgsR3vjeySClmWWHUMKn8QliZrUxnJS5N6eKSHMlkr8WIsnWauTQETRYFEjAc2sZXtQW308se8UIsl3_JLexi1BrkDhpUyE0-m7BtO5K17lmBVc9zABieivniI_2JBR54up_sru0xhcG7DJq9oDzXvf_2Oq7udXVk2X-O1ZyALJJWLwsyipCFVGaFyH54Dq_6h2Q05rpzKE6ffQ3I9fD7I6siSz2YSM6T5xOMy9jmkT_fJd086hxNM6Y-wBl9TvgFI9S09CArzxlvCrZRpPSIcNustVxdWvwQciVIF749CNvwPt-yx7jRGEF3z0siMnEv2YITytLOb604s5M7GgAYVYNSTjIPh9vFvcGlxrRaTYwxCvTzetSMIM2XtaCPzZJytH2YuUawb0Z4h8yKdry4Q1uqgN9ZW73stBA5oHm527pmk1Fm7IH4Z5ZvpM1Pk8DboL7IN78Rkk7TU3JaLhenbIWDssypRPRP5PnRuo56cSeNNytx2Q";

    /// What the shell does.
    fn sealed(said: &str, text: &str) -> String {
        let key = EncapsulationKey::try_from(&BASE64.decode(said).unwrap()[..]).unwrap();
        let (cipher, secret) = key.encapsulate();
        let mut text = text.as_bytes().to_vec();
        sealer(&secret).seal_in_place_append_tag(Nonce::assume_unique_for_key(NONCE), Aad::from(ABOUT), &mut text).unwrap();
        BASE64.encode([&cipher[..], &text].concat())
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
