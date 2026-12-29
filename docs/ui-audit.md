# macOS and iPadOS interface audit

All 20 items are done. The findings below describe the app as it was before any
of them, and use the names it had then.

## Status

Checked in the same simulated setup as the findings, not on a real iPad or Mac.
For 11–20 the desktop app itself was also run on Linux, in the same browser
engine as on a Mac or iPad (WebKit): the menus, shortcuts, window title and text
editing work there.

| Item | What was done |
| --- | --- |
| 1 | On iPad, PDFs go to Files › On My iPad › Yearbook › *book name*, with a Share button. Any failure is shown. The native part compiles for iOS but has not been run. |
| 2–4 | One list of open layers (`src/lib/layers.ts`): editor shortcuts are off while anything is open, Escape closes the top layer, and a tap outside closes menus and popovers. Background stays open after picking a colour, so several can be tried. |
| 5 | A swipe scrolls; touch and hold picks up a spread or page. The spread strip uses the same code, which also fixed a fault the audit missed: after scrolling the strip by touch, the next tap could move a spread without any sign of it. |
| 6 | Select mode in the photo tray, for removing photos. Item 12 extends it. |
| 7 | iPad only: buttons and fields are 44 high, and smaller-looking controls have a larger touch area. Exceptions: controls in the text toolbar are 36 wide, chips have a 42 high touch area, and where two frame handles are close together each gets at least 33. |
| 8 | Text boxes have side handles and one corner, all outside the box. The proposal said the corners do little, which was wrong: they scale the text, so one stays. Small photos have corner handles only. |
| 9 | Both side panels can be hidden from the top bar, remembered separately for wide and narrow windows. In portrait the photo tray starts closed, except for a book with no photos yet. The page area went from 352 to 670 of 820 pt. |
| 10 | Text colours meet 4.5:1 in light and dark, and no interface text is below 11 px. |
| 11 | Cards, spreads and frames can be reached and used from the keyboard, and have names for VoiceOver. Dialogs keep Tab inside and give focus back when they close. Menus and segmented controls take the arrow keys. Reduce Motion and Increase Contrast are followed. VoiceOver itself has not been tried. |
| 12 | The ticked photos can be dragged, placed or removed together. They fill empty frames, then blank pages get a layout with as many frames; what doesn't fit stays ticked. ⌘-click and Shift-click also select on a Mac. |
| 13 | One row of a fixed height, whose tools follow the selection, with a More menu. Layout and Background therefore show only when nothing is selected; Layout is also in the Spread menu, and a tap beside the page deselects. The hint shows once. |
| 14 | One blue button per screen: Export, New Book, or Import. |
| 15 | A menu bar on the Mac and, beyond the proposal, on iPad. Tauri has no menus on iPadOS, so that part is native code which compiles but has not been run. Background, fonts, text colour and line spacing are only in the toolbar. |
| 16 | The Mac title bar is merged into the app's bar, and the window is named after the book. It compiles for macOS but has not been seen there. |
| 17 | Deleting a spread and removing photos from a book or album happen at once, with an Undo button for ten seconds. Books and albums still ask. |
| 18 | As proposed, and also: failures say what to do instead of showing system messages. The agent interface and the files keep the word "project". |
| 19 | Two fingers, or a trackpad pinch, zoom the page around the fingers, and two fingers pan it. In a crop the pinch zooms the photo. |
| 20 | Plain grey buttons without borders, tools without a background until used, menus with ticks and shortcuts, one kind of shadow, and a toggle button for Guides. The sort and font pop-ups open the system's own menu. |

**How it was checked.** The real UI ran in Chromium with Tauri's native calls
stubbed as they behave on iPadOS, at 1180 × 820 and 820 × 1180, light and dark.
No real iPad or Mac was used. Each finding says how it was established:

* **Tested**: reproduced in that setup.
* **Measured**: sizes and contrast computed from the running UI.
* **Read**: from the source of this app or a dependency, not reproduced.

Apple's guidance is from the Human Interface Guidelines (HIG), linked where used.

## Overall assessment

