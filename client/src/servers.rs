//! Which servers this person uses and the forges they have there, kept in one file, and how what they type becomes one
//! of them.
use crate::proof;
use serde::{Deserialize, Serialize};
use std::{fs, io, net::IpAddr, path::Path, time::Duration};
use tauri::Url;

/// Where a server has its shell, unless its descriptor says another place.
const SHELL: &str = "/apps/quicksilver/ui/";
const DESCRIPTOR: &str = "/.well-known/quicksilver";

/// A forge, as the server's shell last said it. What it is called is its members' to say, so it is text and no more.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Forge {
    pub id: String,
    pub title: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Server {
    /// Ours, and good on this device alone. What the server keeps here is kept under it: `store`.
    pub id: String,
    /// `https://host[:port]`, with nothing after it.
    pub origin: String,
    pub shell: String,
    pub title: String,
    /// The key that this server proved to hold the first time it was opened, by its thumbprint. Whoever answers at its
    /// address has to hold the same one from then on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    /// The forges this person is in there.
    #[serde(default)]
    pub forges: Vec<Forge>,
    /// The one of them that was open last.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<String>,
    /// Where people sign in before this server lets them near, if something in front of it asks that: the addresses it
    /// led to. They are shown where the server is, and not in the system's browser.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub doors: Vec<String>,
    /// Whether its shell asks nobody anything until it hears that the server is still who it was (`sure` in `page.js`),
    /// so that it may be shown from what is kept here before that is known.
    #[serde(default)]
    pub waits: bool,
}

impl Server {
    pub fn new(found: Found) -> Server {
        Server {
            id: format!("{:032x}", u128::from_be_bytes(proof::random())),
            origin: found.origin,
            shell: found.shell,
            title: found.title,
            key: found.key,
            forges: Vec::new(),
            at: None,
            doors: Vec::new(),
            waits: false,
        }
    }

    pub fn url(&self, hash: Option<&str>) -> Option<Url> {
        let mut url = Url::parse(&self.origin).ok()?.join(&self.shell).ok()?;
        url.set_fragment(hash);
        Some(url)
    }

    /// The name of the place where a webview keeps what this server gives it, which no other server has.
    pub fn store(&self) -> [u8; 16] {
        u128::from_str_radix(&self.id, 16).unwrap_or_default().to_be_bytes()
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Book {
    #[serde(default)]
    pub servers: Vec<Server>,
    /// The one that was open last.
    #[serde(default)]
    pub last: Option<String>,
}

/// What finding a server means to somebody who has a book of them.
#[derive(Debug, PartialEq)]
pub enum Known {
    /// It is not in the book, or it is there and is who it was.
    Fine(Option<Server>),
    /// Somebody else than before answers at the address of this one.
    Changed(Server),
    /// This one, which is in the book at another address.
    Moved(Server),
}

impl Book {
    /// What is kept, or an empty book if nothing is yet. A file that cannot be read is an error, so that it is not
    /// written over.
    pub fn read(path: &Path) -> io::Result<Book> {
        match fs::read(path) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Book::default()),
            Err(error) => Err(error),
        }
    }

    pub fn write(&self, path: &Path) -> io::Result<()> {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let new = path.with_extension("new");
        fs::write(&new, serde_json::to_vec_pretty(self)?)?;
        fs::rename(new, path)
    }

    pub fn get(&self, id: &str) -> Option<&Server> {
        self.servers.iter().find(|s| s.id == id)
    }

    /// Whether what was found is one of these. A server from before there were keys that has one now is who it was.
    pub fn knows(&self, found: &Found) -> Known {
        if let Some(known) = self.servers.iter().find(|s| s.origin == found.origin) {
            return if known.key.is_none() || known.key == found.key { Known::Fine(Some(known.clone())) } else { Known::Changed(known.clone()) };
        }
        match self.servers.iter().find(|s| s.key.is_some() && s.key == found.key) {
            Some(known) => Known::Moved(known.clone()),
            None => Known::Fine(None),
        }
    }

    /// Keep what was found of a server that is here, and what its window has `seen` of it, and answer with it.
    pub fn renew(&mut self, id: &str, found: Found, seen: Option<Server>) -> Option<Server> {
        let known = self.servers.iter_mut().find(|s| s.id == id)?;
        (known.shell, known.title, known.key) = (found.shell, found.title, found.key);
        if let Some(seen) = seen {
            known.doors = seen.doors;
        }
        Some(known.clone())
    }

