//! Who a server is, whatever its address: the one that holds a key. It shows its key to whoever asks, and that it holds
//! it by signing something that only this client could have thought of a moment ago.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as BASE64};
use ring::{
    digest::{SHA256, digest},
    rand::{SecureRandom, SystemRandom},
    signature::{ECDSA_P256_SHA256_FIXED, UnparsedPublicKey},
};
use serde::Deserialize;

/// What a server signs before the nonce. The same key signs its sign-ins, and none of those can start so.
const SIGNED: &str = "temper-gateway-proof:";

/// A public key, as a server shows it.
#[derive(Deserialize)]
pub struct Key {
    crv: String,
    kty: String,
    x: String,
    y: String,
}

/// Bytes that nobody can guess.
pub fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    SystemRandom::new().fill(&mut bytes).expect("the system has random bytes");
    bytes
}

/// Something to sign that no server has seen before.
pub fn nonce() -> String {
    BASE64.encode(random::<24>())
}

/// The name of the server that holds `key`, if `proof` shows that whoever answered does. It is the key's thumbprint
/// (RFC 7638), so it cannot be said of another key.
pub fn holder(key: &Key, nonce: &str, proof: &str) -> Option<String> {
    let (x, y) = (BASE64.decode(&key.x).ok()?, BASE64.decode(&key.y).ok()?);
    if key.crv != "P-256" || key.kty != "EC" || x.len() != 32 || y.len() != 32 {
        return None;
    }
    let point = [&[4], x.as_slice(), &y].concat();
    UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, point).verify(format!("{SIGNED}{nonce}").as_bytes(), &BASE64.decode(proof).ok()?).ok()?;
    // Decoded and encoded again, so that there is one way to write a key.
    let named = format!(r#"{{"crv":"P-256","kty":"EC","x":"{}","y":"{}"}}"#, BASE64.encode(x), BASE64.encode(y));
    Some(BASE64.encode(digest(&SHA256, named.as_bytes())))
}

/// A server's side of it, for the tests.
#[cfg(test)]
pub mod held {
    use super::*;
    use ring::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};

    pub struct Held(EcdsaKeyPair);

    impl Held {
        pub fn new() -> Held {
            let random = SystemRandom::new();
            let made = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &random).unwrap();
            Held(EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, made.as_ref(), &random).unwrap())
        }

        pub fn key(&self) -> String {
            let point = self.0.public_key().as_ref();
            format!(r#"{{"crv":"P-256","kty":"EC","x":"{}","y":"{}"}}"#, BASE64.encode(&point[1..33]), BASE64.encode(&point[33..]))
        }

        pub fn sign(&self, words: &str) -> String {
            BASE64.encode(self.0.sign(&SystemRandom::new(), words.as_bytes()).unwrap())
        }

        pub fn prove(&self, nonce: &str) -> String {
            self.sign(&format!("{SIGNED}{nonce}"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{held::Held, *};

    fn key(of: &Held) -> Key {
        serde_json::from_str(&of.key()).unwrap()
    }

    #[test]
    fn who_holds_a_key_is_known_by_it_and_nobody_else_is() {
        let (server, other) = (Held::new(), Held::new());
        let (first, second) = (nonce(), nonce());
        let named = holder(&key(&server), &first, &server.prove(&first)).unwrap();
        assert_eq!(holder(&key(&server), &second, &server.prove(&second)), Some(named.clone()));
        assert_ne!(holder(&key(&other), &first, &other.prove(&first)), Some(named));
        assert_eq!(holder(&key(&server), &first, &other.prove(&first)), None, "signed with another key");
        assert_eq!(holder(&key(&server), &second, &server.prove(&first)), None, "an answer from before");
        assert_eq!(holder(&key(&server), &first, &server.sign(&first)), None, "something else that the key signed");
    }

    /// What a gateway answered to the nonce `abcdefghijklmnopqrstuvwx`.
    #[test]
    fn a_gateways_own_answer_is_read() {
        let said: serde_json::Value = serde_json::from_str(include_str!("proof.sample.json")).unwrap();
        let key = Key::deserialize(&said["key"]).unwrap();
        assert_eq!(holder(&key, "abcdefghijklmnopqrstuvwx", said["proof"].as_str().unwrap()).as_deref(), said["server_id"].as_str());
    }
}
