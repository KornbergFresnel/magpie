//go:build !nogui

package cli

import (
	"strings"
	"testing"
)

// `magpie widget` on a system with no usage widget says so and starts
// nothing, rather than opening an app that would show none.
func TestWidgetOnly(t *testing.T) {
	if err := widgetOnly("linux"); err != nil {
		t.Errorf("Linux has the usage widget: %v", err)
	}
	for _, goos := range []string{"darwin", "windows", "freebsd"} {
		err := widgetOnly(goos)
		if err == nil {
			t.Fatalf("%s: no error, want one", goos)
		}
		if !strings.Contains(err.Error(), "Linux only") {
			t.Errorf("%s: %q doesn't say the widget is Linux only", goos, err)
		}
	}
}
