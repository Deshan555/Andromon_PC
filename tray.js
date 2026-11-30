// Andromon — the menu bar (macOS) / system tray (Windows, Linux) icon, and running in the background.
// Closing the window hides it instead of quitting, so Automations, AI access (the MCP server), call
// alerts and phone notifications keep working; the icon brings the window back and quits for real.
// Settings › This app › Running in the background: keep running when the window is closed (on at
// first) and start with this computer (off at first, opens hidden).
// The page tells this file what to show in the menu (the phone, rules, AI access) with tray:status,
// and the menu's actions go back to the page as tray:action.
const { app, Tray, Menu, nativeImage, Notification } = require("electron");
const path = require("node:path");

function setupTray(handle, { readSettings, writeSettings, getWindow, iconDir }) {
  let tray = null;
  let quitting = false;
  let status = { phone: "", rules: 0, mcp: false, mcpAvailable: false, assistant: false };
  const cfg = () => {
    const s = readSettings().background || {};
    return { keep: s.keep !== false, told: !!s.told };
  };
  const save = (patch) => writeSettings({ background: { ...(readSettings().background || {}), ...patch } });

  const show = () => {
    const w = getWindow(); if (!w || w.isDestroyed()) return null;
    if (w.isMinimized()) w.restore();
    w.show(); w.focus();
    if (process.platform === "darwin") app.dock?.show();
    return w;
  };
  const act = (action) => { const w = show(); if (w) w.webContents.send("tray:action", action); };

  function icon() {
    const mac = process.platform === "darwin";
    const img = nativeImage.createFromPath(path.join(iconDir, mac ? "trayTemplate.png" : "tray.png"));
    if (mac) img.setTemplateImage(true); // drawn in black; macOS colours it for a light or dark menu bar
    return img;
  }

  function menu() {
    const w = getWindow();
    const visible = !!w && !w.isDestroyed() && w.isVisible();
    return Menu.buildFromTemplate([
      { label: visible ? "Show Andromon" : "Open Andromon", click: show },
      { type: "separator" },
      { label: status.phone ? `Phone: ${status.phone}` : "No phone connected", enabled: false },
      { label: status.rules ? `Automations: ${status.rules} rule${status.rules === 1 ? "" : "s"} on` : "Automations: none on", enabled: false },
      ...(status.mcpAvailable ? [{ label: "AI access (MCP server)", type: "checkbox", checked: !!status.mcp, click: () => act("toggle-mcp") }] : []),
      { type: "separator" },
      { label: "Search everything…", accelerator: process.platform === "darwin" ? "Cmd+K" : "Ctrl+K", click: () => act("search") },
      ...(status.assistant ? [{ label: "Ask your phone…", accelerator: process.platform === "darwin" ? "Cmd+J" : "Ctrl+J", click: () => act("assistant") }] : []),
      { label: "Automations", click: () => act("automations") },
      { type: "separator" },
      { label: "Keep running when the window is closed", type: "checkbox", checked: cfg().keep, click: (item) => { save({ keep: item.checked }); } },
      { label: "Settings…", click: () => act("settings") },
      { type: "separator" },
      { label: "Quit Andromon", accelerator: process.platform === "darwin" ? "Cmd+Q" : undefined, click: () => { quitting = true; app.quit(); } },
    ]);
  }
  const refresh = () => {
    if (!tray) return;
    tray.setToolTip(status.phone ? `Andromon · ${status.phone}` : "Andromon · no phone connected");
    tray.setContextMenu(menu()); // Windows and Linux show it on right-click; macOS on any click
  };

  function create() {
    if (tray) return;
    tray = new Tray(icon());
    // Windows and Linux: a click on the icon opens the window; the menu is on right-click.
    if (process.platform !== "darwin") tray.on("click", show);
    refresh();
  }

  // The window's close button: hide it and keep running, unless the person is quitting.
  function onClose(e, win) {
    if (quitting || !cfg().keep) return;
    e.preventDefault();
    win.hide();
    if (process.platform === "darwin") app.dock?.hide(); // only the menu bar icon is left
    refresh();
    if (!cfg().told) {
      save({ told: true });
      if (Notification.isSupported()) new Notification({
        title: "Andromon is still running",
        body: process.platform === "darwin"
          ? "Automations and AI access keep working. Open or quit Andromon from its icon in the menu bar."
          : "Automations and AI access keep working. Open or quit Andromon from its icon in the system tray.",
        silent: true,
      }).show();
    }
  }

  app.on("before-quit", () => { quitting = true; });

  handle("tray:status", (_e, s) => {
    status = { phone: String(s?.phone || "").slice(0, 60), rules: Number(s?.rules) || 0, mcp: !!s?.mcp, mcpAvailable: !!s?.mcpAvailable, assistant: !!s?.assistant };
    refresh(); return true;
  });
  // Starting with the computer: macOS and Windows, and only for the installed app (a development run would
  // register Electron itself).
  const canLogin = () => app.isPackaged && process.platform !== "linux";
  handle("tray:settings", () => ({ ...cfg(), openAtLogin: canLogin() && app.getLoginItemSettings().openAtLogin, canLogin: canLogin(), platform: process.platform }));
  handle("tray:setKeep", (_e, on) => { save({ keep: !!on }); refresh(); return cfg().keep; });
  handle("tray:setOpenAtLogin", (_e, on) => {
    if (!canLogin()) throw new Error(process.platform === "linux" ? "On Linux, add Andromon to your desktop's startup applications instead." : "Only the installed Andromon can start with the computer.");
    // Started with the computer, Andromon opens hidden (only the icon), when background running is on.
    app.setLoginItemSettings({ openAtLogin: !!on, openAsHidden: true, args: ["--hidden"] });
    return app.getLoginItemSettings().openAtLogin;
  });

  return {
    create,
    onClose,
    show,
    refresh,
    // Started at login with --hidden (Windows, Linux) or as a hidden login item (macOS): stay in the tray.
    startHidden: () => cfg().keep && (process.argv.includes("--hidden") || !!app.getLoginItemSettings().wasOpenedAsHidden),
    quit: () => { quitting = true; app.quit(); },
  };
}

module.exports = { setupTray };
