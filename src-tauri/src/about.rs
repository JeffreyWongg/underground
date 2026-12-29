//! The usual macOS menu, with credits in "About Underground".

use tauri::menu::{AboutMetadata, Menu, PredefinedMenuItem};
use tauri::{AppHandle, Runtime};

/// DB-IP's licence (CC BY 4.0) asks for this credit wherever its data is used.
const CREDITS: &str = "IP Geolocation by DB-IP\nhttps://db-ip.com (CC BY 4.0)\n\nCountry positions from Natural Earth.\n\nEverything is worked out on this Mac. Nothing is sent anywhere.";

pub fn menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let menu = Menu::default(app)?;
    let info = app.package_info();
    let about = AboutMetadata { name: Some(info.name.clone()), version: Some(info.version.to_string()), credits: Some(CREDITS.to_string()), ..Default::default() };
    // "About" is the first item of the app's own menu, which comes first.
    if let Some(first) = menu.items()?.first().and_then(|m| m.as_submenu().cloned()) {
        first.remove_at(0)?;
        first.insert(&PredefinedMenuItem::about(app, None, Some(about))?, 0)?;
    }
    Ok(menu)
}
