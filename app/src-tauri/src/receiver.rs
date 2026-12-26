//! Zewnętrzny odbiornik GNSS: strumień NMEA z portu szeregowego (USB, Bluetooth) albo z sieci (TCP) i poprawki
//! RTK z serwera NTRIP wysyłane do odbiornika tym samym połączeniem. Zdania NMEA rozbiera interfejs; tu zostaje
//! tylko ostatnie GGA, bo serwer poprawek sieciowych potrzebuje przybliżonej pozycji.

use std::io::{ErrorKind, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::State;
use tauri::ipc::Channel;

use crate::secrets;

const STORE: &str = "Pikieta NTRIP";
/// Jak często wątki sprawdzają, czy mają się skończyć.
const TICK: Duration = Duration::from_millis(300);
/// Co ile serwer poprawek dostaje pozycję.
const GGA_EVERY: Duration = Duration::from_secs(10);
/// Bez danych przez tyle czasu połączenie z serwerem poprawek uznajemy za zerwane.
const SILENCE: Duration = Duration::from_secs(30);

#[derive(serde::Deserialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Source {
    Serial { path: String, baud: u32 },
    Tcp { host: String, port: u16 },
}

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Event {
    /// Kawałek strumienia; zdania mogą być przecięte.
    Data { text: String },
    /// Połączenie z odbiornikiem się skończyło.
    Closed { error: String },
}
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Corrections {
    Connected,
    /// Ile bajtów poprawek przeszło do odbiornika od połączenia.
    Bytes {
        total: u64,
    },
    /// Przerwa; program próbuje dalej, gdy `retry`.
    Problem {
        error: String,
        retry: bool,
    },
}

type Out = Arc<Mutex<Box<dyn Write + Send>>>;

struct Session {
    stop: Arc<AtomicBool>,
    out: Out,
    gga: Arc<Mutex<String>>,
    ntrip: Option<Arc<AtomicBool>>,
}
impl Session {
    fn end_ntrip(&mut self) {
        if let Some(n) = self.ntrip.take() {
            n.store(true, Ordering::Relaxed);
        }
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        self.end_ntrip();
    }
}
#[derive(Default)]
pub struct Receiver(Mutex<Option<Session>>);

fn connect(host: &str, port: u16) -> Result<TcpStream, String> {
    let at = (host, port)
        .to_socket_addrs()
        .map_err(|_| format!("Nie ma takiego adresu w sieci: {host}"))?;
    let mut last = String::new();
    for a in at {
        match TcpStream::connect_timeout(&a, Duration::from_secs(8)) {
            Ok(s) => {
                s.set_read_timeout(Some(TICK)).map_err(|e| e.to_string())?;
                s.set_write_timeout(Some(Duration::from_secs(5)))
                    .map_err(|e| e.to_string())?;
                let _ = s.set_nodelay(true);
                return Ok(s);
            }
            Err(e) => last = e.to_string(),
        }
    }
    Err(format!("Brak połączenia z {host}:{port}: {last}"))
}

type Ends = (Box<dyn Read + Send>, Box<dyn Write + Send>);

#[cfg(not(target_os = "android"))]
fn serial(path: &str, baud: u32) -> Result<Ends, String> {
    let fail = |e: serialport::Error| match e.kind() {
        serialport::ErrorKind::Io(ErrorKind::PermissionDenied) if cfg!(target_os = "linux") => {
            format!(
                "Brak dostępu do portu {path}. Dodaj swoje konto do grupy dialout i zaloguj się ponownie."
            )
        }
        _ => format!("Nie można otworzyć portu {path}: {e}"),
    };
    let p = serialport::new(path, baud)
        .timeout(TICK)
        .open()
        .map_err(fail)?;
    let w = p.try_clone().map_err(fail)?;
    Ok((Box::new(p), Box::new(w)))
}
#[cfg(target_os = "android")]
fn serial(_: &str, _: u32) -> Result<Ends, String> {
    Err("Na Androidzie połącz odbiornik przez sieć (TCP).".into())
}

