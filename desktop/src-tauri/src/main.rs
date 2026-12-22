// No console window behind the app in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod claude;

use tauri::{Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

// The app is the live site, so every deploy reaches desktop users right away.
// The site's home page is the download page; the app itself lives at /app.html.
const APP_URL: &str = "https://gooseos-theta.vercel.app/app.html";

// Lets app.html know it is inside the desktop app (browsers get sent to the download page),
// and that this version can run prompts with Claude (older ones can't).
const DESKTOP_FLAG: &str = "window.__GOOSE_DESKTOP__ = true; window.__GOOSE_CLAUDE__ = true;";

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(claude::Current::default())
        .invoke_handler(tauri::generate_handler![claude::run_claude, claude::cancel_claude])
        .setup(|app| {
            // `tauri dev` with a devUrl opens the local site instead of the live one
            let url: Url = match &app.config().build.dev_url {
                Some(dev) if cfg!(debug_assertions) => dev.join("app.html")?,
                _ => APP_URL.parse()?,
            };
            app.manage(claude::Home(url.clone()));
            let host = url.host_str().unwrap_or_default().to_string();
            let handle = app.handle().clone();

            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("GooseOS")
                .inner_size(1280.0, 820.0)
                .min_inner_size(420.0, 600.0)
                .center()
                .initialization_script(DESKTOP_FLAG)
                // GooseOS pages stay in the window; links to other sites open in the normal browser.
                .on_navigation(move |to| {
                    let inside = match to.scheme() {
                        "http" | "https" => to.host_str() == Some(host.as_str()),
                        _ => true,
                    };
                    if !inside {
                        let _ = handle.opener().open_url(to.as_str(), None::<&str>);
                    }
                    inside
                })
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("GooseOS failed to start")
        .run(|app, event| {
            // closing the app stops a prompt that's still running
            if let RunEvent::Exit = event {
                app.state::<claude::Current>().cancel();
            }
        });
}