The layout model (photo tray, canvas, spread strip) suits the task and does not
need replacing. The problems are in three groups: functions that do not work on
iPad, mouse-only behaviour carried over to touch, and web-style controls where
the platforms have their own conventions. The first two affect whether the app
can be used on an iPad. The third is mostly appearance and habit.

## Priority 1: things that do not work

**1. PDF export does nothing on iPad.** Tested. "Export for Blurb" asks for a
folder; the dialog plugin rejects folder picking on iOS ("Folder picker is not
implemented on mobile"), and the call sits outside the `try` in
`ExportPanel.run()`, so no message appears. "Show in Finder" also has no iOS
equivalent in the opener plugin (read).
*Proposal:* on iPad, write the PDFs to the app's Documents folder, make that
folder visible in the Files app, then offer the system share sheet. Show an
error if any step fails. The share sheet needs a small amount of native code;
the Files part does not need a new dependency.

**2. Keyboard commands act on the page behind an open dialog.** Tested. With the
Layout dialog open, Backspace deleted the selected photo frame (6 frames became
5). It can be undone, but nothing indicates it happened.
*Proposal:* ignore editor shortcuts while a dialog or panel is open.

**3. Escape does not close most dialogs in the editor.** Tested. It fails for
Layout, Output, Background, Arrange spreads and Add photos, and works for New
book.
*Proposal:* fix once in the shared `Modal` and reuse it for the panels.

**4. Menus and popovers cannot be dismissed by touch.** Tested. Background and
the Add menu stay open when you tap elsewhere, because they close only when a
mouse pointer leaves them.
*Proposal:* one shared popover component that closes on an outside tap, on
Escape and on selection.

**5. Arrange spreads barely scrolls by touch.** Tested. A swipe that starts on a
card or in the gap between cards does not scroll. Only the outer margins do.
*Proposal:* swipe to scroll, touch and hold to pick up, as the photo tray
already does.

**6. "Remove from project" may be unreachable by touch.** Read. It exists only
in a right-click menu, while touch and hold starts a drag.
*Proposal:* add a Select mode to the photo tray (see 12), which also covers this.

## Priority 2: touch and accessibility

**7. Controls are too small on iPad.** Measured. The HIG gives 44 × 44 pt as the
default and 28 × 28 pt as the minimum on iPadOS; on macOS it is 28 and 20
([Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility)).
The same sizes are used on both platforms here, so most are fine on a Mac.

| Control | Size | iPadOS minimum (28) | iPadOS default (44) |
| --- | --- | --- | --- |
| Main buttons | 34 high | meets | below |
| Icon buttons | 32 | meets | below |
| Small buttons | 30 high | meets | below |
| Duplicate/Delete on a spread | 24 | **below** | below |
| Filter chips, background target | 23 high | **below** | below |
| Rotate handle | 22 | **below** | below |
| Frame handles | 20 | **below** | below |
| Guides checkbox | 19 high | **below** | below |
| Font-size field | 19 high | **below** | below |
| Sliders | 16 high | **below** | below |
| Column dividers | 8 wide | **below** | below |

*Proposal:* on iPad only, draw buttons at 44 pt, and give handles, dividers and
sliders an invisible 44 pt touch area without drawing them larger.

**8. Handles cover small text boxes.** Tested. On a 154 × 21 pt text box, eight
resize handles and the rotate handle cover about a quarter of the box and hide
part of the text.
*Proposal:* for text boxes, show only the left and right handles plus rotate.
Box height does not clip text, so the others do little. For small photo frames,
hide the mid-edge handles.

**9. In portrait, the canvas gets less than half the screen.** Tested. The page
area is 352 of 820 pt. The narrower column widths in the stylesheet never apply,
because the editor sets the widths inline.
*Proposal:* make both side panels collapsible, with toolbar buttons. In
portrait, start with only the spread strip open. The HIG supports hiding
sidebars but advises against hiding them by default
([Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars)),
so the toggle has to be obvious.

**10. Contrast is below target in several places.** Measured, against 4.5:1 for
text up to 17 pt.

| Text | Light | Dark |
| --- | --- | --- |
| White on the blue button | passes | 3.2 |
| Page labels under the canvas | 3.5 | 4.2 |
| "Delete album" | 4.4 | 3.7 |
| Selected "All" chip | 3.8 | 3.9 |

Small grey captions are about 4.3. Five style rules use text smaller than 11 px;
the HIG minimum is 11 pt on iPadOS and 10 pt on macOS.
*Proposal:* adjust the colours involved and set a floor of 11 px.

**11. Keyboard and VoiceOver gaps.** Tested: project cards take focus but Return
does not open them; Tab moves out of an open dialog into the page behind it; and
focus is lost when a dialog closes. Return does nothing on a focused
spread either. Read: dialogs lack `aria-modal`, and there
is no support for Reduce Motion or Increase Contrast.
*Proposal:* fix in the shared `Modal` and card components.

**12. No way to select several photos in the tray.** Read. Photos are dragged
one at a time and file names appear only on hover.
*Proposal:* a Select button in the tray, then drag, place or remove as a group.
The HIG recommends multi-item drag where it makes sense
([Drag and drop](https://developer.apple.com/design/human-interface-guidelines/drag-and-drop)).

## Priority 3: platform conventions

**13. The toolbar changes height when you select something.** Tested. Selecting
a text box wraps the second toolbar and moves the page down 21 pt under the
pointer. In portrait it grows to three rows.
*Proposal:* one top toolbar for the document (back, title, undo, Export), and
one fixed-height row whose contents change with the selection: Layout,
Background, Text and Autofill when nothing is selected; crop or text controls
when something is. Items that do not fit go in a "More" menu. Drop the permanent
hint line; show it once, on an empty book.

**14. Three filled blue buttons compete in the editor.** Tested: Output, Add and
Add spread. The HIG says to "only specify one primary action, and put it on the
trailing side of the toolbar"
([Toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars)).
*Proposal:* keep blue for Export and make the others plain. On the home screen,
keep either the New project button or the New photo book card, not both.

**15. No app-specific menu bar.** Read. Only the default menus exist. For macOS
the HIG says "make every toolbar item available as a command in the menu bar".
iPadOS 26 also has a menu bar.
*Proposal, macOS first:* File (New Book, Import Photos, Export), Edit (Undo,
Redo, Duplicate, Delete), View (panels, guides, zoom), Arrange (front, back) and
Spread (add, duplicate, delete, move), each with its standard shortcut. Check
what Tauri supports on iPadOS before promising the same there.

**16. The Mac window has a separate title bar above the app's own toolbar.**
Read. It says only "Yearbook"; the HIG advises against titling windows with the
app name.
*Proposal:* merge the two with Tauri's overlay title bar, as snorkle does, and
set the window title to the book's name.

**17. Confirmation is asked where Undo already works.** Tested for spreads:
deletion asks first, and Undo restores the spread anyway. The HIG says to "avoid
displaying alerts for common, undoable actions, even when they're destructive"
([Alerts](https://developer.apple.com/design/human-interface-guidelines/alerts)).
*Proposal:* stop asking for spreads and for photos removed from a book; show
"Spread deleted" with an Undo button instead. Keep asking for books and albums,
which cannot be undone.

**18. Wording.** Read.

| Now | Proposed | Why |
| --- | --- | --- |
| Output | Export | It makes PDFs; the button inside already says Export |
| Project / photo book / book | Book | One thing, three names |
| Import from disk… (on iPad) | Import from Photos… | It opens the photo library |
| Raw file paths in errors | File name and what to do | Paths mean nothing on iPad |

**19. Pinch does not zoom the page.** Read. Pinch works only while cropping; the
canvas has zoom buttons only.
*Proposal:* pinch zooms the canvas, two fingers pan it.

**20. Web-styled menus, checkbox and shadows.** From screenshots. The sort and font
menus, the Guides checkbox and the bordered buttons read as a web page.
*Proposal:* restyle after the items above, so it is done once. I would not
imitate Liquid Glass in CSS: an approximation tends to look worse than a plain,
consistent style.

## Suggested order (as proposed)

1. **Working on iPad:** 1–6. Self-contained, with little visual change.
2. **Touch and accessibility:** 7, 8, 10, 11.
3. **Editor layout:** 9, 13, 14, 18 together, since they touch the same code.
4. **Mac conventions:** 15, 16, 17.
5. **Later:** 12, 19, 20.
