mod app_updates;
mod browser;
mod desktop_actions;
mod desktop_status;
mod invoke_guard;
mod backend_health;
mod host_profile;
mod host_words;
mod mission_windows;
mod quit;
mod surface_windows;
mod sidecar_supervisor;

use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::Manager;
use tauri::Emitter;
use tauri::RunEvent;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_shell::ShellExt;

static HOST_CONTROL_TOKEN: std::sync::OnceLock<String> = std::sync::OnceLock::new();
/// Creation time of the current sidecar generation (replaced on every relaunch).
#[cfg(windows)]
static SIDECAR_CREATION_TIME: Mutex<Option<(u32, u64)>> = Mutex::new(None);

fn host_control_token() -> &'static str {
    HOST_CONTROL_TOKEN.get_or_init(|| {
        use rand::TryRng;
        let mut bytes = [0u8; 32];
        rand::rngs::SysRng.try_fill_bytes(&mut bytes).expect("OS random source unavailable");
        bytes.iter().map(|byte| format!("{byte:02x}")).collect()
    })
}

/// Console utilities must not flash a console above the frameless desktop app.
#[cfg(windows)]
fn windows_command(program: &str) -> std::process::Command {
    use std::os::windows::process::CommandExt;
    let mut command = std::process::Command::new(program);
    command.creation_flags(0x08000000);
    command
}

/// The local server port: 4200 for the installed app, a separate one for dev builds (see host_profile).
fn server_port() -> u16 {
    host_profile::current().server_port
}
const HEALTH_TIMEOUT_SECS: u64 = 30;

/// Check whether a TCP port is currently free (bind succeeds → free).
fn check_port_available(port: u16) -> bool {
    TcpListener::bind(format!("127.0.0.1:{}", port)).is_ok()
}

fn wait_for_port_available(port: u16, timeout: Duration) -> bool {
    let start = Instant::now();
    loop {
        if check_port_available(port) {
            return true;
        }
        if start.elapsed() >= timeout {
            return false;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// A substring that must appear in the sidecar process's command line / image
/// before we are willing to signal a PID. The sidecar is the bundled
/// `specrails-server` binary, always launched with a `--parent-pid=<host pid>`
/// argument (see the spawn site below). Both anchors are checked so a recycled
/// PID belonging to unrelated user software is never killed (BUG-TAURI-02).
const SIDECAR_PROCESS_MARKER: &str = "specrails-server";

#[cfg(any(unix, test))]
fn sidecar_command_matches(command: &str, parent_pid: u32) -> bool {
    command.contains(SIDECAR_PROCESS_MARKER)
        && command.split_whitespace().any(|arg| arg == format!("--parent-pid={parent_pid}"))
}

#[cfg(any(windows, test))]
fn sidecar_tasklist_matches(row: &str, pid: u32) -> bool {
    let mut fields = row.trim().split(',');
    let image = fields.next().unwrap_or_default().trim_matches('"').to_ascii_lowercase();
    let observed_pid = fields.next().unwrap_or_default().trim_matches('"');
    let image_matches = image == "specrails-server.exe"
        || (image.starts_with("specrails-server-") && image.ends_with(".exe"));
    image_matches && observed_pid == pid.to_string()
}

/// Verify that the live process holding `pid` is actually our sidecar before we
/// signal it. The stored PID is captured once at spawn and could, after an early
/// sidecar exit, be recycled by the OS for an unrelated process. We therefore
/// confirm identity from the OS process table (image name / command line) rather
/// than trusting the bare PID. Returns `true` only when the running process is
/// recognisably the sidecar; `false` when it is dead, recycled, or unverifiable.
#[cfg(unix)]
fn pid_is_sidecar(pid: u32) -> bool {
    use std::process::Command;
    // `ps -o command= -p <pid>` prints only the full command line (no header).
    // An empty/failed result means the PID is not alive or not inspectable.
    let cmdline = Command::new("ps")
        .args(["-ww", "-o", "command=", "-p", &pid.to_string()])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    if cmdline.is_empty() {
        return false;
    }
    // Require both anchors, with an exact handshake token: a reused PID for
    // another Specrails instance or a parent-pid prefix must never be signalled.
    sidecar_command_matches(&cmdline, std::process::id())
}

#[cfg(windows)]
fn process_creation_time(pid: u32) -> Option<u64> {
    use windows::Win32::{Foundation::{CloseHandle, FILETIME}, System::Threading::{OpenProcess, GetProcessTimes, PROCESS_QUERY_LIMITED_INFORMATION}};
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut creation = FILETIME::default();
        let mut exit = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        let result = GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user);
        let _ = CloseHandle(handle);
        result.ok()?;
        Some((u64::from(creation.dwHighDateTime) << 32) | u64::from(creation.dwLowDateTime))
    }
}

#[cfg(any(windows, test))]
fn same_process_generation(expected: Option<(u32, u64)>, pid: u32, observed: Option<u64>) -> bool {
    expected.is_some_and(|(expected_pid, created)| expected_pid == pid && observed == Some(created))
}

#[cfg(windows)]
fn pid_is_sidecar(pid: u32) -> bool {
    let expected = SIDECAR_CREATION_TIME.lock().ok().and_then(|created| *created);
    if !same_process_generation(expected, pid, process_creation_time(pid)) { return false; }
    // `tasklist /FI "PID eq <pid>" /FO CSV /NH` yields a CSV row whose first
    // field is the image name. We confirm both that the PID is alive (a row is
    // returned) and that its image name matches the sidecar before tree-killing,
    // so a recycled PID for unrelated software is never force-killed.
    let out = windows_command("tasklist")
        .args(["/FI", &format!("PID eq {}", pid), "/FO", "CSV", "/NH"])
        .output()
        .ok();
    let row = match out {
        Some(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).to_string(),
        _ => return false,
    };
    // No matching task prints an INFO line. A generic `.exe` suffix is not
    // identity evidence: it used to authorize killing any recycled Windows PID.
    sidecar_tasklist_matches(&row, pid) && same_process_generation(expected, pid, process_creation_time(pid))
}

/// Kill a child process — SIGTERM on Unix with SIGKILL fallback, taskkill on Windows.
///
/// Guarded by an identity check (`pid_is_sidecar`) so a stale/recycled PID is
/// never signalled (BUG-TAURI-02): if the process holding the PID is dead or is
/// no longer recognisable as our sidecar, we bail without sending any signal.
#[cfg(unix)]
fn terminate_process(pid: u32) {
    use std::process::Command;
    // Identity gate: never signal a recycled/unrelated PID.
    if !pid_is_sidecar(pid) {
        return;
    }
    // Send SIGTERM first
    let _ = Command::new("kill")
        .args(["-TERM", &pid.to_string()])
        .output();

    // Allow the server's bounded application-process drain (6s), followed by
    // proxy/socket cleanup, before force-killing the sidecar itself.
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        std::thread::sleep(Duration::from_millis(200));
        // Check if still alive by sending signal 0
        let alive = Command::new("kill")
            .args(["-0", &pid.to_string()])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        if !alive {
            break;
        }
        if Instant::now() >= deadline {
            // Re-verify identity before the irrecoverable SIGKILL: between the
            // initial check and now the sidecar could have exited and the PID
            // been recycled. Only force-kill if it is still our process.
            if pid_is_sidecar(pid) {
                let _ = Command::new("kill")
                    .args(["-KILL", &pid.to_string()])
                    .output();
            }
            break;
        }
    }
}