    /// Put a server at the end, or where another one was, whose forges it then has.
    pub fn put(&mut self, mut server: Server, instead: Option<&str>) {
        match self.servers.iter_mut().find(|s| Some(s.id.as_str()) == instead) {
            Some(was) => {
                if server.forges.is_empty() && server.key == was.key {
                    server.forges = std::mem::take(&mut was.forges);
                }
                *was = server;
            }
            None => self.servers.push(server),
        }
    }

    pub fn remove(&mut self, id: &str) -> Option<Server> {
        let at = self.servers.iter().position(|s| s.id == id)?;
        if self.last.as_deref() == Some(id) {
            self.last = None;
        }
        Some(self.servers.remove(at))
    }

    /// Every forge there is to go to, server by server: the server's id, the forge's, and what to call it.
    #[cfg(desktop)]
    pub fn places(&self) -> Vec<(String, Option<String>, String)> {
        self.servers
            .iter()
            .flat_map(|server| {
                let forges = server.forges.iter().map(|f| (server.id.clone(), Some(f.id.clone()), f.title.clone()));
                let itself = server.forges.is_empty().then(|| (server.id.clone(), None, server.title.clone()));
                forges.chain(itself).collect::<Vec<_>>()
            })
            .collect()
    }
}

/// What a shell says of the forges its person is in, and which of them is open.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
pub struct Said {
    #[serde(default)]
    pub forges: Vec<Forge>,
    pub at: Option<String>,
    #[serde(default)]
    pub waits: bool,
}

impl Said {
    /// Read it from the text it came as, of which the page may have made anything.
    pub fn read(text: &str) -> Option<Said> {
        let mut said: Said = serde_json::from_str(text).ok()?;
        let is_id = |id: &str| (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
        said.forges.retain(|f| is_id(&f.id));
        said.forges.truncate(200);
        for forge in &mut said.forges {
            forge.title = in_a_line(&forge.title).unwrap_or_else(|| forge.id.clone());
        }
        said.at = said.at.filter(|at| said.forges.iter().any(|f| f.id == *at));
        Some(said)
    }
}

/// Somebody else's text as one line of ours, if anything is left of it.
fn in_a_line(text: &str) -> Option<String> {
    let line = text.chars().filter(|c| !c.is_control()).take(60).collect::<String>().trim().to_string();
    (!line.is_empty()).then_some(line)
}

/// What somebody typed or pasted: a server, and what its shell is to be opened with.
#[derive(Clone, Debug, PartialEq)]
pub struct Address {
    pub origin: Url,
    /// What an invite, a device link or an owner link has after the `#`. The shell does what it says.
    pub hash: Option<String>,
}

/// Read a host, an address, or a link into a server.
pub fn address(typed: &str) -> Result<Address, String> {
    let typed = typed.trim();
    let not_one = || "That is not the address of a server. It looks like quicksilver.example.com.".to_string();
    if typed.is_empty() {
        return Err("Type the address of a server, or paste a link you were given.".into());
    }
    let url = if typed.contains("://") {
        Url::parse(typed)
    } else {
        // Whoever leaves the scheme out gets https, except where nobody has a certificate.
        Url::parse(&format!("https://{typed}")).and_then(|url| if is_private(&url) { Url::parse(&format!("http://{typed}")) } else { Ok(url) })
    }
    .map_err(|_| not_one())?;
    match url.scheme() {
        "https" => {}
        "http" if is_private(&url) => {}
        "http" => return Err("A server that is not on your own network has to be opened with https.".into()),
        _ => return Err(not_one()),
    }
    if url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
        return Err(not_one());
    }
    let hash = url.fragment().filter(|h| !h.is_empty()).map(str::to_string);
    let mut origin = url;
    origin.set_path("/");
    origin.set_query(None);
    origin.set_fragment(None);
    Ok(Address { origin, hash })
}

