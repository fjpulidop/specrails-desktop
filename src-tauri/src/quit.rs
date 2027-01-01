//! Quitting asks first while work is running, and says what it would stop. Every way in which a person quits comes here:
//! the Exit of the tray, and on a Mac also the Quit of the app's menu and that of the Dock. An update restart never asks, and
//! the system that logs out, restarts or shuts down is never held.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// The question in the language of the window, which sends it with the labels of the tray. `{{count}}` and `{{what}}` are
/// put here: only whoever quits knows how much is running.
#[derive(Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuitWords {
    title: String,
    stops: String,
    /// Of one, and of any other number.
    missions: [String; 2],
    runs: [String; 2],
    go_on: String,
    cancel: String,
    exit: String,
}

impl Default for QuitWords {
    fn default() -> Self {
        let both = |one: &str, other: &str| [one.to_string(), other.to_string()];
        Self {
            title: "Work is still running".into(),
            stops: "Quitting now stops {{what}}.".into(),
            missions: both("{{count}} mission turn", "{{count}} mission turns"),
            runs: both("{{count}} Spec being built", "{{count}} Specs being built"),
            go_on: "The Specs go on when you open Specrails again.".into(),
            cancel: "Cancel".into(),
            exit: "Exit".into(),
        }
    }
}

/// What would not start with the app closed, in the language of the window, which keeps it current: `title` is the question when nothing else runs.
#[derive(Clone, Default)]
struct Scheduled {
    title: String,
    text: String,
}

/// What the app keeps to ask with.
#[derive(Default)]
pub struct Quit {
    words: Mutex<QuitWords>,
    scheduled: Mutex<Scheduled>,
    /// Asking, or on its way out: whoever quits again meanwhile adds nothing.
    busy: AtomicBool,
}

impl Quit {
    pub fn say(&self, words: QuitWords) {
        *self.words.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = words;
    }

    /// An empty `text`: nothing is scheduled.
    pub fn note(&self, title: String, text: String) {
        *self.scheduled.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Scheduled { title, text };
    }
}

/// `GET /api/continuity/active-work`: what the update restart asks too.
#[derive(Debug, PartialEq, Eq, serde::Deserialize)]
struct ActiveWork {
    missions: u64,
    runs: u64,
}

/// What runs on the server of this app. `None` when it does not say it in time: nobody waits to quit for a server that is gone.
fn active_work(port: u16, within: Duration) -> Option<ActiveWork> {
    let until = Instant::now() + within;
    let client = reqwest::blocking::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).build().ok()?;
    let read = |route: &str, token: &str| {
        let left = until.saturating_duration_since(Instant::now());
        client.get(format!("http://127.0.0.1:{port}/api/{route}")).header("X-Desktop-Token", token).timeout(left).send().ok()?.error_for_status().ok()?.text().ok()
    };
    let token: serde_json::Value = serde_json::from_str(&read("token", "")?).ok()?;
    serde_json::from_str(&read("continuity/active-work", token["token"].as_str()?)?).ok()
}

/// The title and what quitting now would do, a sentence on each line. `None` when nothing runs and nothing is scheduled.
fn what_quitting_does(words: &QuitWords, work: &ActiveWork, scheduled: &Scheduled) -> Option<(String, String)> {
    let said = |[one, other]: &[String; 2], count: u64| (count > 0).then(|| if count == 1 { one } else { other }.replace("{{count}}", &count.to_string()));
    let what: Vec<String> = [said(&words.missions, work.missions), said(&words.runs, work.runs)].into_iter().flatten().collect();
    if what.is_empty() && scheduled.text.is_empty() { return None; }
    let title = if what.is_empty() { &scheduled.title } else { &words.title };
    let mut sentences = Vec::new();
    if !what.is_empty() { sentences.push(words.stops.replace("{{what}}", &what.join(" · "))); }
    if work.runs > 0 { sentences.push(words.go_on.clone()); }
    if !scheduled.text.is_empty() { sentences.push(scheduled.text.clone()); }
    Some((title.clone(), sentences.join("\n")))
}

/// Quit, after asking if something is running. Returns at once; the question and the end of the server have their own thread.
pub fn ask_to_quit(app: &AppHandle) {
    let state = app.state::<crate::SidecarState>().inner().clone();
    // An update restart is already closing it, and opens it again.
    if state.stopping.load(Ordering::SeqCst) || app.state::<Quit>().busy.swap(true, Ordering::SeqCst) { return; }
    let app = app.clone();
    std::thread::spawn(move || {
        let quit = app.state::<Quit>();
        let words = quit.words.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone();
        let scheduled = quit.scheduled.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone();
        if let Some((title, question)) = active_work(crate::server_port(), Duration::from_secs(1)).and_then(|work| what_quitting_does(&words, &work, &scheduled)) {
            let exit = app.dialog().message(question).title(title).kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(words.exit, words.cancel)).blocking_show();
            crate::desktop_log(&format!("[quit] asked with work running or scheduled: {}", if exit { "exit" } else { "cancel" }));
            if !exit {
                quit.busy.store(false, Ordering::SeqCst);
                return;
            }
        }
        // The server takes some seconds to leave its work in order: the windows do not stay to show it go.
        for window in app.webview_windows().values() { let _ = window.hide(); }
        crate::shutdown_sidecar(&state);
        app.exit(0);
    });
}

/// On a Mac the Quit of the app's menu (⌘Q), the Dock, a script and the system all ask the delegate of the app first. That of
/// the window library does not answer, and without an answer the process ends at once, before anybody can be asked.
#[cfg(target_os = "macos")]
pub mod mac {
    use super::ask_to_quit;
    use objc2::{class, ffi, msg_send, rc::Retained, runtime::{AnyObject, Imp, Sel}, sel};
    use std::sync::OnceLock;
    use tauri::AppHandle;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    /// `NSApplicationTerminateReply`.
    const CANCEL: usize = 0;
    const NOW: usize = 1;

