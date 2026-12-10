//go:build !nogui

package cli

import (
	"errors"
	"log"
	"runtime"

	"github.com/yetone/magpie/internal/applog"
	"github.com/yetone/magpie/internal/gui"
	"github.com/yetone/magpie/internal/proc"
)

const hasGUI = true

// runGUI starts the desktop app, writing its log to a file (startLog).
func runGUI(showMain bool, link string) error {
	startLog("app")
	// SIGHUP, which Wails leaves to magpie, drains the gateway first
	defer stopGatewayOnSignal(guiStop)()
	return openApp(showMain, link)
}

// openApp starts the desktop app; a var so a test can stand in for it.
// The app may have been opened from the Finder, with none of the PATH a
// terminal has.
var openApp = func(showMain bool, link string) error {
	proc.UserPath()
	gui.Started = ownSignals // once Wails handles them: it quits through OnShutdown
	return gui.Run(version, showMain, link)
}

// runOpened starts the app as magpie opened with no arguments (the
// Finder, the Dock, the Start menu, an updater): its window, unless
// Settings › General › Advanced › Show window when magpie opens is Off.
func runOpened() error {
	gui.PlainOpen = true
	return runGUI(true, "")
}

// runWindow starts the app with its window open on view ("" for the first
// tab).
func runWindow(view string) error {
	gui.OpenView = view
	return runGUI(true, "")
}

// runUninstallWindow starts the app with its window on Settings ›
// Uninstall magpie, asking, or brings the running one's there: what
// Windows' Installed apps runs for magpie's Uninstall.
func runUninstallWindow() error {
	gui.OpenUninstall = true
	return runGUI(true, "")
}

// runPanel starts the app with its quick panel open, or toggles the panel
// of the one already running.
func runPanel() error {
	startLog("panel")
	defer stopGatewayOnSignal(guiStop)() // as runGUI's
	return openPanel()
}

// openPanel starts the app with its panel open; a var so a test can stand
// in for it.
var openPanel = func() error {
	proc.UserPath()
	gui.OpenPanel = true
	gui.Started = ownSignals // once Wails handles them: it quits through OnShutdown
	return gui.Run(version, false, "")
}

// runWidget starts the app with its usage widget open, or toggles the
// widget of the one already running.
func runWidget() error {
	if err := widgetOnly(runtime.GOOS); err != nil {
		return err
	}
	startLog("widget")
	defer stopGatewayOnSignal(guiStop)() // as runGUI's
	return openWidget()
}

// widgetOnly refuses a system with no usage widget (anything but Linux)
// rather than starting an app that would show none.
func widgetOnly(goos string) error {
	if goos == "linux" {
		return nil
	}
	return errors.New("the usage widget is Linux only; `magpie panel` opens the quick panel")
}

// openWidget starts the app with its usage widget open; a var so a test
// can stand in for it.
var openWidget = func() error {
	proc.UserPath()
	gui.OpenWidget = true
	gui.Started = ownSignals // once Wails handles them: it quits through OnShutdown
	return gui.Run(version, false, "")
}

// startLog has the app write its log to a file as well as stderr
// (applog): opened from the Finder, the Dock or the Start menu it has no
// terminal, and what it logged went nowhere (rayem1w on X). A var so a
// test can tell runGUI starts it without starting the app.
var startLog = func(how string) {
	if _, err := applog.Start(version, how); err != nil {
		log.Println("log:", err)
	}
}

// guiStop is gui.StopServing; a var so tests can stand in for it.
var guiStop = gui.StopServing
