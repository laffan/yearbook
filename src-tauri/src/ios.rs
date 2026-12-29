//! iPadOS window chrome: no status bar, and where the system draws the
//! window's own buttons.

use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObjectProtocol};
use objc2::{msg_send, sel};
use objc2_ui_kit::{UIView, UIViewController, UIViewLayoutRegion, UIViewLayoutRegionAdaptivityAxis};
use tauri::webview::PlatformWebview;

/// Hide the status bar, so the toolbar can use the top of the screen. The
/// root view controller is tao's, which keeps the preference.
pub fn hide_status_bar(webview: &PlatformWebview) {
    let Some(vc) = root_controller(webview) else { return };
    if vc.respondsToSelector(sel!(setPrefersStatusBarHidden:)) {
        // SAFETY: the selector exists and takes one BOOL.
        let _: () = unsafe { msg_send![&*vc, setPrefersStatusBarHidden: Bool::YES] };
    }
}

/// Width taken at the top left by the close/minimise/full-screen buttons
/// iPadOS 26 draws over a windowed app, in points: 0 in full screen and on
/// earlier versions. Apps cannot hide them, so toolbars start after them.
pub fn window_controls_width(webview: &PlatformWebview) -> f64 {
    let Some(view) = root_controller(webview).and_then(|vc| vc.view()) else { return 0.0 };
    let view: &UIView = &view;
    if !view.respondsToSelector(sel!(edgeInsetsForLayoutRegion:)) {
        return 0.0;
    }
    let left = |axis| {
        let region = UIViewLayoutRegion::safeAreaLayoutRegionWithCornerAdaptation(axis);
        view.edgeInsetsForLayoutRegion(&region).left
    };
    let width = left(UIViewLayoutRegionAdaptivityAxis::Horizontal) - left(UIViewLayoutRegionAdaptivityAxis::None);
    if width.is_finite() {
        width.clamp(0.0, 160.0)
    } else {
        0.0
    }
}

fn root_controller(webview: &PlatformWebview) -> Option<Retained<UIViewController>> {
    // SAFETY: Tauri passes the window's live UIViewController, and calls
    // `with_webview` closures on the main thread.
    unsafe { Retained::retain(webview.view_controller().cast::<UIViewController>()) }
}
