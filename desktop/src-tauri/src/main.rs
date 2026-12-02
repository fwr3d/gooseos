// No console window behind the app in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

// The app is the live site, so every deploy reaches desktop users right away.
const APP_URL: &str = "https://gooseos-theta.vercel.app/";

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let url: Url = APP_URL.parse()?;
            let host = url.host_str().unwrap_or_default().to_string();
            let handle = app.handle().clone();

            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("GooseOS")
                .inner_size(1280.0, 820.0)
                .min_inner_size(420.0, 600.0)
                .center()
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
        .run(tauri::generate_context!())
        .expect("GooseOS failed to start");
}
