//go:build !nogui

package gui

import (
	"cmp"
	"os"
	"runtime"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// The usage widget's window (widget.go). It is made the first time it is
// shown, put where it was left, and hidden — never closed — when its own ×
// or the window manager closes it. h.widget and what is kept about it are
// read and written on the main thread only, as h.panel's are.

// widgetTitle names the widget window, as the panel has a name of its own
// (panelTitle), for a window rule that floats it.
const widgetTitle = "magpie widget"

// What the widget's page is told when its window is shown and hidden: it
// reads while it is up, and not while it is down.
const (
	widgetShownJS  = "window.magpieWidget?.(true)"
	widgetHiddenJS = "window.magpieWidget?.(false)"
)

// OpenWidget has Run open the usage widget once it starts, as
// `magpie widget` does; a second `magpie widget` toggles it in the running
// one.
var OpenWidget bool

// widgetOptions are the widget window's options: frameless, never resized
// by the user, above other windows where the desktop can keep one there
// (canOnTop), and solid, as the panel is on Linux (#1803). It is not
// hidden when it loses the focus: that is what makes it a widget.
func widgetOptions(theme string, w, h int, z float64, onTop bool) application.WebviewWindowOptions {
	return application.WebviewWindowOptions{
		Name:           "widget",
		Title:          "magpie",
		URL:            "/widget.html?mode=widget" + theme,
		Width:          w,
		Height:         h,
		Zoom:           z,
		Hidden:         true,
		Frameless:      true,
		AlwaysOnTop:    onTop,
		DisableResize:  true,
		BackgroundType: application.BackgroundTypeSolid,
	}
}

// makeWidget makes the widget window, hidden, with its hooks; on the main
// thread.
func (h *host) makeWidget() *application.WebviewWindow {
	z := h.zoom()
	w, ht := widgetFrame(cmp.Or(h.widgetPage, widgetStart), z, 0)
	h.widgetHeight = ht
	win := h.app.Window.NewWithOptions(widgetOptions(h.query, w, ht, z, canOnTop(runtime.GOOS, os.Getenv)))
	nameWindow(win, widgetTitle)
	ownFrame(win)
	// a window that stays up for days meets its web process ending: its page
	// is loaded again then, as the panel's is
	h.mendWebView(win)
	// A page that comes after its window was shown or hidden (its first
	// load, or a reload) is told which, as it is told when it is shown and
	// hidden: it reads only while it is up.
	win.OnWindowEvent(events.Linux.WindowLoadFinished, func(*application.WindowEvent) {
		application.InvokeAsync(func() { h.tellWidget(win) })
	})
	// The system's close hides the widget, as its own × does: Alt+F4 or the
	// window manager's close key. Closed, it would be gone while the tray
	// and `magpie widget` still open it.
	win.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if application.InvokeSyncWithResult(func() bool { return h.widget == win }) {
			e.Cancel()
			application.InvokeSync(h.hideWidgetNow)
		}
	})
	// A move is kept once it settles, as the main window's is.
	var moved *time.Timer
	win.OnWindowEvent(events.Common.WindowDidMove, func(*application.WindowEvent) {
		if moved != nil {
			moved.Stop()
		}
		moved = time.AfterFunc(500*time.Millisecond, func() { application.InvokeSync(h.keepWidgetAt) })
	})
	return win
}

// ShowWidget shows the usage widget, making it the first time.
func (h *host) ShowWidget() { application.InvokeSync(h.showWidgetNow) }

// HideWidget hides the usage widget; it is made again the next time it is
// shown.
func (h *host) HideWidget() { application.InvokeSync(h.hideWidgetNow) }

// ToggleWidget shows the usage widget, or hides it if it is up.
func (h *host) ToggleWidget() { application.InvokeSync(h.toggleWidgetNow) }

// FitWidget grows or shrinks the widget to its content. height is the
// page's, in its CSS pixels: at a larger text size the window is that much
// taller and wider, no taller than the screen has room for.
func (h *host) FitWidget(height int) { application.InvokeSync(func() { h.fitWidget(height) }) }

