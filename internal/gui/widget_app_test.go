//go:build !nogui

package gui

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// The widget is a frameless window of its own page, made hidden, that stays
// above the others where the desktop can keep one there, and stays up when
// it loses the focus or Escape is pressed: that is what makes it a widget
// rather than the panel. It is solid, as the panel is on Linux (#1803).
func TestWidgetOptions(t *testing.T) {
	o := widgetOptions("&theme=dark", 320, 180, 1.25, true)
	if o.Name != "widget" || o.URL != "/widget.html?mode=widget&theme=dark" {
		t.Errorf("widget window %q is at %q", o.Name, o.URL)
	}
	if o.Width != 320 || o.Height != 180 || o.Zoom != 1.25 || !o.Hidden {
		t.Errorf("widget window = %d×%d at zoom %v, hidden %v", o.Width, o.Height, o.Zoom, o.Hidden)
	}
	if !o.Frameless || !o.AlwaysOnTop || !o.DisableResize || o.BackgroundType != application.BackgroundTypeSolid {
		t.Errorf("widget window = frameless %v on top %v fixed %v background %v, want a solid, frameless, fixed window on top",
			o.Frameless, o.AlwaysOnTop, o.DisableResize, o.BackgroundType)
	}
	if o.HideOnFocusLost || o.HideOnEscape {
		t.Errorf("the widget hides on lost focus (%v) or Escape (%v), as the panel does", o.HideOnFocusLost, o.HideOnEscape)
	}
	// where a window can't stay above the others (a Wayland session), it
	// isn't asked to
	if o := widgetOptions("", 320, 180, 1, false); o.AlwaysOnTop {
		t.Error("the widget is asked to stay on top where it can't")
	}
}
