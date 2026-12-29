//! The iPad menu bar and the key commands shown when ⌘ is held. Tauri's menu
//! module is for desktops only, so this talks to UIKit.
//!
//! The web UI owns the commands (`src/lib/commands.ts`): it sends the menus
//! with their current state, and gets the id of a chosen one back as a
//! `menu-command` event. The items are answered by the app delegate, the last
//! responder, so they work whatever has focus. The delegate is tao's; the
//! methods are added to its class at runtime, and if it already has one,
//! nothing is replaced and the system's menus stay as they are.

use std::cell::RefCell;
use std::panic::AssertUnwindSafe;

use objc2::ffi::{class_addMethod, object_getClass};
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Imp, ProtocolObject, Sel};
use objc2::{sel, MainThreadMarker};
use objc2_foundation::{NSArray, NSString};
use objc2_ui_kit::{
    UIApplication, UICommand, UIKeyCommand, UIKeyInputDownArrow, UIKeyInputUpArrow, UIKeyModifierFlags, UIMenu,
    UIMenuBuilder, UIMenuEdit, UIMenuElement, UIMenuElementAttributes, UIMenuElementState, UIMenuFile, UIMenuFormat,
    UIMenuOptions, UIMenuSystem, UIMenuUndoRedo, UIMenuView,
};
use tauri::{AppHandle, Emitter};

#[derive(Clone, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuSpec {
    /// `file`, `edit` and `view` add to the system's menus; others are new.
    id: String,
    title: String,
    /// Items between separators. The first group of `edit` is Undo and Redo.
    groups: Vec<Vec<ItemSpec>>,
}

#[derive(Clone, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ItemSpec {
    id: String,
    title: String,
    /// A character, or `up` / `down`. ⌘ is implied.
    key: Option<String>,
    #[serde(default)]
    shift: bool,
    #[serde(default)]
    alt: bool,
    #[serde(default)]
    ctrl: bool,
    enabled: bool,
    #[serde(default)]
    checked: bool,
}

struct State {
    app: AppHandle,
    menus: Vec<MenuSpec>,
}

thread_local! {
    static STATE: RefCell<Option<State>> = const { RefCell::new(None) };
}

/// Show `menus`, or bring the ones showing up to date. Main thread.
pub fn set(app: &AppHandle, menus: Vec<MenuSpec>) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let first = STATE.with(|s| s.replace(Some(State { app: app.clone(), menus }))).is_none();
    if first {
        if install(mtm) {
            UIMenuSystem::mainSystem(mtm).setNeedsRebuild();
        }
    } else {
        UIMenuSystem::mainSystem(mtm).setNeedsRevalidate();
    }
}

fn install(mtm: MainThreadMarker) -> bool {
    // SAFETY: main thread; the delegate lives as long as the app.
    let Some(delegate) = (unsafe { UIApplication::sharedApplication(mtm).delegate() }) else { return false };
    type Method = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject);
    // SAFETY: the object is live, and each function matches the encoding.
    unsafe {
        let class = object_getClass(Retained::as_ptr(&delegate).cast()) as *mut AnyClass;
        let add = |name: Sel, method: Method| {
            class_addMethod(class, name, std::mem::transmute::<Method, Imp>(method), c"v@:@".as_ptr()).as_bool()
        };
        add(sel!(yearbookCommand:), perform) && add(sel!(validateCommand:), validate) && add(sel!(buildMenuWithBuilder:), build)
    }
}

/// The command's id, for our commands.
fn command_id(sender: *mut AnyObject) -> Option<String> {
    // SAFETY: UIKit passes the command that was chosen or is being shown.
    let command = unsafe { sender.as_ref() }?.downcast_ref::<UICommand>()?;
    Some(command.propertyList()?.downcast_ref::<NSString>()?.to_string())
}

unsafe extern "C-unwind" fn perform(_this: *mut AnyObject, _cmd: Sel, sender: *mut AnyObject) {
    let Some(id) = command_id(sender) else { return };
    STATE.with(|s| {
        if let Some(state) = s.borrow().as_ref() {
            let _ = state.app.emit("menu-command", id);
        }
    });
}

unsafe extern "C-unwind" fn validate(_this: *mut AnyObject, _cmd: Sel, sender: *mut AnyObject) {
    let Some(id) = command_id(sender) else { return };
    // SAFETY: checked to be a UICommand by `command_id`.
    let Some(command) = (unsafe { sender.as_ref() }).and_then(|s| s.downcast_ref::<UICommand>()) else { return };
    STATE.with(|s| {
        let state = s.borrow();
        let mut items = state.iter().flat_map(|s| &s.menus).flat_map(|m| &m.groups).flatten();
        if let Some(item) = items.find(|i| i.id == id) {
            show_state(command, item);
        }
    });
}

fn show_state(command: &UICommand, item: &ItemSpec) {
    command.setTitle(&NSString::from_str(&item.title));
    command.setAttributes(if item.enabled { UIMenuElementAttributes::empty() } else { UIMenuElementAttributes::Disabled });
    command.setState(if item.checked { UIMenuElementState::On } else { UIMenuElementState::Off });
}