fn open(source: &Source) -> Result<Ends, String> {
    match source {
        Source::Serial { path, baud } => serial(path, *baud),
        Source::Tcp { host, port } => {
            let s = connect(host.trim(), *port)?;
            let w = s.try_clone().map_err(|e| e.to_string())?;
            Ok((Box::new(s), Box::new(w)))
        }
    }
}

fn waiting(e: &std::io::Error) -> bool {
    matches!(
        e.kind(),
        ErrorKind::TimedOut | ErrorKind::WouldBlock | ErrorKind::Interrupted
    )
}

/// Ostatnie pełne zdanie GGA z kawałka tekstu; `rest` trzyma początek przeciętego zdania.
fn last_gga(rest: &mut String, text: &str) -> Option<String> {
    rest.push_str(text);
    let end = rest.rfind('\n')?;
    let found = rest[..end]
        .lines()
        .rev()
        .filter_map(|l| l.find('$').map(|i| l[i..].trim_end()))
        .find(|l| l.get(3..7) == Some("GGA,") && l.contains('*'))
        .map(str::to_string);
    rest.drain(..=end);
    found
}

/// Czyta odbiornik do zatrzymania albo zerwania połączenia; zwraca opis zerwania.
fn pump(
    mut from: impl Read,
    stop: &AtomicBool,
    gga: &Mutex<String>,
    send: impl Fn(String) -> bool,
) -> Option<String> {
    let mut buf = [0u8; 4096];
    let mut rest = String::new();
    while !stop.load(Ordering::Relaxed) {
        match from.read(&mut buf) {
            Ok(0) => return Some("odbiornik zamknął połączenie".into()),
            Ok(n) => {
                // Odbiornik może przeplatać NMEA danymi binarnymi: te znaki odrzuci suma kontrolna zdań.
                let text: String = buf[..n].iter().map(|b| char::from(*b)).collect();
                if let Some(l) = last_gga(&mut rest, &text)
                    && let Ok(mut g) = gga.lock()
                {
                    *g = l;
                }
                if rest.len() > 8192 {
                    rest.clear();
                }
                if !send(text) {
                    return None;
                }
            }
            Err(e) if waiting(&e) => {}
            Err(e) => return Some(e.to_string()),
        }
    }
    None
}

#[derive(serde::Serialize)]
pub struct Port {
    path: String,
    name: String,
}

/// Porty szeregowe z nazwą urządzenia, gdy system ją podaje.
#[tauri::command]
pub async fn receiver_ports() -> Result<Vec<Port>, String> {
    #[cfg(target_os = "android")]
    return Ok(vec![]);
    #[cfg(not(target_os = "android"))]
    {
        use serialport::SerialPortType::*;
        let mut list = serialport::available_ports().map_err(|e| e.to_string())?;
        // Porty na płycie głównej (ttyS0…) stoją na końcu: odbiornik jest prawie zawsze na USB albo Bluetooth.
        list.sort_by_key(|p| (matches!(p.port_type, Unknown), p.port_name.clone()));
        Ok(list
            .into_iter()
            .map(|p| Port {
                name: match p.port_type {
                    UsbPort(u) => u.product.or(u.manufacturer).unwrap_or("USB".into()),
                    BluetoothPort => "Bluetooth".into(),
                    _ => String::new(),
                },
                path: p.port_name,
            })
            .collect())
    }
}

/// Łączy z odbiornikiem; poprzednie połączenie się kończy.
#[tauri::command]
pub async fn receiver_open(
    source: Source,
    events: Channel<Event>,
    state: State<'_, Receiver>,
) -> Result<(), String> {
    // Najpierw zwolnienie portu: ten sam port nie otworzy się drugi raz.
    if let Ok(mut s) = state.0.lock() {
        *s = None;
    }
    let (from, to) = tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(TICK);
        open(&source)
    })
    .await
    .map_err(|e| e.to_string())??;
    let session = Session {
        stop: Arc::default(),
        out: Arc::new(Mutex::new(to)),
        gga: Arc::default(),
        ntrip: None,
    };
    let (stop, gga) = (session.stop.clone(), session.gga.clone());
    std::thread::spawn(move || {
        let end = pump(from, &stop, &gga, |text| {
            events.send(Event::Data { text }).is_ok()
        });
        if let Some(error) = end {
            let _ = events.send(Event::Closed { error });
        }
    });
    *state.0.lock().map_err(|e| e.to_string())? = Some(session);
    Ok(())
}