#[cfg(any(windows, test))]
fn shutdown_acknowledged(body: &str, pid: u32) -> bool {
    if body.len() > 1024 { return false; }
    serde_json::from_str::<serde_json::Value>(body).ok().is_some_and(|body| {
        body.get("ok") == Some(&serde_json::Value::Bool(true)) && body.get("pid").and_then(serde_json::Value::as_u64) == Some(u64::from(pid))
    })
}

#[cfg(windows)]
fn terminate_process(pid: u32) {
    if !pid_is_sidecar(pid) { return; }
    // Windows signals cannot drain Node. Ask the owned process over the private
    // host channel, then retain the identity-gated tree kill as a deadline.
    let accepted = reqwest::blocking::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(2)).build().ok()
        .and_then(|client| client.post(format!("http://127.0.0.1:{}/api/host/shutdown", server_port()))
            .header("X-Specrails-Host-Token", host_control_token()).send().ok())
        .filter(|response| response.status() == reqwest::StatusCode::ACCEPTED)
        .and_then(|response| {
            use std::io::Read;
            let mut body = String::new();
            response.take(1025).read_to_string(&mut body).ok().map(|_| body)
        })
        .map(|body| shutdown_acknowledged(&body, pid))
        .unwrap_or(false);
    if !accepted {
        // The server may have started draining before the HTTP acknowledgement
        // was lost. Never turn an uncertain response into an immediate kill.
        eprintln!("[sidecar] Graceful shutdown was not acknowledged; waiting before fallback.");
    }
    let deadline = Instant::now() + Duration::from_secs(12);
    while Instant::now() < deadline {
        if !pid_is_sidecar(pid) { return; }
        std::thread::sleep(Duration::from_millis(150));
    }
    if !pid_is_sidecar(pid) { return; }
    let _ = windows_command("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).output();
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if !pid_is_sidecar(pid) { break; }
        std::thread::sleep(Duration::from_millis(150));
    }
}

/// Shared sidecar lifecycle state, exposed to commands via managed state and
/// cloned into the threads of each sidecar generation.
#[derive(Clone)]
struct SidecarState {
    /// PID of the live generation; `None` once it exited.
    pid: Arc<Mutex<Option<u32>>>,
    /// Set by quit, tray Exit and update restart: exits are planned, never relaunched.
    stopping: Arc<AtomicBool>,
    /// Bounds automatic relaunches (sidecar_supervisor).
    breaker: Arc<Mutex<sidecar_supervisor::RestartBreaker>>,
    /// Held across "check stopping, spawn, record PID" so quit never misses a relaunch.
    spawn_lock: Arc<Mutex<()>>,
    /// What the dialog of a stopped server says, in the language of the app.
    stopped_texts: Arc<Mutex<sidecar_supervisor::StoppedTexts>>,
}

impl SidecarState {
    fn new() -> Self {
        Self {
            pid: Arc::new(Mutex::new(None)),
            stopping: Arc::new(AtomicBool::new(false)),
            breaker: Arc::new(Mutex::new(sidecar_supervisor::RestartBreaker::default())),
            spawn_lock: Arc::new(Mutex::new(())),
            stopped_texts: Arc::default(),
        }
    }

