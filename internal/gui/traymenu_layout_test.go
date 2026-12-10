//go:build !nogui

package gui

import (
	"runtime"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// Quit is a group of its own in the tray menu: right under "Restart to
// Update" with no line between, a click meant for the update quit magpie
// instead (258a14 on X, Windows). The usage widget's line, where the
// desktop has one (Linux), stands with "Open magpie" above the first line.
func TestTrayMenuQuitStandsApart(t *testing.T) {
	l := trayMenuLabels("zh", "0.1.500", "0.1.501", false)
	widget := trayText("zh", "Open usage widget")
	for _, tc := range []struct {
		name, widget string
		want         []string
	}{
		{"other desktops", "", []string{l.open, "---", l.pause, "---", l.version, l.restart, "---", l.quit}},
		{"linux", widget, []string{l.open, widget, "---", l.pause, "---", l.version, l.restart, "---", l.quit}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			menu := application.NewMenu()
			it := layTrayMenu(menu, l, tc.widget)
			var lines []string
			for i := 0; menu.ItemAt(i) != nil; i++ {
				if m := menu.ItemAt(i); m.IsSeparator() {
					lines = append(lines, "---")
				} else {
					lines = append(lines, m.Label())
				}
			}
			want := tc.want
			if len(lines) != len(want) {
				t.Fatalf("tray menu = %q, want %q", lines, want)
			}
			for i := range want {
				if lines[i] != want[i] {
					t.Fatalf("tray menu = %q, want %q", lines, want)
				}
			}
			if it.quit != menu.ItemAt(len(want)-1) || it.restart != menu.ItemAt(len(want)-3) {
				t.Error("layTrayMenu's items aren't the lines it laid out")
			}
			if it.version.Enabled() {
				t.Error("the version line can be clicked")
			}
			if tc.widget == "" {
				if it.widget != nil {
					t.Error("a menu with no widget line has a widget item")
				}
				return
			}
			if it.widget == nil || it.widget != menu.ItemAt(1) {
				t.Error("the widget's line isn't the one under Open magpie")
			}
		})
	}
}

// The tray menu's widget line says what a click on it does now, in the
// menu's language, and only where there is a widget (Linux).
func TestTrayWidgetLine(t *testing.T) {
	for _, lang := range []string{"zh", "zh-TW", "ja", "de"} {
		for _, open := range []bool{false, true} {
			key := "Open usage widget"
			if open {
				key = "Close usage widget"
			}
			want := ""
			if widgetOn(runtime.GOOS) {
				want = trayText(lang, key)
			}
			if got := trayWidgetLine(lang, open); got != want {
				t.Errorf("trayWidgetLine(%q, %v) = %q, want %q", lang, open, got, want)
			}
		}
	}
	// every language says both, in its own words
	for lang, words := range trayWords {
		for _, key := range []string{"Open usage widget", "Close usage widget"} {
			if words[key] == "" {
				t.Errorf("%s has no %q", lang, key)
			}
		}
	}
}