#[tauri::command]
pub fn receiver_close(state: State<'_, Receiver>) {
    if let Ok(mut s) = state.0.lock() {
        *s = None;
    }
}

// --- NTRIP ---

#[derive(serde::Deserialize, Clone, Debug)]
pub struct Caster {
    host: String,
    port: u16,
    user: String,
}
impl Caster {
    fn key(&self) -> String {
        format!("{}@{}:{}", self.user.trim(), self.host.trim(), self.port)
    }
}

fn base64(data: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in data.chunks(3) {
        let n = (u32::from(c[0]) << 16)
            | (u32::from(*c.get(1).unwrap_or(&0)) << 8)
            | u32::from(*c.get(2).unwrap_or(&0));
        for i in 0..4 {
            out.push(if i <= c.len() {
                char::from(ABC[(n >> (18 - 6 * i) & 63) as usize])
            } else {
                '='
            });
        }
    }
    out
}

/// Czyta aż do warunku albo końca; `Err` po ciszy dłuższej niż `limit`.
fn fill(
    s: &mut impl Read,
    data: &mut Vec<u8>,
    limit: Duration,
    stop: &AtomicBool,
    done: impl Fn(&[u8]) -> bool,
) -> Result<(), String> {
    let mut buf = [0u8; 4096];
    let mut last = Instant::now();
    while !done(data) && !stop.load(Ordering::Relaxed) {
        match s.read(&mut buf) {
            Ok(0) => return Ok(()),
            Ok(n) => {
                data.extend_from_slice(&buf[..n]);
                last = Instant::now();
                if data.len() > 8 << 20 {
                    return Err("Odpowiedź serwera jest za długa.".into());
                }
            }
            Err(e) if waiting(&e) => {
                if last.elapsed() > limit {
                    return Err("Serwer poprawek nie odpowiada.".into());
                }
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(())
}

fn find(data: &[u8], what: &[u8]) -> Option<usize> {
    data.windows(what.len()).position(|w| w == what)
}

/// Początek odpowiedzi: czy to poprawki, czy lista strumieni, i gdzie zaczynają się dane.
#[derive(Debug, PartialEq)]
enum Answer {
    Stream { at: usize, chunked: bool },
    Table { at: usize },
}
fn answer(data: &[u8]) -> Result<Answer, String> {
    let line_end = find(data, b"\r\n").unwrap_or(data.len());
    let first = String::from_utf8_lossy(&data[..line_end]).into_owned();
    // Wersja 1: dane od razu po pierwszej linii.
    if first.starts_with("ICY 200") {
        return Ok(Answer::Stream {
            at: line_end + 2,
            chunked: false,
        });
    }
    let head_end = find(data, b"\r\n\r\n").map_or(data.len(), |i| i + 4);
    let head = String::from_utf8_lossy(&data[..head_end]).to_lowercase();
    let code = first.split(' ').nth(1).unwrap_or("");
    if first.starts_with("SOURCETABLE") || (code == "200" && head.contains("gnss/sourcetable")) {
        return Ok(Answer::Table { at: head_end });
    }
    match code {
        "200" => Ok(Answer::Stream {
            at: head_end,
            chunked: head.contains("transfer-encoding: chunked"),
        }),
        "401" | "403" => Err("Serwer poprawek odrzucił użytkownika albo hasło.".into()),
        "404" => Err("Na serwerze poprawek nie ma takiego strumienia.".into()),
        _ if first.contains("Bad Password") => {
            Err("Serwer poprawek odrzucił użytkownika albo hasło.".into())
        }
        _ => Err(format!(
            "Nieznana odpowiedź serwera poprawek: {}",
            first.chars().take(120).collect::<String>()
        )),
    }
}

/// Wyjmuje pełne kawałki (`Transfer-Encoding: chunked`); reszta zostaje w `data`.
fn unchunk(data: &mut Vec<u8>) -> Result<Vec<u8>, String> {
    let mut out = vec![];
    while let Some(e) = find(data, b"\r\n") {
        let size = std::str::from_utf8(&data[..e])
            .ok()
            .and_then(|s| usize::from_str_radix(s.split(';').next()?.trim(), 16).ok())
            .filter(|n| *n < 1 << 24)
            .ok_or("Uszkodzony strumień poprawek.")?;
        if size == 0 {
            return Err("Serwer poprawek zakończył nadawanie.".into());
        }
        if data.len() < e + 2 + size + 2 {
            break;
        }
        out.extend_from_slice(&data[e + 2..e + 2 + size]);
        data.drain(..e + 2 + size + 2);
    }
    Ok(out)
}

fn ask(c: &Caster, password: &str, mount: &str) -> Result<TcpStream, String> {
    if [&c.host, &c.user, mount]
        .iter()
        .any(|v| v.contains(|ch: char| ch.is_control()))
        || mount.contains(' ')
    {
        return Err("Niedozwolony znak w ustawieniach poprawek.".into());
    }
    let mut s = connect(c.host.trim(), c.port)?;
    let login = if c.user.trim().is_empty() {
        String::new()
    } else {
        let pair = format!("{}:{password}", c.user.trim());
        format!("Authorization: Basic {}\r\n", base64(pair.as_bytes()))
    };
    let text = format!(
        "GET /{mount} HTTP/1.0\r\nHost: {}\r\nUser-Agent: NTRIP Pikieta/0.1\r\nAccept: */*\r\n{login}\r\n",
        c.host.trim()
    );
    s.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    Ok(s)
}

#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Stream {
    mount: String,
    /// Miejsce albo opis nadawcy.
    name: String,
    format: String,
    /// Serwer oczekuje pozycji odbiornika (poprawki sieciowe).
    network: bool,
    lat: Option<f64>,
    lon: Option<f64>,
}
/// Lista strumieni: wiersze `STR;…`.
fn streams(table: &str) -> Vec<Stream> {
    table
        .lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.trim_end().split(';').collect();
            (f.len() > 11 && f[0] == "STR").then(|| Stream {
                mount: f[1].into(),
                name: f[2].into(),
                format: f[3].into(),
                network: f[11] == "1",
                lat: f[9].trim().parse().ok(),
                lon: f[10].trim().parse().ok(),
            })
        })
        .collect()
}

