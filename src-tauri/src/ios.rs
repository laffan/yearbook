//! iPadOS parts Tauri has no API for: no status bar, where the system draws
//! the window's own buttons, and the share sheet.

use std::path::PathBuf;

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, NSObjectProtocol};
use objc2::{msg_send, sel, MainThreadMarker, MainThreadOnly};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_foundation::{NSArray, NSString, NSURL};
use objc2_ui_kit::{UIActivityViewController, UIView, UIViewController, UIViewLayoutRegion, UIViewLayoutRegionAdaptivityAxis};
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

/// Present the share sheet for `files`, pointing at `anchor` (x, y, width,
/// height in the web view). False if it could not be shown.
pub fn share(webview: &PlatformWebview, files: &[PathBuf], anchor: (f64, f64, f64, f64)) -> bool {
    let Some(mtm) = MainThreadMarker::new() else { return false };
    let Some(vc) = root_controller(webview) else { return false };
    if files.is_empty() || vc.presentedViewController().is_some() {
        return false;
    }
    let urls: Vec<Retained<AnyObject>> = files
        .iter()
        .map(|p| NSURL::fileURLWithPath(&NSString::from_str(&p.to_string_lossy())).into())
        .collect();
    let items = NSArray::from_retained_slice(&urls);
    // SAFETY: NSURL is one of the item types the controller accepts.
    let sheet = unsafe {
        UIActivityViewController::initWithActivityItems_applicationActivities(UIActivityViewController::alloc(mtm), &items, None)
    };
    // On iPad the sheet is a popover, and UIKit raises an exception if it is
    // presented without knowing where it belongs.
    if let Some(popover) = sheet.popoverPresentationController() {
        // SAFETY: Tauri passes the window's live WKWebView, a UIView.
        let Some(view) = (unsafe { Retained::retain(webview.inner().cast::<UIView>()) }) else { return false };
        let (x, y, width, height) = anchor;
        popover.setSourceView(Some(&view));
        popover.setSourceRect(CGRect::new(CGPoint::new(x, y), CGSize::new(width, height)));
    }
    vc.presentViewController_animated_completion(&sheet, true, None);
    true
}

fn root_controller(webview: &PlatformWebview) -> Option<Retained<UIViewController>> {
    // SAFETY: Tauri passes the window's live UIViewController, and calls
    // `with_webview` closures on the main thread.
    unsafe { Retained::retain(webview.view_controller().cast::<UIViewController>()) }
}