    /// Mark the shutdown as planned, then read the PID once no launch is in flight.
    fn begin_stop(&self) -> Option<u32> {
        self.stopping.store(true, Ordering::SeqCst);
        let _guard = self.spawn_lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        *self.pid.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// Retire only the process generation that exited. Return whether the user
/// should see a disconnection, suppressing planned quit/update teardown.
fn record_sidecar_exit(pid_state: &Mutex<Option<u32>>, stopping: &AtomicBool, exited_pid: u32) -> bool {
    if let Ok(mut current) = pid_state.lock() {
        if *current == Some(exited_pid) {
            *current = None;
            return !stopping.load(Ordering::SeqCst);
        }
    }
    false
}

/// Stable id for the single system-tray / menu-bar item, used to retrieve and
/// relabel the tray at runtime via `set_tray_labels`.
const TRAY_ID: &str = "main-tray";

/// Runtime handle to the live tray icon so the `set_tray_labels` IPC command can
/// rebuild its menu in the user's active UI language without restarting the app.
struct TrayState {
    tray: Mutex<Option<tauri::tray::TrayIcon>>,
}

/// Actions a tray menu item can trigger. Extracted as a pure mapping so the
/// id → action dispatch is unit-testable without a live event loop.
#[derive(Debug, PartialEq, Eq)]
enum TrayAction {
    Open,
    Exit,
    Unknown,
}

/// Pure mapping from a tray menu item id to the action it triggers. The tray's
/// `on_menu_event` closure (which DOES need a live app handle) delegates here so
/// the routing logic itself can be tested headlessly.
fn tray_action_for_id(id: &str) -> TrayAction {
    match id {
        "open" => TrayAction::Open,
        "exit" => TrayAction::Exit,
        _ => TrayAction::Unknown,
    }
}

/// Terminate the sidecar (if still running) using the identity-gated kill
/// primitive. Shared by quitting (`quit::ask_to_quit`) and the
/// `RunEvent::ExitRequested` hook so both reap the sidecar identically.
///
/// Idempotent: `terminate_process` no-ops when the PID is `None` (the
/// `CommandEvent::Terminated` handler nulled it) or when `pid_is_sidecar`
/// rejects a recycled/unrelated PID — so calling this twice (quitting, then the
/// `ExitRequested` fired by `app.exit(0)`) is safe.
fn shutdown_sidecar(state: &SidecarState) {
    if let Some(pid) = state.begin_stop() {
        terminate_process(pid);
    }
}

/// Rebuild the tray menu with new "Open"/"Exit" labels, and keep the words that
/// quitting asks with. Invoked from the client on startup and on every UI-language
/// change so both match the active language. Builds a fresh `Menu` each call (menu
/// item text is not mutated in place) and swaps it onto the live tray via `set_menu`.
#[tauri::command]
fn set_tray_labels(
    app: tauri::AppHandle,
    tray: tauri::State<'_, TrayState>,
    asks: tauri::State<'_, quit::Quit>,
    open: String,
    exit: String,
    quit: quit::QuitWords,
) -> Result<(), String> {
    asks.say(quit);
    let guard = tray.tray.lock().map_err(|e| e.to_string())?;
    let Some(tray_icon) = guard.as_ref() else {
        return Err("tray not initialized".to_string());
    };
    let open_i = MenuItem::with_id(&app, "open", &open, true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let exit_i = MenuItem::with_id(&app, "exit", &exit, true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let menu =
        Menu::with_items(&app, &[&open_i, &exit_i]).map_err(|e| e.to_string())?;
    tray_icon.set_menu(Some(menu)).map_err(|e| e.to_string())?;
    Ok(())
}

/// Keep what quitting says of what is scheduled. The main window sends it each time it changes.
#[tauri::command]
fn set_quit_note(asks: tauri::State<'_, quit::Quit>, title: String, text: String) {
    asks.note(title, text);
}

/// Keep what the dialog of a stopped server says in the language of the app. Invoked together with `set_tray_labels`: once the server is gone it is late to ask.
#[tauri::command]
fn set_server_stopped_texts(sidecar: tauri::State<'_, SidecarState>, texts: sidecar_supervisor::StoppedTexts) -> Result<(), String> {
    *sidecar.stopped_texts.lock().map_err(|e| e.to_string())? = texts;
    Ok(())
}

/// Keep the language of the app, for what the host says by itself before there is any window the next time.
#[tauri::command]
fn set_host_language(app: tauri::AppHandle, language: String) -> Result<(), String> {
    let folder = app.path().app_config_dir().map_err(|e| e.to_string())?;
    host_words::keep_language(&folder, &language).map_err(|e| e.to_string())
}

fn own_words(app: &tauri::AppHandle) -> host_words::HostWords {
    host_words::HostWords::now(app.path().app_config_dir().ok().as_deref())
}

/// Show, unminimize, and focus the main window. Used by the tray "Open" menu
/// item, the tray-icon left click, and the single-instance relaunch callback.
/// `unminimize` runs before `set_focus` so a hidden-then-minimized window is
/// always brought back to the front.
fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

/// Cleanly restart the desktop app after a self-update.
///
/// The naive path — calling plugin-process `relaunch()` from the frontend —
/// races: Tauri's `restart()` exits the host WITHOUT firing `CloseRequested`
/// (so the sidecar is never terminated by us) and relaunches immediately, while
/// the old Node sidecar is still listening on port 4200. The freshly-launched
/// instance then fails its startup port check and the user has to restart a
/// second time. This command closes that race: it terminates the current
/// sidecar (and its process tree), waits until port 4200 is actually free, and
/// only THEN restarts — so the new instance always finds a clean port.
#[tauri::command]
fn restart_app(app: tauri::AppHandle, sidecar: tauri::State<'_, SidecarState>) {
    if sidecar.stopping.swap(true, Ordering::SeqCst) {
        return;
    }
    let pid = sidecar.begin_stop();
    let stopping = Arc::clone(&sidecar.stopping);
    // Run off the command thread so the `invoke` resolves immediately and the UI
    // stays responsive while the (up to several second) teardown happens.
    std::thread::spawn(move || {
        if let Some(pid) = pid {
            terminate_process(pid);
        }
        // The Node server holds the port; it may take a moment to release after
        // SIGTERM/taskkill. Never launch a new host into an occupied port: that
        // previously turned a delayed shutdown into a broken update relaunch.
        if !wait_for_port_available(server_port(), Duration::from_secs(8)) {
            stopping.store(false, Ordering::SeqCst);
            let words = own_words(&app);
            app.dialog()
                .message(words.say("/startDialog/restartDelayed/message", &[("port", &server_port().to_string())]))
                .title(words.say("/startDialog/restartDelayed/title", &[]))
                .blocking_show();
            return;
        }
        app.restart();
    });
}

/// The login-shell PATH is resolved once: a relaunch must not wait for zsh again.
#[cfg(target_os = "macos")]
fn macos_sidecar_path() -> &'static str {
    static PATH: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    PATH.get_or_init(|| {
        let home = dirs_next::home_dir()
            .unwrap_or_else(|| std::path::PathBuf::from("/tmp"));
        let home_s = home.to_string_lossy();

        // zsh login PATH (covers nvm, pyenv, etc. configured in .zshrc)
        let zsh_path = std::process::Command::new("/bin/zsh")
            .args(["-l", "-c", "echo $PATH"])
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_default();

        let prepend = format!(
            "{home}/.local/bin:{home}/.bun/bin:{home}/.cargo/bin:\
             /opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin",
            home = home_s
        );

        let base = if zsh_path.is_empty() {
            "/usr/bin:/bin:/usr/sbin:/sbin".to_string()
        } else {
            zsh_path
        };
        format!("{prepend}:{base}")
    })
}

/// Every way a sidecar launch can fail.
#[derive(Debug)]
enum LaunchError {
    /// The bundled server binary is missing from the app bundle.
    NotFound(String),
    /// The OS refused to start the process.
    Spawn(String),
    /// The app is quitting or restarting: nothing was launched.
    Stopping,
}

impl std::fmt::Display for LaunchError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LaunchError::NotFound(error) => write!(f, "The bundled local server could not be found: {error}. Reinstall Specrails; your saved projects remain on disk."),
            LaunchError::Spawn(error) => write!(f, "The local server could not start: {error}. Your saved projects remain on disk."),
            LaunchError::Stopping => write!(f, "Specrails is shutting down."),
        }
    }
}

impl std::error::Error for LaunchError {}

impl LaunchError {
    /// Why, without the sentence around it, which the dialog says in the language of the app.
    fn cause(&self) -> &str {
        match self {
            LaunchError::NotFound(error) | LaunchError::Spawn(error) => error,
            LaunchError::Stopping => "",
        }
    }
}