fn sources(c: &Caster, password: &str) -> Result<Vec<Stream>, String> {
    let mut s = ask(c, password, "")?;
    let mut data = vec![];
    fill(
        &mut s,
        &mut data,
        Duration::from_secs(10),
        &AtomicBool::new(false),
        |d| find(d, b"ENDSOURCETABLE").is_some(),
    )?;
    match answer(&data)? {
        // Część serwerów podaje listę ze zwykłym typem treści.
        Answer::Table { at } | Answer::Stream { at, .. } => {
            let list = streams(&String::from_utf8_lossy(&data[at.min(data.len())..]));
            if list.is_empty() {
                return Err("Serwer nie podał listy strumieni.".into());
            }
            Ok(list)
        }
    }
}

/// Hasło: wpisane albo z magazynu. Po udanym połączeniu wpisane trafia tam, gdy użytkownik tego chce.
fn password_for(c: &Caster, typed: String) -> String {
    if typed.is_empty() {
        secrets::read(STORE, &c.key()).unwrap_or_default()
    } else {
        typed
    }
}

#[tauri::command]
pub async fn ntrip_sources(caster: Caster, password: String) -> Result<Vec<Stream>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = password_for(&caster, password);
        sources(&caster, &p)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Jedno połączenie: przesyła poprawki do odbiornika, aż coś się urwie. `Ok` po zatrzymaniu.