// widgetShown says whether the widget is up; on the main thread.
func (h *host) widgetShown() bool { return h.widget != nil && windowOpen(h.widget) }

func (h *host) toggleWidgetNow() {
	if h.widgetShown() {
		h.hideWidgetNow()
		return
	}
	h.showWidgetNow()
}

func (h *host) showWidgetNow() {
	if !widgetOn(runtime.GOOS) {
		return
	}
	if h.widget == nil {
		h.widget = h.makeWidget()
	}
	h.placeWidget()
	h.widget.Show()
	// a page that hasn't come yet is told when it does: it starts up shown
	h.widget.ExecJS(widgetShownJS)
	h.widgetOpen = true
	saveWidgetState(widgetState{Open: true, At: h.widgetAt})
	h.relabelTray()
}

// tellWidget tells the page of win, the widget's window, whether it is up;
// on the main thread.
func (h *host) tellWidget(win *application.WebviewWindow) {
	js := widgetHiddenJS
	if h.widget == win && windowOpen(win) {
		js = widgetShownJS
	}
	win.ExecJS(js)
}

func (h *host) hideWidgetNow() {
	if h.widget == nil {
		return
	}
	h.widget.ExecJS(widgetHiddenJS)
	hideWebview(h.widget)
	h.widgetOpen = false
	saveWidgetState(widgetState{Open: false, At: h.widgetAt})
	h.relabelTray()
}

// placeWidget puts the widget where it was left, or into a corner of the
// screen the main window is on the first time; on the main thread, before
// it is shown. A Wayland session has no place a window can put itself
// (keepsPlace): the compositor puts it where it likes.
func (h *host) placeWidget() {
	if !keepsPlace(runtime.GOOS, os.Getenv) {
		return
	}
	w, ht := h.widget.Size()
	areas := workAreas(h.app.Screen.GetAll())
	if w == 0 || len(areas) == 0 {
		return
	}
	if x, y, ok := openAt(h.widgetAt, w, ht, areas); ok {
		h.widget.SetPosition(x, y)
		return
	}
	a := areas[0]
	if h.main != nil {
		if s, err := h.main.GetScreen(); err == nil && s != nil && s.WorkArea.Width > 0 {
			a = area{s.WorkArea.X, s.WorkArea.Y, s.WorkArea.Width, s.WorkArea.Height}
		}
	}
	x, y := widgetCorner(a, w, ht)
	h.widget.SetPosition(x, y)
}

// keepWidgetAt keeps where the widget has been moved to; on the main
// thread. Only a window that is up and on a desktop that says where it is
// (keepsPlace) has a place to keep.
func (h *host) keepWidgetAt() {
	if h.widget == nil || !keepsPlace(runtime.GOOS, os.Getenv) || !h.widget.IsVisible() {
		return
	}
	if w, _ := h.widget.Size(); w == 0 {
		return
	}
	x, y := h.widget.Position()
	if len(h.widgetAt) == 2 && h.widgetAt[0] == x && h.widgetAt[1] == y {
		return
	}
	h.widgetAt = []int{x, y}
	saveWidgetState(widgetState{Open: h.widgetOpen, At: h.widgetAt})
}

func (h *host) fitWidget(height int) {
	h.widgetPage = height
	if h.widget == nil {
		return // made at this height when it is shown
	}
	h.zoomWidget(h.zoom())
}

// zoomWidget puts the text size on the widget's page and window; on the
// main thread.
func (h *host) zoomWidget(z float64) {
	if h.widget == nil {
		return
	}
	setPageZoom(h.widget, z)
	w, ht := widgetFrame(cmp.Or(h.widgetPage, widgetStart), z, h.widgetRoom())
	h.widgetHeight = ht
	h.widget.SetSize(w, ht)
}

// widgetRoom is how tall the widget can be on its screen: the work area
// less the room it keeps from the screen's edges.
func (h *host) widgetRoom() int {
	if _, rh := screenRoom(h.widget); rh > 0 {
		return rh - 2*widgetInset
	}
	return 0
}
