use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Read, Write},
    os::windows::io::AsRawHandle,
    path::PathBuf,
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Emitter, State};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::windows::named_pipe::{ClientOptions, NamedPipeServer, ServerOptions},
    sync::oneshot,
    time::timeout,
};
use uuid::Uuid;
use windows_sys::Win32::System::Pipes::GetNamedPipeServerProcessId;

const ORIGIN: &str = "chrome-extension://bifjcbcncmegbbaecepkgkmfeiebkbnd/";
const EVENT: &str = "gather-browser-capture";
const MAX_FRAME: usize = 512 * 1024;
const WAIT_FOR_SAVE: Duration = Duration::from_secs(100);
const UNAVAILABLE: &str = "browser_capture_unavailable";
const PIPE_PREFIX: &str = r"\\.\pipe\GatherCapture-";

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Capture {
    request_id: String,
    title: String,
    content: Content,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum Content {
    Link { url: String },
    Text { url: String, text: String },
    Image { image_url: String },
}

fn valid_address(address: &str) -> bool {
    address.len() <= 4096
        && !address.chars().any(|c| c.is_whitespace() || c.is_control() || c == '\\')
        && Url::parse(address).is_ok_and(|url| {
            matches!(url.scheme(), "http" | "https")
                && url.has_host()
                && url.username().is_empty()
                && url.password().is_none()
        })
}

impl Capture {
    fn valid(&self) -> bool {
        Uuid::parse_str(&self.request_id).is_ok_and(|id| id.get_version_num() == 4)
            && self.title.chars().count() <= 500
            && !self.title.chars().any(char::is_control)
            && match &self.content {
                Content::Link { url } => valid_address(url),
                Content::Text { url, text } => {
                    valid_address(url)
                        && !text.trim().is_empty()
                        && text.len() <= 65536
                        && !text.chars().any(|ch| ch.is_control() && !matches!(ch, '\r' | '\n' | '\t'))
                }
                Content::Image { image_url } => {
                    image_url.starts_with("https://") && valid_address(image_url)
                }
            }
    }
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Saved,
    Busy,
    SignInRequired,
    Unavailable,
    Invalid,
    ImageUnavailable,
    SaveUnconfirmed,
    NotSaved,
}

#[derive(Deserialize, Serialize)]
struct Reply {
    status: Outcome,
}

#[derive(Deserialize, Serialize)]
struct Connection {
    id: String,
    process_id: u32,
    capability: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    capability: String,
    capture: Capture,
}

#[derive(Clone, Serialize)]
struct Delivery {
    bridge_id: String,
    capture: Capture,
}

type Pending = (String, oneshot::Sender<Outcome>);

struct Listener {
    id: String,
    task: tauri::async_runtime::JoinHandle<()>,
    pending: Option<Pending>,
    _instance: fs::File,
}

#[derive(Default)]
pub struct Bridge(Mutex<Option<Listener>>);

fn descriptor_path() -> io::Result<PathBuf> {
    let root = std::env::var_os("LOCALAPPDATA")
        .ok_or(io::Error::from(io::ErrorKind::NotFound))?;
    Ok(PathBuf::from(root).join("Gather").join("browser-bridge.json"))
}

fn publish(connection: &Connection) -> io::Result<()> {
    let path = descriptor_path()?;
    fs::create_dir_all(path.parent().expect("descriptor has a parent"))?;
    let temporary = path.with_extension(&connection.id);
    fs::write(&temporary, serde_json::to_vec(connection)?)?;
    if let Err(error) = fs::rename(&temporary, &path) {
        let _ = fs::remove_file(temporary);
        return Err(error);
    }
    Ok(())
}

fn claim_instance() -> io::Result<fs::File> {
    // Only one signed-in Gather window may claim browser captures for this Windows user.
    let file = descriptor_path()?.with_extension("lock");
    fs::create_dir_all(file.parent().expect("descriptor has a parent"))?;
    let lock = fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(file)?;
    lock.try_lock()?;
    Ok(lock)
}

fn open_pipe(id: &str, first: bool) -> io::Result<NamedPipeServer> {
    ServerOptions::new()
        .reject_remote_clients(true)
        .first_pipe_instance(first)
        .max_instances(2)
        .create(format!("{PIPE_PREFIX}{id}"))
}

fn frame_size(prefix: [u8; 4]) -> io::Result<usize> {
    let size = u32::from_le_bytes(prefix) as usize;
    if (1..=MAX_FRAME).contains(&size) {
        Ok(size)
    } else {
        Err(io::Error::from(io::ErrorKind::InvalidData))
    }
}

async fn read_frame(pipe: &mut (impl AsyncRead + Unpin)) -> io::Result<Vec<u8>> {
    let mut prefix = [0; 4];
    pipe.read_exact(&mut prefix).await?;
    let mut bytes = vec![0; frame_size(prefix)?];
    pipe.read_exact(&mut bytes).await?;
    Ok(bytes)
}

async fn write_frame(pipe: &mut (impl AsyncWrite + Unpin), bytes: &[u8]) -> io::Result<()> {
    pipe.write_all(&(bytes.len() as u32).to_le_bytes()).await?;
    pipe.write_all(bytes).await?;
    pipe.flush().await
}

async fn deliver(app: &AppHandle, connection: &Connection, envelope: Envelope) -> Outcome {
    use tauri::Manager;
    if envelope.capability != connection.capability || !envelope.capture.valid() {
        return Outcome::Invalid;
    }
    let bridge = app.state::<Bridge>();
    let request_id = envelope.capture.request_id.clone();
    let (send, receive) = oneshot::channel();
    {
        let mut listener = bridge.0.lock().expect("capture bridge lock");
        let Some(listener) = listener.as_mut().filter(|listener| listener.id == connection.id) else {
            return Outcome::SignInRequired;
        };
        listener.pending = Some((request_id.clone(), send));
    }
    let delivered = app.emit_to("main", EVENT, Delivery {
        bridge_id: connection.id.clone(),
        capture: envelope.capture,
    });
    let status = if delivered.is_ok() {
        match timeout(WAIT_FOR_SAVE, receive).await {
            Ok(Ok(status)) => status,
            _ => Outcome::SaveUnconfirmed,
        }
    } else {
        Outcome::Unavailable
    };
    if let Some(listener) = bridge.0.lock().expect("capture bridge lock")
        .as_mut().filter(|listener| listener.id == connection.id)
    {
        listener.pending = None;
    }
    status
}

async fn serve(
    app: AppHandle,
    connection: Connection,
    mut pipe: NamedPipeServer,
) {
    loop {
        if pipe.connect().await.is_err() {
            break;
        }
        let status = match timeout(Duration::from_secs(3), read_frame(&mut pipe)).await {
            Ok(Ok(bytes)) => match serde_json::from_slice::<Envelope>(&bytes) {
                Ok(envelope) => deliver(&app, &connection, envelope).await,
                Err(_) => Outcome::Invalid,
            },
            _ => Outcome::Invalid,
        };
        if let Ok(reply) = serde_json::to_vec(&Reply { status }) {
            let _ = timeout(Duration::from_secs(3), async {
                write_frame(&mut pipe, &reply).await?;
                pipe.read_u8().await
            }).await;
        }
        // A disconnected handle can retain a completed Windows read from the
        // previous client. Rotate to a fresh instance after the reply is read.
        let Ok(next) = open_pipe(&connection.id, false) else {
            break;
        };
        pipe = next;
    }
}

#[tauri::command]
pub async fn start_browser_capture(app: AppHandle, bridge: State<'_, Bridge>, bridge_id: String) -> Result<(), &'static str> {
    if !Uuid::parse_str(&bridge_id).is_ok_and(|id| id.get_version_num() == 4 && id.to_string() == bridge_id) {
        return Err(UNAVAILABLE);
    }
    let connection = Connection {
        id: bridge_id.clone(),
        process_id: std::process::id(),
        capability: Uuid::new_v4().to_string(),
    };
    let pipe = open_pipe(&connection.id, true).map_err(|_| UNAVAILABLE)?;
    let mut active = bridge.0.lock().map_err(|_| UNAVAILABLE)?;
    if let Some(previous) = active.take() {
        previous.task.abort();
    }
    let instance = claim_instance().map_err(|_| UNAVAILABLE)?;
    publish(&connection).map_err(|_| UNAVAILABLE)?;
    let task = tauri::async_runtime::spawn(serve(app, connection, pipe));
    *active = Some(Listener { id: bridge_id, task, pending: None, _instance: instance });
    Ok(())
}

#[tauri::command]
pub fn stop_browser_capture(bridge: State<'_, Bridge>, bridge_id: String) {
    let mut active = bridge.0.lock().expect("capture bridge lock");
    if active.as_ref().is_some_and(|listener| listener.id == bridge_id) {
        if let Some(listener) = active.take() {
            listener.task.abort();
        }
    }
}

#[tauri::command]
pub fn finish_browser_capture(
    bridge: State<'_, Bridge>,
    bridge_id: String,
    request_id: String,
    status: Outcome,
) {
    let mut active = bridge.0.lock().expect("capture bridge lock");
    if let Some(listener) = active.as_mut().filter(|listener| listener.id == bridge_id) {
        if listener.pending.as_ref().is_some_and(|(id, _)| *id == request_id) {
            if let Some((_, sender)) = listener.pending.take() {
                let _ = sender.send(status);
            }
        }
    }
}

async fn relay(connection: Connection, capture: Capture) -> Outcome {
    let mut pipe = match ClientOptions::new().open(format!("{PIPE_PREFIX}{}", connection.id))
    {
        Ok(pipe) => pipe,
        Err(error) if error.raw_os_error() == Some(231) => return Outcome::Busy,
        Err(_) => return Outcome::SignInRequired,
    };
    let mut server_pid = 0;
    // Do not deliver content to a process that binds a stale pipe name after Gather exits.
    let identified = unsafe { GetNamedPipeServerProcessId(pipe.as_raw_handle(), &mut server_pid) };
    if identified == 0 || server_pid != connection.process_id {
        return Outcome::Unavailable;
    }
    let Ok(wire) = serde_json::to_vec(&Envelope { capability: connection.capability, capture }) else {
        return Outcome::Invalid;
    };
    if wire.len() > MAX_FRAME {
        return Outcome::Invalid;
    }
    match timeout(Duration::from_secs(3), write_frame(&mut pipe, &wire)).await {
        Ok(Ok(())) => (),
        _ => return Outcome::SaveUnconfirmed,
    }
    match timeout(WAIT_FOR_SAVE + Duration::from_secs(7), read_frame(&mut pipe)).await {
        Ok(Ok(reply)) => {
            let _ = timeout(Duration::from_secs(2), pipe.write_u8(1)).await;
            serde_json::from_slice::<Reply>(&reply)
                .map_or(Outcome::SaveUnconfirmed, |reply| reply.status)
        }
        _ => Outcome::SaveUnconfirmed,
    }
}

fn receive(input: &mut impl Read) -> io::Result<Vec<u8>> {
    let mut prefix = [0; 4];
    input.read_exact(&mut prefix)?;
    let mut bytes = vec![0; frame_size(prefix)?];
    input.read_exact(&mut bytes)?;
    Ok(bytes)
}

fn host_status() -> Outcome {
    let Ok(bytes) = receive(&mut io::stdin().lock()) else { return Outcome::Invalid };
    let Ok(capture) = serde_json::from_slice::<Capture>(&bytes) else { return Outcome::Invalid };
    if !capture.valid() { return Outcome::Invalid; }
    let Some(connection) = descriptor_path().ok()
        .and_then(|path| fs::File::open(path).ok())
        .and_then(|file| serde_json::from_reader::<_, Connection>(file.take(1024)).ok())
        .filter(|connection| {
            [&connection.id, &connection.capability]
                .into_iter().all(|value| Uuid::parse_str(value).is_ok_and(|id| id.to_string() == *value))
        })
    else { return Outcome::SignInRequired };
    match tokio::runtime::Builder::new_current_thread().enable_io().enable_time().build() {
        Ok(runtime) => runtime.block_on(relay(connection, capture)),
        Err(_) => Outcome::Unavailable,
    }
}

pub fn run_host() -> bool {
    let mut args = std::env::args_os();
    let Some(origin) = args.nth(1) else { return false };
    if !origin.to_string_lossy().starts_with("chrome-extension://") {
        return false;
    }
    let status = if origin == ORIGIN { host_status() } else { Outcome::Invalid };
    if let Ok(reply) = serde_json::to_vec(&Reply { status }) {
        let mut output = io::stdout().lock();
        let _ = output.write_all(&(reply.len() as u32).to_le_bytes())
            .and_then(|_| output.write_all(&reply)).and_then(|_| output.flush());
    }
    true
}