fn relay(
    c: &Caster,
    password: &str,
    mount: &str,
    stop: &AtomicBool,
    out: &Mutex<Box<dyn Write + Send>>,
    gga: &Mutex<String>,
    tell: &impl Fn(Corrections),
) -> Result<(), (String, bool)> {
    let again = |e: String| (e, true);
    let mut s = ask(c, password, mount).map_err(again)?;
    let mut data = vec![];
    let position = || gga.lock().map(|g| g.clone()).unwrap_or_default();
    fill(&mut s, &mut data, SILENCE, stop, |d| {
        d.starts_with(b"ICY") && find(d, b"\r\n").is_some() || find(d, b"\r\n\r\n").is_some()
    })
    .map_err(again)?;
    if stop.load(Ordering::Relaxed) {
        return Ok(());
    }
    if data.is_empty() {
        return Err(again("Serwer poprawek zamknął połączenie.".into()));
    }
    let chunked = match answer(&data).map_err(|e| {
        // Zła nazwa albo hasło: ponawianie mogłoby zablokować konto.
        let final_ = e.contains("hasło") || e.contains("strumienia");
        (e, !final_)
    })? {
        Answer::Stream { at, chunked } => {
            data.drain(..at.min(data.len()));
            chunked
        }
        Answer::Table { .. } => {
            return Err((
                "Na serwerze poprawek nie ma takiego strumienia.".into(),
                false,
            ));
        }
    };
    tell(Corrections::Connected);
    let (mut total, mut told) = (0u64, Instant::now());
    let mut sent: Option<Instant> = None;
    let mut last = Instant::now();
    let mut buf = [0u8; 4096];
    while !stop.load(Ordering::Relaxed) {
        if sent.is_none_or(|t| t.elapsed() > GGA_EVERY) {
            let g = position();
            if !g.is_empty() {
                s.write_all(format!("{g}\r\n").as_bytes())
                    .map_err(|e| again(e.to_string()))?;
                sent = Some(Instant::now());
            }
        }
        let part = if chunked {
            unchunk(&mut data).map_err(again)?
        } else {
            std::mem::take(&mut data)
        };
        if !part.is_empty() {
            let mut o = out.lock().map_err(|e| again(e.to_string()))?;
            o.write_all(&part)
                .and_then(|()| o.flush())
                .map_err(|e| (format!("Odbiornik nie przyjmuje poprawek: {e}"), true))?;
            total += part.len() as u64;
            if total == part.len() as u64 || told.elapsed() > Duration::from_secs(1) {
                tell(Corrections::Bytes { total });
                told = Instant::now();
            }
        }
        match s.read(&mut buf) {
            Ok(0) => return Err(again("Serwer poprawek zamknął połączenie.".into())),
            Ok(n) => {
                data.extend_from_slice(&buf[..n]);
                last = Instant::now();
            }
            Err(e) if waiting(&e) => {
                // Bez pozycji serwer sieciowy milczy: to nie jest awaria.
                if last.elapsed() > SILENCE && !position().is_empty() {
                    return Err(again("Serwer poprawek przestał nadawać.".into()));
                }
            }
            Err(e) => return Err(again(e.to_string())),
        }
    }
    Ok(())
}

