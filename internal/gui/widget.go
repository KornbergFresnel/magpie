package gui

import (
	"bytes"
	"encoding/json"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"sync"

	"github.com/yetone/magpie/internal/settings"
)

// The usage widget is a small frameless window that stays on the desktop
// and shows what every account has left and what today has cost. It is
// Linux alone (widgetOn): it is asked for there, and a window that stays
// above the others is one a Linux desktop can give (ontop.go). Its window
// is made in widget_app.go; its page is assets/widget.html.

// widgetOn says whether goos has the usage widget.
func widgetOn(goos string) bool { return goos == "linux" }

// widged is a host whose usage widget the page can show, hide and size; a
// browser's page (magpie web) has no window of its own. The window is made
// in widget_app.go.
type widged interface {
	ShowWidget()
	HideWidget()
	FitWidget(height int)
}

// The widget's size, in the page's CSS pixels: its width, and the least
// and greatest height it takes for what its page holds. A longer list
// scrolls in the window (widget.css), as the panel's does.
const widgetWidth, widgetMin, widgetMax = 320, 96, 640

// widgetStart is the height the window is made at, before its page has
// said how tall it is.
const widgetStart = 180

// widgetInset is how far from a screen's edges the widget sits when it has
// no place of its own yet.
const widgetInset = 16

// widgetFrame is the widget window's size, in points, for a page page CSS
// pixels tall at zoom z, never taller than room (the screen's work area
// less its insets; 0 when it isn't known).
func widgetFrame(page int, z float64, room int) (w, h int) {
	top := zoomed(widgetMax, z)
	if room > 0 && top > room {
		top = room
	}
	return zoomed(widgetWidth, z), min(top, max(zoomed(widgetMin, z), zoomed(page, z)))
}

// widgetCorner is where the widget, w×h, goes the first time it is shown:
// in the top right corner of the work area a, a little in from its edges.
// An area smaller than the widget keeps its top left corner in sight.
func widgetCorner(a area, w, h int) (x, y int) {
	return max(a.x, a.x+a.w-w-widgetInset), max(a.y, a.y+widgetInset)
}

// parseWidgetFit reads the height a widget page asks its window to take.
func parseWidgetFit(q url.Values) (int, bool) {
	h, err := strconv.Atoi(q.Get("h"))
	if err != nil || h < 1 || h > 10000 {
		return 0, false
	}
	return h, true
}

// widgetState is what the widget was left as on this computer: open or
// closed, and where.
type widgetState struct {
	Open bool  `json:"open"`
	At   []int `json:"at,omitempty"`
}

// widgetFile is where that is kept: beside the other files of this
// computer's own in magpie's folder (panel-opened), not in settings.json,
// which every computer of a sync shares and which the page's Settings
// writes whole.
func widgetFile() string { return filepath.Join(settings.Dir(), "widget.json") }

// readWidgetState reads it. ok is false when there is none, or it isn't a
// state: nothing is known then, and the widget stays closed where the
// desktop puts it.
func readWidgetState() (s widgetState, ok bool) {
	b, err := os.ReadFile(widgetFile())
	if err != nil {
		return widgetState{}, false
	}
	// "null" parses into nothing and would leave a state of its own, which
	// is no state at all
	if b = bytes.TrimSpace(b); len(b) == 0 || b[0] != '{' {
		return widgetState{}, false
	}
	if err := json.Unmarshal(b, &s); err != nil {
		return widgetState{}, false
	}
	return s, true
}

// writeWidgetState writes s through a temp file renamed over the old one,
// so a reader never sees half of it. Only the widget's own process writes
// it, and one writer at a time (saveWidgetState).
func writeWidgetState(s widgetState) error {
	dir := settings.Dir()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	b, err := json.Marshal(s)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, "widget-*.json")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name()) // nothing once the rename has taken it
	if _, err := tmp.Write(b); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), widgetFile())
}

// widgetSaves is the way to the state file. The widget is shown, hidden
// and moved on the main thread, which must not wait for a disk: each ask
// leaves its state in the box, replacing one not written yet, and the one
// writer takes them in turn. So the last state asked for is the one on
// disk, whatever order the asks reached the box in.
var widgetSaves = struct {
	mu      sync.Mutex
	pending chan widgetState
	started bool
}{pending: make(chan widgetState, 1)}

// saveWidgetState asks for s to be written; the newest ask is the one kept.
func saveWidgetState(s widgetState) {
	widgetSaves.mu.Lock()
	defer widgetSaves.mu.Unlock()
	select {
	case <-widgetSaves.pending:
	default: // the one left there is older
	}
	widgetSaves.pending <- s
	if !widgetSaves.started {
		widgetSaves.started = true
		go widgetWriter()
	}
}

func widgetWriter() {
	for s := range widgetSaves.pending {
		if err := writeWidgetState(s); err != nil {
			log.Println("widget: keeping its state:", err)
		}
	}
}
