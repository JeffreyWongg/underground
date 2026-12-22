//! macOS notifications for fired watches while the app is in the background, through Apple's
//! UserNotifications framework. Lane: shell.
//!
//! macOS asks the user once, when they make their first watch. It only works from the built app:
//! `UNUserNotificationCenter` throws when the program isn't inside an app bundle (`tauri dev`,
//! tests), so there it's skipped and the notice in the window is all there is.

#[cfg(target_os = "macos")]
mod mac {
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString};
    use objc2_user_notifications::{UNAuthorizationOptions, UNMutableNotificationContent, UNNotificationRequest, UNUserNotificationCenter};

    fn center() -> Option<objc2::rc::Retained<UNUserNotificationCenter>> {
        let exe = std::env::current_exe().ok()?;
        exe.to_str()?.contains(".app/Contents/MacOS/").then(UNUserNotificationCenter::currentNotificationCenter)
    }

    fn log(what: &str, e: *mut NSError) {
        // SAFETY: the framework passes null or a valid error for the length of the call.
        if let Some(e) = unsafe { e.as_ref() } {
            eprintln!("[underground] {what}: {}", e.localizedDescription());
        }
    }

    pub fn ask() {
        let Some(c) = center() else { return };
        let done = RcBlock::new(|_granted: Bool, e: *mut NSError| log("notifications aren't allowed", e));
        c.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert, &done);
    }

    pub fn send(id: &str, title: &str, text: &str) {
        let Some(c) = center() else { return };
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setBody(&NSString::from_str(text));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(id), &content, None);
        let done = RcBlock::new(|e: *mut NSError| log("couldn't show a notification", e));
        c.addNotificationRequest_withCompletionHandler(&request, Some(&done));
    }
}

/// Asks macOS for permission (it shows its question only once).
pub fn ask() {
    #[cfg(target_os = "macos")]
    mac::ask();
}

pub fn send(id: &str, title: &str, text: &str) {
    #[cfg(target_os = "macos")]
    mac::send(id, title, text);
}