fn element(mtm: MainThreadMarker, item: &ItemSpec) -> Retained<UIMenuElement> {
    let title = NSString::from_str(&item.title);
    let id = NSString::from_str(&item.id);
    // SAFETY: the action takes the command, and the property list is a string.
    unsafe {
        let Some(key) = &item.key else {
            let c = UICommand::commandWithTitle_image_action_propertyList(&title, None, sel!(yearbookCommand:), Some(&id), mtm);
            show_state(&c, item);
            return Retained::into_super(c);
        };
        let mut flags = UIKeyModifierFlags::Command;
        flags.set(UIKeyModifierFlags::Shift, item.shift);
        flags.set(UIKeyModifierFlags::Alternate, item.alt);
        flags.set(UIKeyModifierFlags::Control, item.ctrl);
        let input = match key.as_str() {
            "up" => objc2::Message::retain(UIKeyInputUpArrow),
            "down" => objc2::Message::retain(UIKeyInputDownArrow),
            k => NSString::from_str(k),
        };
        let c = UIKeyCommand::commandWithTitle_image_action_input_modifierFlags_propertyList(
            &title,
            None,
            sel!(yearbookCommand:),
            &input,
            flags,
            Some(&id),
            mtm,
        );
        show_state(&c, item);
        Retained::into_super(Retained::into_super(c))
    }
}

/// Items shown in line, between separators.
fn group(mtm: MainThreadMarker, name: &str, items: &[ItemSpec]) -> Retained<UIMenu> {
    let children: Vec<_> = items.iter().map(|i| element(mtm, i)).collect();
    UIMenu::menuWithTitle_image_identifier_options_children(
        &NSString::new(),
        None,
        Some(&identifier(name)),
        UIMenuOptions::DisplayInline,
        &NSArray::from_retained_slice(&children),
        mtm,
    )
}

fn identifier(name: &str) -> Retained<NSString> {
    NSString::from_str(&format!("com.laffan.yearbook.menu.{name}"))
}

unsafe extern "C-unwind" fn build(_this: *mut AnyObject, _cmd: Sel, builder: *mut AnyObject) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    // SAFETY: UIKit passes a menu builder.
    let Some(builder) = (unsafe { (builder as *const ProtocolObject<dyn UIMenuBuilder>).as_ref() }) else { return };
    let Some(menus) = STATE.with(|s| s.borrow().as_ref().map(|s| s.menus.clone())) else { return };
    // UIKit raises an exception for a menu it does not accept, which would end
    // the app: leave that menu out instead.
    let attempt = |f: &dyn Fn()| {
        if let Err(e) = objc2::exception::catch(AssertUnwindSafe(f)) {
            eprintln!("menu bar: {e:?}");
        }
    };

    // SAFETY: these are constant strings, there since iOS 13.
    let (file, edit, view, undo, format) = unsafe { (UIMenuFile, UIMenuEdit, UIMenuView, UIMenuUndoRedo, UIMenuFormat) };
    // The system's Format menu uses the same keys (⌘B, ⌘I) for rich text,
    // which the app does not have.
    attempt(&|| {
        if builder.menuForIdentifier(format).is_some() {
            builder.removeMenuForIdentifier(format);
        }
    });

    // Each menu goes after the one before it: File, Edit, Format, View, ...
    let mut after = objc2::Message::retain(file);
    for menu in &menus {
        let parts: Vec<_> =
            menu.groups.iter().enumerate().map(|(i, items)| group(mtm, &format!("{}.{i}", menu.id), items)).collect();
        let system = match menu.id.as_str() {
            "file" => Some(file),
            "edit" => Some(edit),
            "view" => Some(view),
            _ => None,
        };
        if let Some(parent) = system {
            for (i, part) in parts.iter().enumerate() {
                attempt(&|| {
                    if menu.id == "edit" && i == 0 {
                        // The system's own stay disabled: undo belongs to the
                        // book, not to a UIKit undo manager.
                        if builder.menuForIdentifier(undo).is_some() {
                            builder.replaceMenuForIdentifier_withMenu(undo, part);
                        } else {
                            builder.insertChildMenu_atStartOfMenuForIdentifier(part, parent);
                        }
                    } else if menu.id == "edit" {
                        builder.insertChildMenu_atEndOfMenuForIdentifier(part, parent);
                    } else if i == 0 {
                        builder.insertChildMenu_atStartOfMenuForIdentifier(part, parent);
                    } else {
                        let previous = identifier(&format!("{}.{}", menu.id, i - 1));
                        builder.insertSiblingMenu_afterMenuForIdentifier(part, &previous);
                    }
                });
            }
            after = objc2::Message::retain(parent);
        } else {
            let id = identifier(&menu.id);
            let children: Vec<Retained<UIMenuElement>> = parts.into_iter().map(Retained::into_super).collect();
            attempt(&|| {
                let new = UIMenu::menuWithTitle_image_identifier_options_children(
                    &NSString::from_str(&menu.title),
                    None,
                    Some(&id),
                    UIMenuOptions::empty(),
                    &NSArray::from_retained_slice(&children),
                    mtm,
                );
                builder.insertSiblingMenu_afterMenuForIdentifier(&new, &after);
            });
            after = id;
        }
    }
}