/// Włącza poprawki; wymaga połączonego odbiornika. Przerwane połączenie wraca samo.
#[tauri::command]
pub async fn ntrip_start(
    caster: Caster,
    password: String,
    remember: bool,
    mount: String,
    events: Channel<Corrections>,
    state: State<'_, Receiver>,
) -> Result<(), String> {
    let stop = Arc::new(AtomicBool::new(false));
    let (out, gga) = {
        let mut s = state.0.lock().map_err(|e| e.to_string())?;
        let s = s.as_mut().ok_or("Najpierw połącz odbiornik.")?;
        s.end_ntrip();
        s.ntrip = Some(stop.clone());
        (s.out.clone(), s.gga.clone())
    };
    std::thread::spawn(move || {
        let typed = !password.is_empty();
        let password = password_for(&caster, password);
        let tell = |e: Corrections| {
            if e == Corrections::Connected && typed {
                let _ = if remember {
                    secrets::write(STORE, &caster.key(), &password)
                } else {
                    secrets::remove(STORE, &caster.key())
                };
            }
            if events.send(e).is_err() {
                stop.store(true, Ordering::Relaxed);
            }
        };
        while !stop.load(Ordering::Relaxed) {
            if let Err((error, retry)) =
                relay(&caster, &password, mount.trim(), &stop, &out, &gga, &tell)
            {
                if stop.load(Ordering::Relaxed) {
                    return;
                }
                tell(Corrections::Problem { error, retry });
                if !retry {
                    return;
                }
                for _ in 0..15 {
                    if stop.load(Ordering::Relaxed) {
                        return;
                    }
                    std::thread::sleep(TICK);
                }
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub fn ntrip_stop(state: State<'_, Receiver>) {
    if let Ok(mut s) = state.0.lock()
        && let Some(s) = s.as_mut()
    {
        s.end_ntrip();
    }
}

/// Usuwa zapamiętane hasło do serwera poprawek.
#[tauri::command]
pub async fn ntrip_forget(caster: Caster) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || secrets::remove(STORE, &caster.key()))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    const GGA: &str =
        "$GNGGA,120000.00,5214.18290,N,02101.05401,E,4,18,0.7,113.2,M,34.1,M,1.0,0001*50";

    #[test]
    fn base64_matches_known_values() {
        for (a, b) in [
            ("", ""),
            ("a", "YQ=="),
            ("ab", "YWI="),
            ("abc", "YWJj"),
            ("Aladdin:open sesame", "QWxhZGRpbjpvcGVuIHNlc2FtZQ=="),
        ] {
            assert_eq!(base64(a.as_bytes()), b);
        }
    }

    #[test]
    fn gga_is_found_across_reads_and_binary_noise() {
        let mut rest = String::new();
        let (a, b) = GGA.split_at(30);
        assert_eq!(last_gga(&mut rest, &format!("\u{b5}b\u{1}{a}")), None);
        assert_eq!(
            last_gga(&mut rest, &format!("{b}\r\n$GNRMC,1")).as_deref(),
            Some(GGA)
        );
        assert_eq!(rest, "$GNRMC,1");
    }

    #[test]
    fn answers_of_both_protocol_versions() {
        assert_eq!(
            answer(b"ICY 200 OK\r\n\xd3\x00"),
            Ok(Answer::Stream {
                at: 12,
                chunked: false
            })
        );
        let v2 = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n";
        assert_eq!(
            answer(v2),
            Ok(Answer::Stream {
                at: 47,
                chunked: true
            })
        );
        assert!(
            answer(b"HTTP/1.1 401 Unauthorized\r\n\r\n")
                .unwrap_err()
                .contains("hasło")
        );
        assert!(matches!(
            answer(b"SOURCETABLE 200 OK\r\nServer: x\r\n\r\nSTR;"),
            Ok(Answer::Table { at: 33 })
        ));
        let mut d = b"3\r\nabc\r\n2;x\r\nde\r\n4\r\nfg".to_vec();
        assert_eq!(unchunk(&mut d).unwrap(), b"abcde");
        assert_eq!(d, b"4\r\nfg");
    }

    fn caster(l: &TcpListener) -> Caster {
        Caster {
            host: "127.0.0.1".into(),
            port: l.local_addr().unwrap().port(),
            user: "jan".into(),
        }
    }
    fn request(s: &mut TcpStream) -> String {
        let mut d = vec![];
        let mut b = [0u8; 1];
        while !d.ends_with(b"\r\n\r\n") {
            s.read_exact(&mut b).unwrap();
            d.push(b[0]);
        }
        String::from_utf8(d).unwrap()
    }

    #[test]
    fn source_table_from_server() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let c = caster(&l);
        let t = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            assert!(request(&mut s).starts_with("GET / HTTP/1.0\r\n"));
            s.write_all(b"SOURCETABLE 200 OK\r\nContent-Type: text/plain\r\n\r\nCAS;x\r\nSTR;SIEC_VRS;Polska;RTCM 3.2;1004(1);2;GPS+GLO;SIEC;POL;52.00;19.00;1;1;X;none;B;N;9600;\r\nSTR;WAW1;Warszawa;RTCM 3.2;;2;GPS;SIEC;POL;52.23;21.01;0;0;X;none;B;N;9600;\r\nENDSOURCETABLE\r\n").unwrap();
        });
        let list = sources(&c, "x").unwrap();
        t.join().unwrap();
        assert_eq!(list.len(), 2);
        assert!(list[0].network && !list[1].network);
        assert_eq!((list[1].mount.as_str(), list[1].lat), ("WAW1", Some(52.23)));
    }

    /// Wspólny bufor udający wejście odbiornika.
    #[derive(Clone, Default)]
    struct Sink(Arc<Mutex<Vec<u8>>>);
    impl Write for Sink {
        fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(b);
            Ok(b.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn corrections_reach_receiver_and_server_gets_position() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let c = caster(&l);
        let t = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let r = request(&mut s);
            assert!(r.starts_with("GET /SIEC HTTP/1.0\r\n"));
            assert!(r.contains("Authorization: Basic amFuOnRham5l\r\n"), "{r}");
            s.write_all(b"ICY 200 OK\r\n").unwrap();
            let mut got = vec![0u8; GGA.len() + 2];
            s.read_exact(&mut got).unwrap();
            assert_eq!(got, format!("{GGA}\r\n").as_bytes());
            s.write_all(&[0xd3, 0, 1, 7]).unwrap();
        });
        let sink = Sink::default();
        let out: Mutex<Box<dyn Write + Send>> = Mutex::new(Box::new(sink.clone()));
        let told = Mutex::new(vec![]);
        let end = relay(
            &c,
            "tajne",
            "SIEC",
            &AtomicBool::new(false),
            &out,
            &Mutex::new(GGA.into()),
            &|e| told.lock().unwrap().push(e),
        );
        t.join().unwrap();
        assert!(end.unwrap_err().1, "zerwane połączenie wraca");
        assert_eq!(*sink.0.lock().unwrap(), [0xd3, 0, 1, 7]);
        assert_eq!(
            *told.lock().unwrap(),
            [Corrections::Connected, Corrections::Bytes { total: 4 }]
        );
    }

    #[test]
    fn wrong_password_is_not_retried() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let c = caster(&l);
        let t = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            request(&mut s);
            s.write_all(b"HTTP/1.0 401 Unauthorized\r\n\r\n").unwrap();
        });
        let out: Mutex<Box<dyn Write + Send>> = Mutex::new(Box::new(Sink::default()));
        let end = relay(
            &c,
            "zle",
            "SIEC",
            &AtomicBool::new(false),
            &out,
            &Mutex::default(),
            &|_| panic!("nie ma połączenia"),
        );
        t.join().unwrap();
        assert!(!end.unwrap_err().1);
    }

    #[test]
    fn receiver_over_network_is_read_until_it_closes() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let t = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            s.write_all(format!("{GGA}\r\n").as_bytes()).unwrap();
        });
        let (from, _to) = open(&Source::Tcp {
            host: "127.0.0.1".into(),
            port,
        })
        .unwrap();
        let (gga, text) = (Mutex::default(), Mutex::new(String::new()));
        let end = pump(from, &AtomicBool::new(false), &gga, |t| {
            text.lock().unwrap().push_str(&t);
            true
        });
        t.join().unwrap();
        assert!(end.is_some());
        assert_eq!(*gga.lock().unwrap(), GGA);
        assert_eq!(*text.lock().unwrap(), format!("{GGA}\r\n"));
    }
}
