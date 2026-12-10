package gui

import (
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

// The usage widget is Linux's alone.
func TestWidgetOn(t *testing.T) {
	for goos, want := range map[string]bool{"linux": true, "darwin": false, "windows": false, "freebsd": false} {
		if got := widgetOn(goos); got != want {
			t.Errorf("widgetOn(%q) = %v, want %v", goos, got, want)
		}
	}
}

// The widget's window is as wide as it is, and as tall as its page between
// a least and a greatest, at the text size; and never taller than the
// screen has room for.
func TestWidgetFrame(t *testing.T) {
	for _, c := range []struct {
		page int
		z    float64
		room int
		w, h int
	}{
		{180, 1, 0, 320, 180},   // what it is made at, before its page has said
		{40, 1, 0, 320, 96},     // a short page keeps the least
		{900, 1, 0, 320, 640},   // a long page stops at the most
		{200, 1.5, 0, 480, 300}, // at a larger text size
		{900, 1, 500, 320, 500}, // less room on screen than the most
		{900, 2, 500, 640, 500},
		{10, 1, 50, 320, 50}, // less room on screen than the least
	} {
		w, h := widgetFrame(c.page, c.z, c.room)
		if w != c.w || h != c.h {
			t.Errorf("widgetFrame(%d, %v, %d) = %d×%d, want %d×%d", c.page, c.z, c.room, w, h, c.w, c.h)
		}
	}
}

// The first time it is shown the widget sits in the top right corner of the
// screen's work area, a little in from its edges; on a screen smaller than
// the widget its top left corner stays in sight.
func TestWidgetCorner(t *testing.T) {
	for _, c := range []struct {
		a    area
		w, h int
		x, y int
	}{
		{area{0, 0, 1920, 1080}, 320, 180, 1584, 16},
		{area{1920, 0, 1920, 1080}, 320, 180, 3504, 16}, // a second screen to the right
		{area{0, 40, 1920, 1000}, 320, 180, 1584, 56},   // a bar across the top
		{area{0, 0, 200, 100}, 320, 180, 0, 16},         // smaller than the widget
	} {
		x, y := widgetCorner(c.a, c.w, c.h)
		if x != c.x || y != c.y {
			t.Errorf("widgetCorner(%+v, %d, %d) = %d,%d, want %d,%d", c.a, c.w, c.h, x, y, c.x, c.y)
		}
	}
}

// Only a height the page could really ask for sizes the widget's window.
func TestParseWidgetFit(t *testing.T) {
	for q, want := range map[string]int{"h=180": 180, "h=1": 1, "h=10000": 10000} {
		v, err := url.ParseQuery(q)
		if err != nil {
			t.Fatal(err)
		}
		if h, ok := parseWidgetFit(v); !ok || h != want {
			t.Errorf("parseWidgetFit(%q) = %d, %v, want %d, true", q, h, ok, want)
		}
	}
	for _, q := range []string{"", "h=", "h=abc", "h=0", "h=-5", "h=10001", "h=1.5", "h=180px"} {
		v, err := url.ParseQuery(q)
		if err != nil {
			t.Fatal(err)
		}
		if h, ok := parseWidgetFit(v); ok {
			t.Errorf("parseWidgetFit(%q) = %d, true, want none", q, h)
		}
	}
}

// The widget is left as it was: open or closed, and where, in a file of
// this computer's own. A file that isn't one leaves nothing known.
func TestWidgetStateRoundTrip(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("HOME", dir)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(dir, ".config"))
	if _, ok := readWidgetState(); ok {
		t.Fatal("a folder with no widget.json holds a state")
	}
	if f := widgetFile(); !strings.HasPrefix(f, dir+string(filepath.Separator)) || filepath.Base(f) != "widget.json" {
		t.Fatalf("the widget's state is kept at %q, outside the folder this test gave magpie (%q)", f, dir)
	}
	for _, want := range []widgetState{
		{Open: true, At: []int{1584, 16}},
		{Open: false, At: []int{10, 20}},
		{Open: true},
	} {
		if err := writeWidgetState(want); err != nil {
			t.Fatal(err)
		}
		got, ok := readWidgetState()
		if !ok || !reflect.DeepEqual(got, want) {
			t.Fatalf("read %+v (%v), want %+v", got, ok, want)
		}
	}
	// the state file is the only one there: nothing half-written is left
	// beside it
	entries, err := os.ReadDir(filepath.Dir(widgetFile()))
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if e.Name() != "widget.json" {
			t.Errorf("%s is left beside the widget's state", e.Name())
		}
	}
	// a file that isn't a state: nothing is known, as when there is none
	for _, broken := range []string{"{not json", `{"open": tru`, "[]", "null", ""} {
		if err := os.WriteFile(widgetFile(), []byte(broken), 0o600); err != nil {
			t.Fatal(err)
		}
		if s, ok := readWidgetState(); ok {
			t.Errorf("%q read as %+v, want nothing known", broken, s)
		}
	}
}

// However many asks come at once, the state left on disk is the last one
// asked for.
func TestSaveWidgetStateLeavesTheLastOneOnDisk(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("HOME", dir)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(dir, ".config"))
	for i := 0; i < 50; i++ {
		saveWidgetState(widgetState{Open: i%2 == 0, At: []int{i, i}})
	}
	want := widgetState{Open: false, At: []int{49, 49}}
	// the writing is a goroutine of its own: wait for what it has written
	deadline := time.Now().Add(10 * time.Second)
	for {
		got, ok := readWidgetState()
		if ok && reflect.DeepEqual(got, want) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("on disk %+v (%v), want %+v", got, ok, want)
		}
		time.Sleep(10 * time.Millisecond)
	}
}
