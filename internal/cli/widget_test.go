package cli

import (
	"runtime"
	"strings"
	"testing"
)

// The command is listed in the help, and takes no value of its own.
func TestWidgetInUsage(t *testing.T) {
	if !strings.Contains(usage, "magpie widget") {
		t.Error("the usage doesn't name `magpie widget`")
	}
	if runtime.GOOS == "linux" {
		// a second `magpie widget` toggles the running app's widget, so the
		// command takes nothing after it
		if !servesPages([]string{"widget"}) {
			t.Error("`magpie widget` serves no pages")
		}
	}
}