/// The sidecar command with its arguments and environment. Rebuilt for every
/// launch so a relaunch gets exactly the contract of the first start: same
/// port, same host-control token, same data home and bundled resources.
fn sidecar_command(app: &tauri::AppHandle) -> Result<tauri_plugin_shell::process::Command, LaunchError> {
    let parent_pid_arg = format!("--parent-pid={}", std::process::id());

    // Resolve the bundled runtimes path from Tauri's resource directory.
    // On macOS: <app>.app/Contents/Resources/runtimes
    // On Windows: <install-dir>/resources/runtimes
    let runtimes_path = app
        .path()
        .resource_dir()
        .ok()
        .map(|p| p.join("runtimes").to_string_lossy().into_owned())
        .unwrap_or_default();

    // Only enter desktop bundled-runtimes mode when a bundled Node binary is
    // actually present (not just a `.gitkeep` placeholder). A build that ships
    // no runtimes (e.g. an architecture without bundled binaries, or a corrupted
    // resource copy) then runs as a normal server: the sidecar's path-resolver /
    // setup-prerequisites fall back to system PATH discovery instead of
    // dead-ending Add Project with a "bundle corrupted" error the user can't fix.
    let runtimes_root = std::path::Path::new(&runtimes_path);
    let has_runtimes = runtimes_root.join("node").join("bin").join("node").exists()
        || runtimes_root.join("node").join("node.exe").exists();

    let sidecar = app
        .shell()
        .sidecar("specrails-server")
        .map_err(|error| LaunchError::NotFound(error.to_string()))?
        .args([&parent_pid_arg])
        // The server reads crash markers and host logs from here for
        // "Report a problem" (server/modules/diagnostics).
        .env("SPECRAILS_HOST_LOG_DIR", host_log_dir().to_string_lossy().into_owned())
        .env("SPECRAILS_HOST_CONTROL_TOKEN", host_control_token())
        // server/dev-ports.ts reads SPECRAILS_DEV_SERVER_PORT before SPECRAILS_PORT;
        // set both so an inherited value can never move the server off our port.
        .env("SPECRAILS_PORT", server_port().to_string())
        .env("SPECRAILS_DEV_SERVER_PORT", server_port().to_string());
    // A dev build keeps its databases, worktrees and tokens apart from the
    // installed app's ~/.specrails (server/util/specrails-home.ts).
    let sidecar = match &host_profile::current().data_home {
        Some(home) => sidecar.env("SPECRAILS_REGISTRY_HOME", home.to_string_lossy().into_owned()),
        None => sidecar,
    };
    let sidecar = if has_runtimes {
        // Bundled node/git win: server/path-resolver.ts prepends the bundled bin
        // dirs ahead of the macOS login-shell PATH set below, so a system
        // homebrew/nvm node or git can never shadow the bundled runtimes.
        sidecar
            .env("SPECRAILS_IS_DESKTOP", "1")
            .env("SPECRAILS_BUNDLED_RUNTIMES_PATH", &runtimes_path)
    } else {
        sidecar
    };

    // Resolve the bundled specrails-core path from Tauri's resource directory
    // (mirrors the runtimes resolution above). The bundled Core is the one
    // Desktop starts for agent sessions and verification, offline (no
    // `npx specrails-core` network round-trip).
    //   On macOS:   <app>.app/Contents/Resources/core
    //   On Windows: <install-dir>/resources/core
    let core_path = app
        .path()
        .resource_dir()
        .ok()
        .map(|p| p.join("core").to_string_lossy().into_owned())
        .unwrap_or_default();

    // EXISTENCE-GATE the bundled core exactly like the runtimes: only export
    // SPECRAILS_BUNDLED_CORE_PATH when the compiled CLI actually exists on disk
    // (not just a `.gitkeep` placeholder). When absent, the env is never set so
    // server/bundled-core.ts returns null and Desktop uses a managed or
    // installed Core instead — never dead-ending.
    // The dispatcher is `dist/cli.js` since Core 7 and `dist/installer/cli.js` before.
    let core_root = std::path::Path::new(&core_path);
    let has_core = core_root.join("dist").join("cli.js").exists()
        || core_root
            .join("dist")
            .join("installer")
            .join("cli.js")
            .exists();
    let sidecar = if has_core {
        sidecar.env("SPECRAILS_BUNDLED_CORE_PATH", &core_path)
    } else {
        sidecar
    };

    // Resolve the bundled user-guide docs path from Tauri's resource
    // directory (mirrors the bundled-core block above). The Documentation
    // panel serves these language-aware Markdown files; server/docs-router.ts
    // reads SPECRAILS_BUNDLED_DOCS_PATH (expecting a `guide/` subdir).
    // The docs are declared as `../docs/guide/**/*` in tauri.conf.json, so
    // Tauri places them under `<resource_dir>/_up_/docs/guide` (the `_up_`
    // segment is how Tauri preserves a parent-relative resource path). We
    // try that layout first, then a plain `<resource_dir>/docs` fallback.
    //   On macOS:   <app>.app/Contents/Resources/_up_/docs
    //   On Windows: <install-dir>/resources/_up_/docs
    let resource_dir = app.path().resource_dir().ok();
    let docs_path = resource_dir.as_ref().and_then(|rd| {
        let up = rd.join("_up_").join("docs");
        if up.join("guide").is_dir() {
            return Some(up.to_string_lossy().into_owned());
        }
        let plain = rd.join("docs");
        if plain.join("guide").is_dir() {
            return Some(plain.to_string_lossy().into_owned());
        }
        None
    });
    let sidecar = if let Some(ref docs_path) = docs_path {
        sidecar.env("SPECRAILS_BUNDLED_DOCS_PATH", docs_path)
    } else {
        sidecar
    };

    // Resolve the bundled specrails-mcp stdio bridge from Tauri's resource
    // directory (mirrors the blocks above). Without this env the sidecar's
    // resolveBridgeScript() falls back to a repo-relative climb
    // (src-tauri/binaries/specrails-mcp.js) that only exists in dev — in the
    // packaged .app it returns null, so the in-app agent chat spawns WITHOUT
    // --mcp-config and can't see any specrails_* tools. The bridge JS is
    // declared as `binaries/specrails-mcp.js` in tauri.conf.json.
    //   On macOS:   <app>.app/Contents/Resources/binaries/specrails-mcp.js
    //   On Windows: <install-dir>/resources/binaries/specrails-mcp.js
    let mcp_bridge_path = app
        .path()
        .resource_dir()
        .ok()
        .map(|p| {
            p.join("binaries")
                .join("specrails-mcp.js")
                .to_string_lossy()
                .into_owned()
        })
        .unwrap_or_default();

    // EXISTENCE-GATE exactly like the bundled core: only export the
    // env when the bridge JS actually exists on disk, so a build that somehow
    // shipped without it falls back to the relative climb rather than pointing
    // the server at a non-existent file.
    let sidecar = if std::path::Path::new(&mcp_bridge_path).exists() {
        sidecar.env("SPECRAILS_BUNDLED_MCP_BRIDGE_PATH", &mcp_bridge_path)
    } else {
        sidecar
    };

    // Same story for the bundled local agent runner (`local-runner/`,
    // declared as `binaries/specrails-local-runner.js`): without this env
    // the sidecar's resolveLocalRunnerScript() climbs relative to
    // __dirname, which only resolves in dev — in the packaged app it
    // returns null and every local-engine turn spawns node against a
    // non-existent script (observed on Windows: the mission composer
    // offers the engine, then the turn dies with a Node error).
    //   On macOS:   <app>.app/Contents/Resources/binaries/specrails-local-runner.js
    //   On Windows: <install-dir>/resources/binaries/specrails-local-runner.js
    let local_runner_path = app
        .path()
        .resource_dir()
        .ok()
        .map(|p| {
            p.join("binaries")
                .join("specrails-local-runner.js")
                .to_string_lossy()
                .into_owned()
        })
        .unwrap_or_default();

    // Existence-gated like the bridge above: a build without the runner
    // falls back to the relative climb instead of a dead path.
    let sidecar = if std::path::Path::new(&local_runner_path).exists() {
        sidecar.env("SPECRAILS_BUNDLED_LOCAL_RUNNER_PATH", &local_runner_path)
    } else {
        sidecar
    };

    // On macOS, GUI apps launched from Finder/Dock inherit a minimal PATH
    // from launchd that omits user tool dirs (homebrew, cargo, bun,
    // ~/.local/bin). We rebuild PATH from a zsh login shell and prepend
    // well-known locations so tools like `claude` are found.
    //
    // On Windows and Linux, GUI apps inherit the user's PATH correctly
    // from Explorer / the desktop environment, so we do NOT override —
    // any override here would be POSIX-only garbage and hide real tools.
    #[cfg(target_os = "macos")]
    let sidecar = sidecar.env("PATH", macos_sidecar_path());

    Ok(sidecar)
}

