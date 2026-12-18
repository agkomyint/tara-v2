// No console window behind the app in release builds on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Tara for the desktop: the shell. What it does that a browser tab cannot:
//! keeps the sign-in in the system's store, lives in the tray, opens on a key from anywhere,
//! stays one copy, and remembers its window. The screens are in `src/` and share their look with the website (`@tara/ui`).

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

const SERVICE: &str = "space.taraspace.desktop";
const ACCOUNT: &str = "session";

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|problem| problem.to_string())
}

/// The sign-in token, or nothing when the person has not signed in here.
#[tauri::command]
fn token_get() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(problem) => Err(problem.to_string()),
    }
}

#[tauri::command]
fn token_set(value: String) -> Result<(), String> {
    entry()?.set_password(&value).map_err(|problem| problem.to_string())
}

#[tauri::command]
fn token_clear() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(problem) => Err(problem.to_string()),
    }
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// The key and the tray icon: a second press hides Tara when it is already in front.
fn toggle(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    if window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
        let _ = window.hide();
    } else {
        show(app);
    }
}

fn main() {
    let summon = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);
    tauri::Builder::default()
        // A second launch brings the first to the front instead of opening another.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show(app)))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, pressed, event| {
                    if *pressed == summon && event.state() == ShortcutState::Pressed {
                        toggle(app);
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        // The page artifacts run in is served by the app itself, so it opens at once, offline, and without the
        // app's own page rules (which forbid the inline scripts artifacts need). The frame is sandboxed with
        // allow-scripts only, so its code never reaches the app or the sign-in.
        .register_uri_scheme_protocol("tararunner", |_app, _request| {
            tauri::http::Response::builder()
                .header("content-type", "text/html; charset=utf-8")
                .header("cache-control", "max-age=86400")
                .header("content-security-policy", "base-uri 'none'; object-src 'none'")
                .body(include_bytes!("../runner-host.html").to_vec())
                .unwrap()
        })
        .invoke_handler(tauri::generate_handler![token_get, token_set, token_clear])
        .setup(move |app| {
            let open = MenuItem::with_id(app, "open", "Open Tara", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Tara", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            let mut tray = TrayIconBuilder::new()
                .tooltip("Tara")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        toggle(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            // Another program may hold the key; Tara still works from the tray.
            let _ = app.global_shortcut().register(summon);
            Ok(())
        })
        // Closing the window keeps Tara in the tray, so a reply being made carries on and the key still opens it.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Tara");
}