/// This computer, or an address that is only good on a private network.
pub fn is_private(url: &Url) -> bool {
    let Some(host) = url.host_str() else { return false };
    match host.trim_matches(['[', ']']).parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => {
            let [a, b, ..] = ip.octets();
            // The last is what carriers and Tailscale hand out.
            ip.is_loopback() || ip.is_private() || ip.is_link_local() || (a == 100 && (64..128).contains(&b))
        }
        Ok(IpAddr::V6(ip)) => ip.is_loopback() || ip.is_unique_local() || ip.is_unicast_link_local(),
        Err(_) => host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local"),
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Found {
    pub origin: String,
    pub shell: String,
    pub title: String,
    /// The key it proved to hold, by its thumbprint. A server from before there were keys has none.
    pub key: Option<String>,
}

/// What answers at an address.
#[derive(Debug, PartialEq)]
pub enum Look {
    Quicksilver(Found),
    /// Something that wants to know who asks before it lets anybody near what is behind it.
    Door,
}

#[derive(Default, Deserialize)]
struct Descriptor {
    product: String,
    shell: Option<String>,
    title: Option<String>,
    key: Option<proof::Key>,
    proof: Option<String>,
}

/// Ask who is at `origin`, as somebody with these cookies if there are any. What goes wrong is said of `called`, which
/// is what the person knows the server as, or of its host.
pub fn look(origin: &Url, cookies: Option<&str>, called: Option<&str>) -> Result<Look, String> {
    let host = called.map_or_else(|| host_of(origin), str::to_string);
    let not_quicksilver = || format!("There is something at {host}, but it is not a Quicksilver server.");
    // A phone's own list of who to trust is out of this library's reach on Android without a Java part.
    let roots = if cfg!(target_os = "android") { ureq::tls::RootCerts::WebPki } else { ureq::tls::RootCerts::PlatformVerifier };
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(10)))
        .timeout_connect(Some(Duration::from_secs(5)))
        .http_status_as_error(false)
        // Wherever it leads would be another server than the one that was typed.
        .max_redirects(0)
        .max_redirects_will_error(false)
        .tls_config(ureq::tls::TlsConfig::builder().root_certs(roots).build())
        .build()
        .into();
    let get = |path: &str| {
        let url = origin.join(path).map_err(|error| error.to_string())?;
        let asking = agent.get(url.as_str());
        let asking = if let Some(cookies) = cookies { asking.header("Cookie", cookies) } else { asking };
        asking.call().map_err(|error| cannot_reach(&host, &error))
    };

    let nonce = proof::nonce();
    let mut answer = get(&format!("{DESCRIPTOR}?nonce={nonce}"))?;
    if answer.status() == 200
        && let Ok(said) = answer.body_mut().with_config().limit(64 * 1024).read_json::<Descriptor>()
    {
        if said.product != "quicksilver" {
            return Err(not_quicksilver());
        }
        let key = match (&said.key, &said.proof) {
            (None, _) => None,
            (Some(key), proof) => Some(
                proof
                    .as_ref()
                    .and_then(|proof| proof::holder(key, &nonce, proof))
                    .ok_or_else(|| format!("{host} shows a key and does not prove that it is its own, so this may be somebody else."))?,
            ),
        };
        return Ok(Look::Quicksilver(found(origin, said, key)));
    }
    if answer.status().is_server_error() {
        return Err(format!("Can't reach {host}: it has a problem of its own ({}). Try again in a moment.", answer.status().as_u16()));
    }
    // Everybody may read what a Quicksilver says of itself, so whoever asks for more than that stands in front of it.
    if answer.status().is_redirection() || matches!(answer.status().as_u16(), 401 | 403) {
        return Ok(Look::Door);
    }
    // A server from before there were descriptors is known by its shell.
    let mut answer = get(SHELL)?;
    let page = if answer.status() == 200 { answer.body_mut().with_config().limit(1024 * 1024).read_to_string().unwrap_or_default() } else { String::new() };
    if !page.contains("<title>Quicksilver</title>") {
        return Err(not_quicksilver());
    }
    Ok(Look::Quicksilver(found(origin, Descriptor::default(), None)))
}

fn found(origin: &Url, said: Descriptor, key: Option<String>) -> Found {
    // The shell is a place on that server, whatever the server says.
    let shell = said.shell.filter(|path| origin.join(path).is_ok_and(|url| path.starts_with('/') && url.origin() == origin.origin()));
    Found {
        origin: origin.origin().ascii_serialization(),
        shell: shell.unwrap_or_else(|| SHELL.into()),
        title: said.title.and_then(|t| in_a_line(&t)).unwrap_or_else(|| host_of(origin)),
        key,
    }
}

/// A server that something stands in front of, which says who it is only once that lets somebody in.
pub fn unseen(origin: &Url) -> Server {
    Server::new(found(origin, Descriptor::default(), None))
}

