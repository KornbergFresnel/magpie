//go:build !windows && !nogui

package cli

import (
	"runtime"
	"syscall"
	"testing"
	"time"
)

// The terminal closing (SIGHUP) is left to magpie by bubbletea and by Wails
// (ownSignals keeps it), so magpie tui and the app drain the gateway they
// serve, its idle Claude sessions saved, before magpie dies of it: they
// died first, and the next magpie had no session to resume (#7017).
func TestHangupDrainsTheGatewayFirst(t *testing.T) {
	oldRun, oldTUI, oldGUI, oldApp, oldPanel, oldWidget := tuiRun, tuiStop, guiStop, openApp, openPanel, openWidget
	t.Cleanup(func() {
		tuiRun, tuiStop, guiStop, openApp, openPanel, openWidget = oldRun, oldTUI, oldGUI, oldApp, oldPanel, oldWidget
	})
	logs := startLog
	startLog = func(string) {}
	t.Cleanup(func() { startLog = logs })

	// run is the command as it runs, once it has taken SIGINT and SIGTERM
	// back
	opens := map[string]func(run func() error) error{
		"tui": func(run func() error) error {
			tuiRun = func(ready func()) error { ready(); return run() }
			return runTUI()
		},
		"app": func(run func() error) error {
			openApp = func(bool, string) error { ownSignals(); return run() }
			return runGUI(false, "")
		},
		"panel": func(run func() error) error {
			openPanel = func() error { ownSignals(); return run() }
			return runPanel()
		},
	}
	if runtime.GOOS == "linux" {
		// the usage widget's command, on the one system that has it
		opens["widget"] = func(run func() error) error {
			openWidget = func() error { ownSignals(); return run() }
			return runWidget()
		}
	}
	for name, open := range opens {
		t.Run(name, func(t *testing.T) {
			died := deaths(t, syscall.SIGHUP)
			stopped := make(chan struct{})
			stop := func() {
				select {
				case got := <-died:
					t.Errorf("died of %v before the gateway drained", got)
				default:
				}
				close(stopped)
			}
			tuiStop, guiStop = stop, stop
			endProbesOnSignal()
			err := open(func() error {
				send(t, syscall.SIGHUP)
				select {
				case <-stopped:
				case <-time.After(5 * time.Second):
					t.Fatal("SIGHUP never drained the gateway")
				}
				diesOf(t, died, syscall.SIGHUP)
				return nil
			})
			if err != nil {
				t.Fatal(err)
			}
		})
	}
}