/// Host log folder (`sidecar.log`, `desktop.log` and `crashes/`). The sidecar
/// receives it as `SPECRAILS_HOST_LOG_DIR` so "Report a problem" can read it.
fn host_log_dir() -> std::path::PathBuf {
    dirs_next::home_dir()
        .unwrap_or_else(|| std::path::PathBuf::from("/tmp"))
        .join("Library/Logs")
        .join(host_profile::current().log_dir)
}

/// Host lifecycle events (launches, exits, relaunches, breaker decisions).
fn desktop_log(line: &str) {
    sidecar_supervisor::append_log(&host_log_dir().join("desktop.log"), line);
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct BackendRestarting {
    attempt: usize,
    max_restarts: usize,
    exit: String,
}

/// Sleep for `delay` unless the app starts quitting meanwhile (returns false then).
fn sleep_unless_stopping(delay: Duration, stopping: &AtomicBool) -> bool {
    let deadline = Instant::now() + delay;
    while Instant::now() < deadline {
        if stopping.load(Ordering::SeqCst) { return false; }
        std::thread::sleep(Duration::from_millis(100).min(deadline.saturating_duration_since(Instant::now())));
    }
    !stopping.load(Ordering::SeqCst)
}

/// Start one sidecar generation: spawn it, record its PID and start the
/// threads that drain its output and watch its readiness. Used for the first
/// start, for automatic relaunches and for "Try again".
fn launch_sidecar(app: &tauri::AppHandle, state: &SidecarState) -> Result<u32, LaunchError> {
    use sidecar_supervisor::{rotate_log, MAX_LOG_BYTES};
    let command = sidecar_command(app)?;
    let log_dir = host_log_dir();
    let _ = std::fs::create_dir_all(&log_dir);
    let log_path = log_dir.join("sidecar.log");
    rotate_log(&log_path, MAX_LOG_BYTES);
    rotate_log(&log_dir.join("desktop.log"), MAX_LOG_BYTES);

    // Quit/restart set `stopping` and then take this lock, so a relaunch can
    // never start a server that the quit path has already decided not to stop.
    let guard = state.spawn_lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if state.stopping.load(Ordering::SeqCst) {
        return Err(LaunchError::Stopping);
    }
    let (mut rx, child) = command.spawn().map_err(|error| LaunchError::Spawn(error.to_string()))?;
    let pid = child.pid();
    #[cfg(windows)]
    if let Ok(mut created) = SIDECAR_CREATION_TIME.lock() {
        *created = process_creation_time(pid).map(|created| (pid, created));
    }
    *state.pid.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(pid);
    drop(guard);
    desktop_log(&format!("[sidecar] started pid {pid} on port {}", server_port()));

    let spawned_at = Instant::now();
    let ready = Arc::new(AtomicBool::new(false));

    // Drain sidecar stdout/stderr (a full pipe would block the server) into
    // sidecar.log, keep the last stderr lines for a crash marker, and hand an
    // unexpected exit to the supervisor.
    {
        let state = state.clone();
        let app = app.clone();
        let ready = Arc::clone(&ready);
        std::thread::spawn(move || {
            use std::io::Write;
            use tauri_plugin_shell::process::CommandEvent;
            let mut log = std::fs::OpenOptions::new().create(true).append(true).open(&log_path).ok();
            let mut tail = sidecar_supervisor::StderrTail::default();
            while let Some(event) = rx.blocking_recv() {
                let mut exit = None;
                let line = match event {
                    CommandEvent::Stdout(bytes) => format!("[OUT] {}", String::from_utf8_lossy(&bytes)),
                    CommandEvent::Stderr(bytes) => {
                        let text = String::from_utf8_lossy(&bytes).into_owned();
                        tail.push(&text);
                        format!("[ERR] {text}")
                    }
                    CommandEvent::Error(error) => format!("[TAURI_ERR] {error}"),
                    CommandEvent::Terminated(status) => {
                        // Forget the PID: the sidecar is gone and its PID may
                        // be reassigned by the OS to unrelated software.
                        if record_sidecar_exit(&state.pid, &state.stopping, pid) {
                            exit = Some((status.code, status.signal));
                        }
                        format!("[EXIT] code={:?} signal={:?}", status.code, status.signal)
                    }
                    _ => continue,
                };
                if let Some(file) = log.as_mut() {
                    let stamp = sidecar_supervisor::rfc3339(std::time::SystemTime::now());
                    let _ = writeln!(file, "{stamp} {}", line.trim_end());
                }
                if let Some((exit_code, signal)) = exit {
                    drop(log.take());
                    recover_from_exit(&app, &state, sidecar_supervisor::ExitFacts {
                        pid,
                        exit_code,
                        signal,
                        uptime: spawned_at.elapsed(),
                        was_ready: ready.load(Ordering::SeqCst),
                        stderr_tail: tail.snapshot(),
                    });
                    break;
                }
            }
        });
    }

    // --- Readiness monitor (runs off the UI thread) ---
    // Cold starts can take longer than 30s while migrations/recovery run.
    // A timeout is not proof of process failure: keep monitoring and let
    // the frontend retry authentication rather than killing a healthy
    // slow-starting server and presenting an apparently empty registry.
    {
        let app = app.clone();
        let state = state.clone();
        let health_url = format!("http://127.0.0.1:{}/api/health", server_port());
        std::thread::spawn(move || {
            use backend_health::{wait_for_backend, BackendReadiness};
            let mut reported_delay = false;
            loop {
                let readiness = wait_for_backend(
                    &health_url,
                    Duration::from_secs(HEALTH_TIMEOUT_SECS),
                    || !state.stopping.load(Ordering::SeqCst)
                        && state.pid.lock().map(|current| *current == Some(pid)).unwrap_or(false),
                );
                match readiness {
                    BackendReadiness::Ready => {
                        ready.store(true, Ordering::SeqCst);
                        desktop_log(&format!("[sidecar] pid {pid} ready after {} ms", spawned_at.elapsed().as_millis()));
                        let _ = app.emit("specrails:backend-ready", ());
                        break;
                    }
                    BackendReadiness::Stopped => break,
                    BackendReadiness::TimedOut => {
                        if !reported_delay {
                            reported_delay = true;
                            desktop_log("[sidecar] Backend readiness is delayed; keeping the sidecar alive and retrying health.");
                            let _ = app.emit("specrails:backend-starting", ());
                        }
                    }
                }
            }
        });
    }
    Ok(pid)
}

/// An unexpected exit: leave a crash marker, then relaunch within the breaker
/// budget or stop and ask the person.
fn recover_from_exit(app: &tauri::AppHandle, state: &SidecarState, facts: sidecar_supervisor::ExitFacts) {
    use sidecar_supervisor::{crash_dir, describe_exit, write_marker, CrashMarker, RestartDecision, MAX_RESTARTS};
    let exit = describe_exit(facts.exit_code, facts.signal);
    let uptime_ms = facts.uptime.as_millis();
    let decision = state
        .breaker
        .lock()
        .map(|mut breaker| breaker.register(Instant::now()))
        .unwrap_or(RestartDecision::GiveUp { recent: MAX_RESTARTS });
    let mut marker = CrashMarker::new(facts, decision, std::time::SystemTime::now());
    let markers = crash_dir(&host_log_dir());
    let save = |marker: &CrashMarker| {
        if let Err(error) = write_marker(&markers, marker) {
            desktop_log(&format!("[sidecar] could not write crash marker: {error}"));
        }
    };
    desktop_log(&format!("[sidecar] pid {} stopped unexpectedly ({exit}) after {uptime_ms} ms; decision: {decision:?}", marker.pid));
    match decision {
        RestartDecision::GiveUp { .. } => {
            save(&marker);
            report_server_stopped(app, state, &marker);
        }
        RestartDecision::Restart { attempt, delay } => {
            // Written before the relaunch so the new server can explain it.
            save(&marker);
            let _ = app.emit("specrails:backend-restarting", BackendRestarting { attempt, max_restarts: MAX_RESTARTS, exit: exit.clone() });
            if !sleep_unless_stopping(delay, &state.stopping) {
                return;
            }
            // A crashed process releases the port at once; a wedged one may
            // still hold it for a moment. Never start into an occupied port.
            let failure = if !wait_for_port_available(server_port(), Duration::from_secs(10)) {
                Some(format!("port {} is still in use", server_port()))
            } else {
                match launch_sidecar(app, state) {
                    Ok(pid) => {
                        desktop_log(&format!("[sidecar] relaunched as pid {pid} (attempt {attempt} of {MAX_RESTARTS})"));
                        None
                    }
                    Err(LaunchError::Stopping) => return,
                    Err(error) => Some(error.to_string()),
                }
            };
            if let Some(failure) = failure {
                desktop_log(&format!("[sidecar] relaunch failed: {failure}"));
                marker.mark_stopped();
                save(&marker);
                report_server_stopped(app, state, &marker);
            }
        }
    }
}

/// The breaker tripped (or a relaunch failed): tell every window and show the
/// native dialog with a fresh "Try again".
fn report_server_stopped(app: &tauri::AppHandle, state: &SidecarState, marker: &sidecar_supervisor::CrashMarker) {
    use tauri_plugin_dialog::MessageDialogButtons;
    if state.stopping.load(Ordering::SeqCst) {
        return;
    }
    let texts = state.stopped_texts.lock().map(|texts| texts.clone()).unwrap_or_default();
    let detail = texts.message(marker.exit_code, marker.signal, &host_log_dir());
    let _ = app.emit("specrails:backend-unavailable", &detail);
    let retry_app = app.clone();
    let retry_state = state.clone();
    app.dialog()
        .message(detail)
        .title(&texts.title)
        .buttons(MessageDialogButtons::OkCancelCustom(texts.retry.clone(), texts.close.clone()))
        .show(move |try_again| {
            if !try_again || retry_state.stopping.load(Ordering::SeqCst) {
                return;
            }
            if let Ok(mut breaker) = retry_state.breaker.lock() {
                breaker.reset();
            }
            desktop_log("[sidecar] relaunch requested from the stopped-server dialog");
            // The dialog callback may run on the UI thread; launching waits for the port.
            std::thread::spawn(move || {
                let result = if wait_for_port_available(server_port(), Duration::from_secs(10)) {
                    launch_sidecar(&retry_app, &retry_state).map(|_| ())
                } else {
                    Err(LaunchError::Spawn(format!("port {} is still in use", server_port())))
                };
                match result {
                    Ok(()) | Err(LaunchError::Stopping) => {}
                    Err(error) => {
                        desktop_log(&format!("[sidecar] manual relaunch failed: {error}"));
                        let message = texts.failed(error.cause(), &host_log_dir());
                        let _ = retry_app.emit("specrails:backend-unavailable", &message);
                        retry_app.dialog().message(message).title(&texts.title).show(|_| {});
                    }
                }
            });
        });
}

pub fn run() {
    // Shared, captured by `move` into the setup closure; exposed to commands via
    // SidecarState. The window-close handler no longer needs the PID (close now
    // hides to tray); sidecar termination runs when the person quits (quit.rs) and
    // in the `RunEvent::ExitRequested` hook, which read SidecarState.
    let sidecar_state = SidecarState::new();

    tauri::Builder::default()
        // Single-instance MUST be registered FIRST so a second launch focuses the
        // existing window before any sidecar can spawn — never contending port 4200.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .manage(desktop_status::DesktopStatus::default())
        .manage(quit::Quit::default())
        .invoke_handler(|invoke| invoke_guard::dispatch(invoke, tauri::generate_handler![
            restart_app,
            set_tray_labels,
            set_server_stopped_texts,
            set_quit_note,
            set_host_language,
            app_updates::check_app_update,
            desktop_actions::desktop_reveal_path,
            desktop_actions::desktop_save_text,
            desktop_actions::desktop_save_bytes,
            desktop_actions::desktop_notify,
            desktop_actions::desktop_set_badge,
            desktop_actions::desktop_focus_state,
            desktop_status::desktop_system_status,
            desktop_status::desktop_set_awake,
            surface_windows::surface_window_open,
            surface_windows::surface_window_prewarm,
            surface_windows::surface_window_spare_ready,
            surface_windows::surface_window_result,
            surface_windows::surface_window_toast,
            mission_windows::mission_windows_supported,
            mission_windows::mission_windows_list,
            mission_windows::mission_window_current,
            mission_windows::mission_window_detach,
            mission_windows::mission_window_ready,
            mission_windows::mission_window_attach,
            mission_windows::mission_window_ack,
            mission_windows::mission_window_cancel,
            mission_windows::mission_window_focus,
            mission_windows::mission_window_discard,
            browser::browser_supported,
            browser::browser_open,
            browser::browser_navigate,
            browser::browser_back,
            browser::browser_forward,
            browser::browser_reload,
            browser::browser_set_bounds,
            browser::browser_show,
            browser::browser_hide,
            browser::browser_close,
            browser::browser_devtools,
            browser::browser_zoom,
            browser::browser_capture_supported,
            browser::browser_set_select_mode,
            browser::browser_selection,
            browser::browser_capture
        ]))
        .setup(move |app| {
            let app_handle = app.handle().clone();

            // Expose the sidecar PID to the `restart_app` command, to quitting, and
            // to the `RunEvent::ExitRequested` hook.
            app.manage(sidecar_state.clone());

            // --- Port conflict check (with a grace window) ---
            // Run this BEFORE showing/maximizing the window so a conflict bails
            // out cleanly. During a self-update relaunch (or a quick quit→reopen)
            // the previous sidecar may still be releasing port 4200 for a second
            // or two; retry for a grace window instead of an immediate fatal
            // failure that would force the user to restart a second time.
            if !wait_for_port_available(server_port(), Duration::from_secs(10)) {
                let (words, port) = (own_words(&app_handle), server_port().to_string());
                let message = if host_profile::current().dev { "/startDialog/portTaken/development" } else { "/startDialog/portTaken/message" };
                app_handle
                    .dialog()
                    .message(words.say(message, &[("port", &port)]))
                    .title(words.say("/startDialog/portTaken/title", &[("port", &port)]))
                    .blocking_show();
                std::process::exit(1);
            }

            // --- Force the main window to open maximized ---
            // tauri.conf.json sets `maximized: true`, but macOS's window-state
            // restoration can override that on subsequent launches. This explicit
            // call guarantees the window fills the screen every time.
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.maximize();
            }

            // --- System tray / menu-bar item ---
            // Built BEFORE the sidecar spawn so the tray is present at launch
            // independent of the server. Labels default to English; the client
            // pushes the active-language labels via `set_tray_labels` on startup
            // and on every language change. The icon comes from the configured
            // bundle icon (tauri.conf.json `bundle.icon`) — no separate tray asset.
            // We deliberately do NOT set ActivationPolicy::Accessory, so macOS
            // keeps the regular Dock presence.
            let open_i = MenuItem::with_id(app, "open", "Open", true, None::<&str>)?;
            let exit_i = MenuItem::with_id(app, "exit", "Exit", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&open_i, &exit_i])?;
            // macOS: a monochrome TEMPLATE icon (black + alpha) so the menu bar
            // tints it white/dark like native items. Other platforms keep the
            // colored app icon (a white glyph would vanish on light taskbars).
            #[cfg(target_os = "macos")]
            let tray_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-icon.png"))
                .expect("bundled tray-icon.png must decode");
            #[cfg(not(target_os = "macos"))]
            let tray_icon = app.default_window_icon().unwrap().clone();
            let tray = TrayIconBuilder::with_id(TRAY_ID)
                .icon(tray_icon)
                .icon_as_template(cfg!(target_os = "macos"))
                .menu(&tray_menu)
                .tooltip("Specrails")
                .on_menu_event(|app, event| match tray_action_for_id(event.id.as_ref()) {
                    TrayAction::Open => show_main_window(app),
                    TrayAction::Exit => quit::ask_to_quit(app),
                    TrayAction::Unknown => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                })
                .build(app)?;
            app.manage(TrayState {
                tray: Mutex::new(Some(tray)),
            });
            #[cfg(target_os = "macos")]
            quit::mac::hear_requests_to_quit(&app_handle);

            // --- Spawn sidecar ---
            // Later generations are relaunched by the supervisor (recover_from_exit).
            let state = app.state::<SidecarState>().inner().clone();
            if let Err(error) = launch_sidecar(&app_handle, &state) {
                if !matches!(error, LaunchError::Stopping) {
                    desktop_log(&format!("[sidecar] first launch failed: {error}"));
                    let words = own_words(&app_handle);
                    app_handle.dialog()
                        .message(words.say("/stoppedDialog/failed", &[("logs", &host_log_dir().display().to_string()), ("error", error.cause())]))
                        .title(words.say("/startDialog/notStarted/title", &[]))
                        .blocking_show();
                }
                return Err(Box::new(error));
            }

            Ok(())
        })
        // Main closes to tray; missions reintegrate after restoration ACK;
        // browser popup windows actually close and release their owner slot.
        .on_window_event(|window, event| {
            mission_windows::handle_window_event(window, event);
            surface_windows::handle_window_event(window, event);
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app_handle, event| {
            // `app.exit` (a person who quits, an update restart) reaps the sidecar
            // here. Idempotent via `shutdown_sidecar` + the identity gate. A Mac that
            // logs out, restarts or shuts down does not come through here: the app
            // ends at once, and the sidecar when it finds that its parent is gone.
            if let RunEvent::ExitRequested { .. } = event {
                let state = app_handle.state::<SidecarState>();
                shutdown_sidecar(&state);
            }
            // macOS Dock click on the ALREADY-RUNNING app. Closing the window
            // only hides it, so without this the app is reachable exclusively
            // from the menu-bar item — single-instance never fires because no
            // second process is launched. Only act when macOS reports no
            // visible window, so clicking the Dock icon of a visible app keeps
            // its current focus/window state untouched.
            #[cfg(target_os = "macos")]
            if let RunEvent::Reopen {
                has_visible_windows, ..
            } = event
            {
                if !has_visible_windows {
                    show_main_window(app_handle);
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_shutdown_ack_requires_exact_process_identity() {
        assert!(shutdown_acknowledged(r#"{"ok":true,"pid":42}"#, 42));
        for body in [r#"{"ok":true,"pid":43}"#, r#"{"ok":false,"pid":42}"#, r#"{"ok":true}"#, "<html>unrelated server</html>"] {
            assert!(!shutdown_acknowledged(body, 42));
        }
        assert!(!shutdown_acknowledged(&" ".repeat(1025), 42));
    }

    #[test]
    fn host_secret_is_stable_for_this_generation_and_header_safe() {
        let value = host_control_token();
        assert_eq!(value.len(), 64);
        assert!(value.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_eq!(value, host_control_token());
    }

    #[test]
    fn same_image_and_recycled_pid_are_not_the_spawned_process_generation() {
        assert!(same_process_generation(Some((42, 100)), 42, Some(100)));
        assert!(!same_process_generation(Some((42, 100)), 42, Some(101)));
        assert!(!same_process_generation(Some((42, 100)), 43, Some(100)));
        assert!(!same_process_generation(None, 42, Some(100)));
        assert!(!same_process_generation(Some((42, 100)), 42, None));
    }


    #[test]
    fn sidecar_identity_requires_its_image_and_exact_parent_handshake() {
        assert!(sidecar_command_matches("/Applications/Specrails.app/specrails-server --parent-pid=123", 123));
        for command in [
            "/Applications/Specrails.app/specrails-server --parent-pid=1234",
            "/Applications/Specrails.app/specrails-server --parent-pid=456",
            "/usr/bin/unrelated --parent-pid=123",
            "/Applications/Specrails.app/specrails-server",
        ] {
            assert!(!sidecar_command_matches(command, 123), "{command}");
        }
    }

    #[test]
    fn windows_identity_never_accepts_an_arbitrary_executable_or_pid_prefix() {
        assert!(sidecar_tasklist_matches(r#""specrails-server.exe","123","Console","1","10 K""#, 123));
        assert!(sidecar_tasklist_matches(r#""specrails-server-x86_64-pc-windows-msvc.exe","123","Console""#, 123));
        for row in [
            r#""notepad.exe","123","Console""#,
            r#""not-specrails-server.exe","123","Console""#,
            r#""specrails-server.exe","1234","Console""#,
            "INFO: No tasks are running which match the specified criteria.",
        ] {
            assert!(!sidecar_tasklist_matches(row, 123), "{row}");
        }
    }

    #[test]
    fn port_release_wait_refuses_an_occupied_port_and_accepts_it_after_release() {
        // An ephemeral test socket only; never bind or stop the user's server.
        let listener = TcpListener::bind("127.0.0.1:0").expect("test socket");
        let port = listener.local_addr().unwrap().port();
        assert!(!wait_for_port_available(port, Duration::ZERO));
        drop(listener);
        assert!(wait_for_port_available(port, Duration::from_millis(100)));
    }

    #[test]
    fn unexpected_sidecar_exit_is_reported_once_and_clears_its_pid() {
        let current = Mutex::new(Some(42));
        let stopping = AtomicBool::new(false);
        assert!(record_sidecar_exit(&current, &stopping, 42));
        assert_eq!(*current.lock().unwrap(), None);
        assert!(!record_sidecar_exit(&current, &stopping, 42));
    }

    #[test]
    fn update_shutdown_and_old_process_events_do_not_report_false_disconnections() {
        let current = Mutex::new(Some(42));
        let stopping = AtomicBool::new(true);
        assert!(!record_sidecar_exit(&current, &stopping, 42));
        assert_eq!(*current.lock().unwrap(), None);

        *current.lock().unwrap() = Some(43);
        stopping.store(false, Ordering::SeqCst);
        assert!(!record_sidecar_exit(&current, &stopping, 42));
        assert_eq!(*current.lock().unwrap(), Some(43));
    }

    // BUG-TAURI-02: the identity gate must REFUSE to recognise the current test
    // process as the sidecar — its command line is the test binary, not
    // `specrails-server`, and `--parent-pid=<this pid>` is never one of its args.
    // This proves a stale/recycled PID belonging to unrelated software (here, the
    // test harness itself) is never treated as the sidecar, so `terminate_process`
    // would short-circuit and never signal it.
    #[test]
    fn current_process_is_not_recognised_as_sidecar() {
        let me = std::process::id();
        assert!(
            !pid_is_sidecar(me),
            "the test process must not be mistaken for the specrails-server sidecar"
        );
    }

    // BUG-TAURI-02: a process that has already exited must read as "not the
    // sidecar" so a later kill is suppressed. We spawn a trivial child, wait for
    // it to die, then assert the gate rejects its (now-reusable) PID.
    #[cfg(unix)]
    #[test]
    fn exited_process_pid_is_not_recognised_as_sidecar() {
        use std::process::Command;
        let mut child = Command::new("true")
            .spawn()
            .expect("failed to spawn `true`");
        let pid = child.id();
        let _ = child.wait();
        // The PID is now dead (or possibly recycled by unrelated software);
        // either way it is NOT our sidecar, so the gate must return false.
        assert!(
            !pid_is_sidecar(pid),
            "an exited/recycled PID must not be recognised as the sidecar"
        );
    }

    // BUG-TAURI-02: an out-of-range / never-allocated PID must read as not the
    // sidecar (no process table entry → no signal).
    #[cfg(unix)]
    #[test]
    fn nonexistent_pid_is_not_recognised_as_sidecar() {
        // u32::MAX is well above any real PID on supported platforms.
        assert!(!pid_is_sidecar(u32::MAX));
    }

    // BUG-TAURI-02: `terminate_process` must be a no-op for a PID that is not the
    // sidecar. We can't observe "no signal sent" directly, but we CAN assert it
    // returns promptly (the identity gate short-circuits before the up-to-5s
    // SIGTERM→SIGKILL grace loop). A non-sidecar PID that fell through to the loop
    // would block far longer than this bound.
    #[cfg(unix)]
    #[test]
    fn terminate_process_short_circuits_for_non_sidecar() {
        let start = Instant::now();
        // Our own PID is alive but is not the sidecar → must short-circuit.
        terminate_process(std::process::id());
        assert!(
            start.elapsed() < Duration::from_secs(1),
            "terminate_process must short-circuit (no kill) for a non-sidecar PID"
        );
    }

    // Tray menu dispatch: the pure id → action mapping the live `on_menu_event`
    // closure delegates to. "open"/"exit" map to their actions; anything else is
    // Unknown (a no-op in the closure) so an unexpected menu id never quits.
    #[test]
    fn tray_action_maps_known_ids() {
        assert_eq!(tray_action_for_id("open"), TrayAction::Open);
        assert_eq!(tray_action_for_id("exit"), TrayAction::Exit);
        assert_eq!(tray_action_for_id("something-else"), TrayAction::Unknown);
        assert_eq!(tray_action_for_id(""), TrayAction::Unknown);
    }

    // `shutdown_sidecar` must be a no-op when no sidecar PID is recorded (the
    // `CommandEvent::Terminated` handler nulls it on exit). This guards the
    // double-fire path: tray "Exit" calls it, then `app.exit(0)` fires
    // `RunEvent::ExitRequested` which calls it again — the second call must not
    // signal anything. We assert it returns promptly with a None pid.
    #[test]
    fn shutdown_sidecar_is_noop_when_pid_is_none() {
        let state = SidecarState::new();
        let start = Instant::now();
        shutdown_sidecar(&state);
        assert!(
            start.elapsed() < Duration::from_secs(1),
            "shutdown_sidecar must return immediately when no PID is recorded"
        );
        // The PID stays None — nothing was spawned or signalled.
        assert!(state.pid.lock().unwrap().is_none());
        assert!(state.stopping.load(Ordering::SeqCst));
    }

    // `shutdown_sidecar` with a non-sidecar PID (our own, which is alive but not
    // the sidecar) must short-circuit via the identity gate, exactly like
    // `terminate_process_short_circuits_for_non_sidecar`. This proves the
    // Exit/ExitRequested paths inherit the BUG-TAURI-02 guard.
    #[cfg(unix)]
    #[test]
    fn shutdown_sidecar_short_circuits_for_non_sidecar_pid() {
        let state = SidecarState::new();
        *state.pid.lock().unwrap() = Some(std::process::id());
        let start = Instant::now();
        shutdown_sidecar(&state);
        assert!(
            start.elapsed() < Duration::from_secs(1),
            "shutdown_sidecar must short-circuit (no kill) for a non-sidecar PID"
        );
    }
}