pub fn host_of(url: &Url) -> String {
    let host = url.host_str().unwrap_or_default();
    url.port().map_or(host.into(), |port| format!("{host}:{port}"))
}

fn cannot_reach(host: &str, error: &ureq::Error) -> String {
    match error {
        ureq::Error::Rustls(_) | ureq::Error::Tls(_) => format!("{host} does not prove that it is {host}: its certificate was refused."),
        ureq::Error::HostNotFound => {
            format!("Can't reach {host}: its address is not to be found from here. If you are online and it is on a private network, connect to that first.")
        }
        _ => format!("Can't reach {host}: it does not answer. If it is on a private network, connect to that first."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proof::held::Held;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };

    fn read(typed: &str) -> Option<(String, Option<String>)> {
        address(typed).ok().map(|a| (a.origin.origin().ascii_serialization(), a.hash))
    }

    #[test]
    fn an_address_is_read_as_it_is_typed_or_pasted() {
        let at = |origin: &str, hash: Option<&str>| Some((origin.to_string(), hash.map(str::to_string)));
        assert_eq!(read(" quicksilver.example.com "), at("https://quicksilver.example.com", None));
        assert_eq!(read("quicksilver.example.com:8443/apps/quicksilver/ui/"), at("https://quicksilver.example.com:8443", None));
        assert_eq!(read("https://m.example/apps/quicksilver/ui/#join=f.c"), at("https://m.example", Some("join=f.c")));
        assert_eq!(read("127.0.0.1:18030"), at("http://127.0.0.1:18030", None));
        assert_eq!(read("localhost:18030"), at("http://localhost:18030", None));
        assert_eq!(read("http://100.101.2.3:80"), at("http://100.101.2.3", None));
        assert_eq!(read("http://[fd00::1]:18030"), at("http://[fd00::1]:18030", None));
    }

    #[test]
    fn plain_http_is_for_private_networks_and_other_schemes_are_nobodys() {
        for typed in [
            "",
            "http://quicksilver.example.com",
            "http://8.8.8.8",
            "http://100.128.0.1",
            "ftp://m.example",
            "file:///etc/passwd",
            "javascript://x",
            "https://a:b@m.example",
            "http://127.0.0.1.example.com",
        ] {
            assert_eq!(read(typed), None, "{typed}");
        }
    }

    /// Something that answers each path with what is made of the request, and 404 to the rest.
    fn standing_in(answer: impl Fn(&str, &str) -> Option<(u16, String)> + Send + 'static) -> Url {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut asked = [0; 4096];
                let n = stream.read(&mut asked).unwrap();
                let asked = String::from_utf8_lossy(&asked[..n]).into_owned();
                let path = asked.split(' ').nth(1).unwrap_or_default();
                let (status, body) = answer(path, &asked).unwrap_or((404, String::new()));
                write!(stream, "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        url
    }

    /// One that says `descriptor`, and has a shell if that is not empty.
    fn saying(descriptor: &'static str, shell: &'static str) -> Url {
        standing_in(move |path, _| {
            let body = if path.starts_with(DESCRIPTOR) {
                descriptor
            } else if path == SHELL {
                shell
            } else {
                ""
            };
            (!body.is_empty()).then(|| (200, body.to_string()))
        })
    }

    /// One that shows `key` and proves that it holds another, unless `held` is the one it shows.
    fn holding(key: String, held: Held) -> Url {
        standing_in(move |path, _| {
            let nonce = path.strip_prefix(DESCRIPTOR)?.strip_prefix("?nonce=")?;
            Some((200, format!(r#"{{"product":"quicksilver","key":{key},"proof":"{}"}}"#, held.prove(nonce))))
        })
    }

    fn seen(url: &Url) -> Found {
        match look(url, None, None).unwrap() {
            Look::Quicksilver(found) => found,
            Look::Door => panic!("a door"),
        }
    }

    #[test]
    fn a_server_is_known_by_its_descriptor() {
        let found = seen(&saying(r#"{"product":"quicksilver","shell":"/ui/","title":"Home","more":1}"#, ""));
        assert_eq!((found.shell.as_str(), found.title.as_str(), found.key), ("/ui/", "Home", None));
    }

    #[test]
    fn a_descriptor_cannot_lead_to_another_server() {
        for descriptor in [r#"{"product":"quicksilver","shell":"//evil.example/"}"#, r#"{"product":"quicksilver","shell":"https://evil.example/"}"#] {
            assert_eq!(seen(&saying(descriptor, "")).shell, SHELL);
        }
    }

    #[test]
    fn a_server_without_a_descriptor_is_known_by_its_shell_and_anything_else_is_refused() {
        assert_eq!(seen(&saying("", "<title>Quicksilver</title>")).shell, SHELL);
        assert!(look(&saying("", "<title>Other</title>"), None, None).is_err());
        assert!(look(&saying(r#"{"product":"other"}"#, "<title>Quicksilver</title>"), None, None).is_err());
        assert!(look(&saying("", ""), None, None).is_err());
    }

    #[test]
    fn a_key_counts_only_with_its_proof() {
        let held = Held::new();
        assert!(seen(&holding(held.key(), held)).key.is_some());
        assert!(look(&holding(Held::new().key(), Held::new()), None, None).is_err());
    }

    #[test]
    fn what_stands_in_front_is_a_door_until_it_lets_somebody_through() {
        for refusal in [302, 303, 401, 403] {
            let url = standing_in(move |path, asked| {
                let is_in = asked.lines().any(|line| line.eq_ignore_ascii_case("cookie: pass=yes"));
                Some(if !is_in {
                    (refusal, "Who are you?".into())
                } else if path.starts_with(DESCRIPTOR) {
                    (200, r#"{"product":"quicksilver"}"#.into())
                } else {
                    return None;
                })
            });
            assert_eq!(look(&url, None, None), Ok(Look::Door), "{refusal}");
            assert!(matches!(look(&url, Some("pass=yes"), None), Ok(Look::Quicksilver(_))), "{refusal}");
        }
    }

    fn at(origin: &str, key: Option<&str>) -> Found {
        Found { origin: origin.into(), shell: SHELL.into(), title: origin.into(), key: key.map(str::to_string) }
    }

    #[test]
    fn a_server_is_who_it_was_by_its_key() {
        let mut book = Book::default();
        assert_eq!(book.knows(&at("https://m.example", Some("k"))), Known::Fine(None));
        let first = Server::new(at("https://m.example", Some("k")));
        book.put(first.clone(), None);
        let old = Server::new(at("https://old.example", None));
        book.put(old.clone(), None);
        assert_eq!(book.knows(&at("https://m.example", Some("k"))), Known::Fine(Some(first.clone())));
        assert_eq!(book.knows(&at("https://new.example", Some("k"))), Known::Moved(first.clone()));
        for key in [Some("other"), None] {
            assert_eq!(book.knows(&at("https://m.example", key)), Known::Changed(first.clone()));
        }
        assert_eq!(book.knows(&at("https://old.example", Some("first"))), Known::Fine(Some(old.clone())));
        assert_eq!(book.renew(&old.id, at("https://old.example", Some("first")), None).unwrap().key.as_deref(), Some("first"));
        assert_eq!(book.knows(&at("https://none.example", None)), Known::Fine(None), "servers without a key are not one another");
    }

    #[test]
    fn a_server_that_moved_keeps_its_place_and_its_forges_and_one_that_changed_does_not() {
        let mut book = Book::default();
        let forges = vec![Forge { id: "f".into(), title: "Home".into() }];
        let first = Server { forges: forges.clone(), ..Server::new(at("https://m.example", Some("k"))) };
        book.put(first.clone(), None);
        book.put(Server::new(at("https://n.example", Some("n"))), None);
        let moved = Server::new(at("https://new.example", Some("k")));
        book.put(moved.clone(), Some(&first.id));
        assert_eq!((book.servers.len(), &book.servers[0].id, &book.servers[0].forges), (2, &moved.id, &forges));
        assert_ne!(moved.store(), first.store());
        book.put(Server::new(at("https://new.example", Some("else"))), Some(&moved.id));
        assert_eq!((book.servers.len(), book.servers[0].forges.len()), (2, 0));
    }

    #[test]
    fn what_a_page_says_of_its_forges_is_text_and_no_more() {
        let said = Said::read(r#"{"forges":[{"id":"home","title":" Home\n"},{"id":"../x","title":"No"},{"id":"b","title":""}],"at":"../x"}"#).unwrap();
        assert_eq!(said.forges, [Forge { id: "home".into(), title: "Home".into() }, Forge { id: "b".into(), title: "b".into() }]);
        assert_eq!(said.at, None);
        assert_eq!(Said::read("[1]"), None);
    }
}
