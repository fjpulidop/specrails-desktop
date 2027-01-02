//! How an app is asked to quit, in a real one with the default menu and the delegate of the window library: whoever quits comes
//! to `ask_to_quit`, which lets the server end, and a system that closes is not held. No window, server or model.
use std::sync::{atomic::{AtomicBool, Ordering}, Arc};
use std::{process::Command, thread, time::Duration};
use tauri::RunEvent;

#[allow(dead_code)]
#[path = "../src/quit.rs"]
mod quit;

/// What `quit.rs` takes from the app. Nobody listens at that port, so there is nothing to ask before quitting.
#[derive(Clone, Default)]
struct SidecarState { stopping: Arc<AtomicBool> }
static SERVER_ENDED: AtomicBool = AtomicBool::new(false);
fn server_port() -> u16 { 1 }
fn desktop_log(line: &str) { println!("{line}"); }
fn shutdown_sidecar(_: &SidecarState) { SERVER_ENDED.store(true, Ordering::SeqCst); }

const WAYS: &[&str] = if cfg!(target_os = "macos") { &["tray", "menu", "dock", "logout"] } else { &["tray"] };

fn main() {
    if let Some(way) = std::env::args().nth(1) { return leave_by(way); }
    // An app ends only once, so each way out has one of its own.
    for way in WAYS {
        let ended = Command::new(std::env::current_exe().unwrap()).arg(way).status().unwrap();
        assert!(ended.success(), "{way}: {ended}");
        println!("PASS {way}");
    }
}

fn leave_by(way: String) {
    let mut context = tauri::generate_context!();
    context.config_mut().identifier = "sh.specrails.quit-smoke".into();
    context.config_mut().app.windows.clear();
    context.config_mut().build.dev_url = None;
    let is_held = way != "logout";
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(quit::Quit::default())
        .manage(SidecarState::default())
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            quit::mac::hear_requests_to_quit(app.handle());
            let app = app.handle().clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(500));
                let (on, by) = (app.clone(), way.clone());
                app.run_on_main_thread(move || ask(&on, &by)).unwrap();
                thread::sleep(Duration::from_secs(20));
                eprintln!("{way}: nobody quit");
                std::process::exit(2);
            });
            Ok(())
        })
        .build(context)
        .expect("native quit fixture");
    app.run(move |_, event| if let RunEvent::Exit = event { std::process::exit(i32::from(SERVER_ENDED.load(Ordering::SeqCst) != is_held)) });
}

/// As the system hands it to an app: the Quit of the menu is `terminate:`, and the Dock and a log out send the event of quitting,
/// this one with its reason.
#[cfg(target_os = "macos")]
fn ask(app: &tauri::AppHandle, way: &str) {
    use objc2::{class, msg_send, rc::Retained, runtime::AnyObject, sel};
    let code = |name: &[u8; 4]| u32::from_be_bytes(*name);
    unsafe {
        match way {
            "tray" => quit::ask_to_quit(app),
            "menu" => {
                let shared: Retained<AnyObject> = msg_send![class!(NSApplication), sharedApplication];
                let _: () = msg_send![&shared, performSelectorOnMainThread: sel!(terminate:), withObject: None::<&AnyObject>, waitUntilDone: false];
            }
            _ => {
                let me: Retained<AnyObject> = msg_send![class!(NSAppleEventDescriptor), descriptorWithProcessIdentifier: std::process::id() as i32];
                let event: Retained<AnyObject> = msg_send![class!(NSAppleEventDescriptor), appleEventWithEventClass: code(b"aevt"), eventID: code(b"quit"), targetDescriptor: &*me, returnID: -1i16, transactionID: 0i32];
                if way == "logout" {
                    let reason: Retained<AnyObject> = msg_send![class!(NSAppleEventDescriptor), descriptorWithTypeCode: code(b"rlgo")];
                    let _: () = msg_send![&event, setAttributeDescriptor: &*reason, forKeyword: code(b"why?")];
                }
                let mut error: *mut AnyObject = std::ptr::null_mut();
                let _: Option<Retained<AnyObject>> = msg_send![&event, sendEventWithOptions: 1usize, timeout: 5.0f64, error: &mut error];
                if let Some(error) = error.as_ref() { eprintln!("{way}: {error:?}"); }
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn ask(app: &tauri::AppHandle, _way: &str) { quit::ask_to_quit(app); }