    unsafe extern "C-unwind" fn should_terminate(_delegate: *mut AnyObject, _selector: Sel, _app: *mut AnyObject) -> usize {
        let events: Retained<AnyObject> = msg_send![class!(NSAppleEventManager), sharedAppleEventManager];
        let event: Option<Retained<AnyObject>> = msg_send![&events, currentAppleEvent];
        // The system says why it asks (`why?`: log out, restart, shut down); a person who quits gives no reason.
        let reason: Option<Retained<AnyObject>> = event.and_then(|event| msg_send![&event, attributeDescriptorForKeyword: u32::from_be_bytes(*b"why?")]);
        match APP.get() {
            Some(app) if reason.is_none() => { ask_to_quit(app); CANCEL }
            _ => NOW,
        }
    }

    /// Adds the answer to the delegate, once the window library has made it.
    pub fn hear_requests_to_quit(app: &AppHandle) {
        let _ = APP.set(app.clone());
        unsafe {
            let shared: Retained<AnyObject> = msg_send![class!(NSApplication), sharedApplication];
            let delegate: Option<Retained<AnyObject>> = msg_send![&shared, delegate];
            if let Some(delegate) = delegate {
                let answer: unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> usize = should_terminate;
                ffi::class_addMethod(std::ptr::from_ref(delegate.class()).cast_mut(), sel!(applicationShouldTerminate:), std::mem::transmute::<_, Imp>(answer), c"Q@:@".as_ptr());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn says_what_quitting_stops_and_that_only_the_specs_go_on() {
        let words = QuitWords::default();
        let says = |missions, runs| what_quitting_does(&words, &ActiveWork { missions, runs }, &Scheduled::default()).map(|(_, text)| text);
        assert_eq!(says(0, 0), None);
        assert_eq!(says(0, 1).unwrap(), "Quitting now stops 1 Spec being built.\nThe Specs go on when you open Specrails again.");
        assert_eq!(says(1, 2).unwrap(), "Quitting now stops 1 mission turn · 2 Specs being built.\nThe Specs go on when you open Specrails again.");
        assert_eq!(says(3, 0).unwrap(), "Quitting now stops 3 mission turns.");
    }

    #[test]
    fn says_what_would_not_start_though_nothing_runs() {
        let words = QuitWords::default();
        let note = Scheduled { title: "Quit Specrails?".into(), text: "There are 4 Specs for tonight at 23:30. With Specrails closed they do not start.".into() };
        assert_eq!(what_quitting_does(&words, &ActiveWork { missions: 0, runs: 0 }, &note).unwrap(), (note.title.clone(), note.text.clone()));
        let (title, text) = what_quitting_does(&words, &ActiveWork { missions: 0, runs: 1 }, &note).unwrap();
        assert_eq!(title, "Work is still running");
        assert_eq!(text, format!("Quitting now stops 1 Spec being built.\nThe Specs go on when you open Specrails again.\n{}", note.text));
    }

    #[test]
    fn takes_the_words_as_the_window_sends_them() {
        let words: QuitWords = serde_json::from_value(serde_json::json!({
            "title": "Hay trabajo en marcha", "stops": "Salir ahora detiene {{what}}.",
            "missions": ["{{count}} turno de misión", "{{count}} turnos de misión"], "runs": ["{{count}} Spec en construcción", "{{count}} Specs en construcción"],
            "goOn": "Las Specs siguen cuando vuelvas a abrir Specrails.", "cancel": "Cancelar", "exit": "Salir",
        })).unwrap();
        assert_eq!(what_quitting_does(&words, &ActiveWork { missions: 0, runs: 2 }, &Scheduled::default()).unwrap().1, "Salir ahora detiene 2 Specs en construcción.\nLas Specs siguen cuando vuelvas a abrir Specrails.");
    }

    /// A server that answers each request with what `answer` says of its text, or never when it says nothing.
    fn serve(answer: impl Fn(&str) -> Option<&'static str> + Send + 'static) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let mut silent = Vec::new();
            for mut stream in listener.incoming().flatten() {
                let mut asked = [0; 2048];
                let read = stream.read(&mut asked).unwrap_or(0);
                match answer(&String::from_utf8_lossy(&asked[..read])) {
                    Some(body) => { let _ = write!(stream, "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()); }
                    None => silent.push(stream),
                }
            }
        });
        port
    }

    #[test]
    fn reads_what_runs_with_the_token_of_the_server() {
        let port = serve(|asked| {
            if asked.starts_with("GET /api/token ") { return Some(r#"{"token":"t0ken"}"#); }
            assert!(asked.starts_with("GET /api/continuity/active-work ") && asked.to_ascii_lowercase().contains("x-desktop-token: t0ken"), "{asked}");
            Some(r#"{"missions":1,"runs":2,"total":3}"#)
        });
        assert_eq!(active_work(port, Duration::from_secs(5)), Some(ActiveWork { missions: 1, runs: 2 }));
    }

    #[test]
    fn a_server_that_is_gone_or_does_not_answer_in_time_holds_nobody() {
        let gone = { let listener = TcpListener::bind("127.0.0.1:0").unwrap(); listener.local_addr().unwrap().port() };
        assert_eq!(active_work(gone, Duration::from_secs(5)), None);
        let started = Instant::now();
        assert_eq!(active_work(serve(|asked| asked.starts_with("GET /api/token ").then_some(r#"{"token":"t0ken"}"#)), Duration::from_millis(300)), None);
        assert!(started.elapsed() < Duration::from_secs(3), "{:?}", started.elapsed());
    }
}
