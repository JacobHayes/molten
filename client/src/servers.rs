//! Which servers this person uses, kept in one file, and how what they type becomes one of them.
use serde::{Deserialize, Serialize};
use std::{fs, io, net::IpAddr, path::Path, time::Duration};
use tauri::{Url, webview::cookie::time::OffsetDateTime};

/// Where a server has its shell, unless its descriptor says another place.
const SHELL: &str = "/apps/molten/ui/";
const DESCRIPTOR: &str = "/.well-known/molten";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Server {
    /// Ours, and good on this device alone.
    pub id: String,
    /// `https://host[:port]`, with nothing after it.
    pub origin: String,
    pub shell: String,
    pub title: String,
    /// What the server calls itself wherever it is, for when a new address of a known server is to be recognised.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_id: Option<String>,
}

impl Server {
    pub fn url(&self, hash: Option<&str>) -> Option<Url> {
        let mut url = Url::parse(&self.origin).ok()?.join(&self.shell).ok()?;
        url.set_fragment(hash);
        Some(url)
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

    /// Keep a server that was found. One that is here already keeps its id.
    pub fn keep(&mut self, found: Found) -> Server {
        if let Some(known) = self.servers.iter_mut().find(|s| s.origin == found.origin) {
            known.shell = found.shell;
            known.title = found.title;
            known.server_id = found.server_id;
            return known.clone();
        }
        let mut n = OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000;
        while self.get(&format!("{n:x}")).is_some() {
            n += 1;
        }
        let server = Server { id: format!("{n:x}"), origin: found.origin, shell: found.shell, title: found.title, server_id: found.server_id };
        self.servers.push(server.clone());
        server
    }

    pub fn remove(&mut self, id: &str) -> Option<Server> {
        let at = self.servers.iter().position(|s| s.id == id)?;
        if self.last.as_deref() == Some(id) {
            self.last = None;
        }
        Some(self.servers.remove(at))
    }
}

/// What somebody typed or pasted: a server, and what its shell is to be opened with.
#[derive(Debug, PartialEq)]
pub struct Address {
    pub origin: Url,
    /// What an invite, a device link or an owner link has after the `#`. The shell does what it says.
    pub hash: Option<String>,
}

/// Read a host, an address, or a link into a server.
pub fn address(typed: &str) -> Result<Address, String> {
    let typed = typed.trim();
    let not_one = || "That is not the address of a server. It looks like molten.example.com.".to_string();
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
fn is_private(url: &Url) -> bool {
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

#[derive(Debug, PartialEq)]
pub struct Found {
    pub origin: String,
    pub shell: String,
    pub title: String,
    pub server_id: Option<String>,
}

#[derive(Deserialize)]
struct Descriptor {
    product: String,
    shell: Option<String>,
    title: Option<String>,
    server_id: Option<String>,
}

/// Ask the server at `origin` whether it is a Molten.
pub fn look(origin: &Url) -> Result<Found, String> {
    let host = host_of(origin);
    let not_molten = || format!("There is something at {host}, but it is not a Molten server.");
    // A phone's own list of who to trust is out of this library's reach on Android without a Java part.
    let roots = if cfg!(target_os = "android") { ureq::tls::RootCerts::WebPki } else { ureq::tls::RootCerts::PlatformVerifier };
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(10)))
        .http_status_as_error(false)
        // Wherever it leads would be another server than the one that was typed.
        .max_redirects(0)
        .max_redirects_will_error(false)
        .tls_config(ureq::tls::TlsConfig::builder().root_certs(roots).build())
        .build()
        .into();
    let get = |path: &str| {
        let url = origin.join(path).map_err(|error| error.to_string())?;
        agent.get(url.as_str()).call().map_err(|error| cannot_reach(&host, &error))
    };

    let mut answer = get(DESCRIPTOR)?;
    if answer.status() == 200
        && let Ok(said) = answer.body_mut().with_config().limit(64 * 1024).read_json::<Descriptor>()
    {
        return if said.product == "molten" { Ok(found(origin, said)) } else { Err(not_molten()) };
    }
    if answer.status().is_server_error() {
        return Err(format!("{host} answers, but has a problem of its own ({}). Try again in a moment.", answer.status().as_u16()));
    }
    // A server from before there were descriptors is known by its shell.
    let mut answer = get(SHELL)?;
    let page = if answer.status() == 200 { answer.body_mut().with_config().limit(1024 * 1024).read_to_string().unwrap_or_default() } else { String::new() };
    if !page.contains("<title>Molten</title>") {
        return Err(not_molten());
    }
    Ok(found(origin, Descriptor { product: String::new(), shell: None, title: None, server_id: None }))
}

fn found(origin: &Url, said: Descriptor) -> Found {
    // The shell is a place on that server, whatever the server says.
    let shell = said.shell.filter(|path| origin.join(path).is_ok_and(|url| path.starts_with('/') && url.origin() == origin.origin()));
    let title: Option<String> = said.title.map(|t| t.chars().filter(|c| !c.is_control()).take(60).collect::<String>().trim().to_string());
    Found {
        origin: origin.origin().ascii_serialization(),
        shell: shell.unwrap_or_else(|| SHELL.into()),
        title: title.filter(|t| !t.is_empty()).unwrap_or_else(|| host_of(origin)),
        server_id: said.server_id,
    }
}

fn host_of(url: &Url) -> String {
    let host = url.host_str().unwrap_or_default();
    url.port().map_or(host.into(), |port| format!("{host}:{port}"))
}

fn cannot_reach(host: &str, error: &ureq::Error) -> String {
    match error {
        ureq::Error::Rustls(_) | ureq::Error::Tls(_) => format!("{host} does not prove that it is {host}: its certificate was refused."),
        ureq::Error::HostNotFound => format!("There is no {host} to be found from here. If it is on a private network, connect to that first."),
        _ => format!("{host} does not answer. If it is on a private network, connect to that first."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
        assert_eq!(read(" molten.example.com "), at("https://molten.example.com", None));
        assert_eq!(read("molten.example.com:8443/apps/molten/ui/"), at("https://molten.example.com:8443", None));
        assert_eq!(read("https://m.example/apps/molten/ui/#join=f.c"), at("https://m.example", Some("join=f.c")));
        assert_eq!(read("127.0.0.1:18030"), at("http://127.0.0.1:18030", None));
        assert_eq!(read("localhost:18030"), at("http://localhost:18030", None));
        assert_eq!(read("http://100.101.2.3:80"), at("http://100.101.2.3", None));
        assert_eq!(read("http://[fd00::1]:18030"), at("http://[fd00::1]:18030", None));
    }

    #[test]
    fn plain_http_is_for_private_networks_and_other_schemes_are_nobodys() {
        for typed in [
            "",
            "http://molten.example.com",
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

    /// Something that answers each path as it is told to, and 404 to the rest.
    fn standing_in(pages: &'static [(&'static str, &'static str)]) -> Url {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut asked = [0; 4096];
                let n = stream.read(&mut asked).unwrap();
                let asked = String::from_utf8_lossy(&asked[..n]).into_owned();
                let page = pages.iter().find(|(path, _)| asked.starts_with(&format!("GET {path} ")));
                let (status, body) = page.map_or((404, ""), |(_, body)| (200, *body));
                write!(stream, "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        url
    }

    #[test]
    fn a_server_is_known_by_its_descriptor() {
        let url = standing_in(&[(DESCRIPTOR, r#"{"product":"molten","shell":"/ui/","title":"Home","server_id":"k","more":1}"#), (SHELL, "<title>Molten</title>")]);
        let found = look(&url).unwrap();
        assert_eq!((found.shell.as_str(), found.title.as_str(), found.server_id.as_deref()), ("/ui/", "Home", Some("k")));
    }

    #[test]
    fn a_descriptor_cannot_lead_to_another_server() {
        for descriptor in [r#"{"product":"molten","shell":"//evil.example/"}"#, r#"{"product":"molten","shell":"https://evil.example/"}"#] {
            let url = standing_in(Box::leak(Box::new([(DESCRIPTOR, descriptor)])));
            assert_eq!(look(&url).unwrap().shell, SHELL);
        }
    }

    #[test]
    fn a_server_without_a_descriptor_is_known_by_its_shell_and_anything_else_is_refused() {
        assert!(look(&standing_in(&[(SHELL, "<title>Molten</title>")])).is_ok());
        assert!(look(&standing_in(&[(SHELL, "<title>Other</title>")])).is_err());
        assert!(look(&standing_in(&[(DESCRIPTOR, r#"{"product":"other"}"#), (SHELL, "<title>Molten</title>")])).is_err());
        assert!(look(&standing_in(&[])).is_err());
    }

    #[test]
    fn a_server_that_is_added_again_stays_the_same_one() {
        let found = |title: &str| Found { origin: "https://m.example".into(), shell: SHELL.into(), title: title.into(), server_id: None };
        let mut book = Book::default();
        let first = book.keep(found("a"));
        let other = book.keep(Found { origin: "https://n.example".into(), ..found("n") });
        assert_ne!(first.id, other.id);
        assert_eq!(book.keep(found("b")).id, first.id);
        assert_eq!(book.servers.len(), 2);
        book.last = Some(first.id.clone());
        book.remove(&first.id);
        assert_eq!((book.servers.len(), book.last), (1, None));
    }
}
