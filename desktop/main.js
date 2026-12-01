
const { app, BrowserWindow, Menu, nativeImage, screen, Tray } = require("electron");
const { spawn } = require("node:child_process");
const { appendFileSync, existsSync, mkdirSync, readFileSync } = require("node:fs");
const { dirname, join, resolve } = require("node:path");
const http = require("node:http");

const ROOT = process.env.WORLD_ROOT
  ? resolve(process.env.WORLD_ROOT)
  : app.isPackaged
    ? resolve(dirname(process.execPath), "..", "..", "..")
    : resolve(__dirname, "..");

const CONFIG = JSON.parse(readFileSync(join(__dirname, "config.json"), "utf8"));

const LOG_FILE = join(ROOT, "var", "desktop-shell.log");

for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.("error", () => {});
}

function log(line) {
  const stamped = `${new Date().toISOString()} ${line}`;
  try {
    console.log(stamped);
  } catch {
  }
  try {
    mkdirSync(dirname(LOG_FILE), { recursive: true });
    appendFileSync(LOG_FILE, stamped + "\n");
  } catch {
  }
}

function llamaArgs() {
  return [
    "-m", CONFIG.modelPath,
    "-ngl", "99",
    "-c", "32768",
    "-ctk", "q8_0",
    "-ctv", "q8_0",
    "-fa", "on",
    "--device", "CUDA0",
    "--jinja",
    "--host", "127.0.0.1",
    "--port", String(CONFIG.modelPort),
  ];
}

function buildWindowPlan() {
  const primary = screen.getPrimaryDisplay();
  const displays = screen.getAllDisplays();
  const secondary = displays.find((display) => display.id !== primary.id) || primary;
  const width = Math.min(secondary.bounds.width, primary.workArea.width);
  const height = Math.min(secondary.bounds.height, primary.workArea.height);
  return {
    rect: {
      x: Math.round(primary.workArea.x + (primary.workArea.width - width) / 2),
      y: Math.round(primary.workArea.y + (primary.workArea.height - height) / 2),
      width,
      height,
    },
    target: primary.label || String(primary.id),
    displays: displays.map((display) => ({
      id: display.id,
      label: display.label,
      primary: display.id === primary.id,
      bounds: display.bounds,
      workArea: display.workArea,
      scaleFactor: display.scaleFactor,
    })),
  };
}

function probe(url, timeoutMs = 1500) {
  return new Promise((resolveProbe) => {
    const request = http.get(url, { timeout: timeoutMs }, (response) => {
      response.resume();
      resolveProbe(response.statusCode >= 200 && response.statusCode < 500);
    });
    request.on("timeout", () => {
      request.destroy();
      resolveProbe(false);
    });
    request.on("error", () => resolveProbe(false));
  });
}

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function waitFor(url, label, timeoutMs) {
  const startedAt = Date.now();
  let lastNote = 0;
  while (Date.now() - startedAt < timeoutMs) {
    if (await probe(url)) {
      log(`[world] ${label}: ready after ${((Date.now() - startedAt) / 1000).toFixed(1)}s (${url})`);
      return true;
    }
    if (Date.now() - lastNote > 5000) {
      lastNote = Date.now();
      log(`[world] ${label}: still waiting ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
    }
    await sleep(500);
  }
  log(`[world] ${label}: TIMEOUT after ${(timeoutMs / 1000).toFixed(0)}s (${url})`);
  return false;
}

const owned = new Map();

function own(child, kind) {
  owned.set(child, kind);
  log(`[world] ${kind}: spawned pid=${child.pid}`);
  child.stdout?.on("data", (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (line.trim().length > 0) log(`[${kind}] ${line}`);
    }
  });
  child.stderr?.on("data", (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (line.trim().length > 0) log(`[${kind}!] ${line}`);
    }
  });
  child.on("exit", (code, signal) => {
    log(`[world] ${kind}: exited pid=${child.pid} code=${code} signal=${signal}`);
    owned.delete(child);
  });
  child.on("error", (error) => {
    log(`[world] ${kind}: spawn error ${error.code ?? ""} ${error.message}`);
    owned.delete(child);
  });
}

async function ensureModel() {
  const health = `http://127.0.0.1:${CONFIG.modelPort}/health`;
  if (await probe(health)) {
    log(`[world] model: ${health} already up -> reuse, not owned (quit will leave it running)`);
    return { ok: true, owned: false };
  }
  if (!existsSync(CONFIG.llamaServerPath)) {
    log(`[world] model: llama-server not found at ${CONFIG.llamaServerPath}`);
    return { ok: false, owned: false };
  }
  log(`[world] model: ${health} is empty -> spawning llama-server`);
  const child = spawn(CONFIG.llamaServerPath, llamaArgs(), {
    cwd: dirname(CONFIG.llamaServerPath),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  own(child, "llama-server");
  const ok = await waitFor(health, "model", 240_000);
  return { ok, owned: ok };
}

async function ensureSim() {
  const stateUrl = `http://127.0.0.1:${CONFIG.simPort}/state`;
  if (await probe(stateUrl)) {
    log(`[world] sim: ${stateUrl} already up -> reuse, not owned`);
    return { ok: true, owned: false };
  }
  const entry = join(ROOT, "var", "sim-build", "sim", "run.js");
  if (!existsSync(entry)) {
    log(`[world] sim: entry not found at ${entry} (run "pnpm sim:build" or set WORLD_ROOT)`);
    return { ok: false, owned: false };
  }
  const args = [entry, ...CONFIG.simArgs];
  log(`[world] sim: ${stateUrl} is empty -> spawning node ${args.map((a) => a.replace(ROOT, ".")).join(" ")} (cwd ${ROOT})`);
  const child = spawn(process.env.WORLD_NODE || "node", args, {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    env: { ...process.env },
  });
  own(child, "sim");
  const ok = await waitFor(stateUrl, "sim", 120_000);
  return { ok, owned: ok };
}

let win = null;
let tray = null;
let quitting = false;

const DRAG_CSS = `
  #__drag {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    height: 26px;
    margin: 0;
    padding: 0;
    -webkit-app-region: drag;
    z-index: 2147483647;
  }
  #__drag > * { -webkit-app-region: no-drag; }
  /* keep in step with the 26px on #__drag above */
  html.shell-drag body { padding-top: calc(26px + var(--line-height, 1.2rem)) !important; }
  ::-webkit-scrollbar { width: 0; height: 0; }
  html { scrollbar-width: none; }
  html.shell-waiting, html.shell-waiting body { overflow: hidden; margin: 0; }
`;

const DRAG_JS = `(() => {
  if (location.protocol === "file:") document.documentElement.classList.add("shell-waiting");
  if (!document.getElementById('__drag')) {
    const bar = document.createElement('div');
    bar.id = '__drag';
    document.body.append(bar);
    document.documentElement.classList.add('shell-drag');
  }
  const legacy = document.getElementById('shell-drag');
  if (legacy) legacy.style.display = 'none';
  const bar = document.getElementById('__drag');
  const rect = bar.getBoundingClientRect();
  const at = document.elementFromPoint(Math.round(window.innerWidth / 2), 5);
  return JSON.stringify({
    url: location.href,
    elementAtTop: at ? at.tagName + (at.id ? '#' + at.id : '') : null,
    appRegion: at ? getComputedStyle(at).getPropertyValue('-webkit-app-region') : null,
    barRegion: getComputedStyle(bar).getPropertyValue('-webkit-app-region'),
    barRect: [rect.x, rect.y, rect.width, rect.height],
    barChildren: bar.children.length,
    bodyPadTop: getComputedStyle(document.body).paddingTop,
  });
})()`;

async function dressWindow(contents) {
  try {
    // Only the Electron window gets this; the same page in a browser is untouched.
    await contents.insertCSS(DRAG_CSS);
    const report = await contents.executeJavaScript(DRAG_JS);
    log(`[shell] drag: ${report}`);
  } catch (error) {
    log(`[shell] drag injection failed: ${error?.message ?? error}`);
  }
}

function createWindow(plan) {
  win = new BrowserWindow({
    ...plan.rect,
    minWidth: 800,
    minHeight: 600,
    frame: false,
    resizable: true,
    skipTaskbar: true,
    alwaysOnTop: false,
    backgroundColor: "#f7f7f5",
    show: false,
    icon: join(__dirname, "assets", "ariaworld.ico"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.webContents.on("console-message", (event) => {
    const text = event?.message ?? "";
    if (text.length > 0) log(`[renderer] ${text}`);
  });
  win.webContents.on("did-fail-load", (_event, code, description, url) => {
    log(`[world] renderer load failed code=${code} ${description} ${url}`);
  });
  win.webContents.on("did-finish-load", () => {
    void dressWindow(win.webContents);
  });
  win.once("ready-to-show", () => {
    win.show();
    log(`[world] window shown bounds=${JSON.stringify(win.getBounds())}`);
  });
  win.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      win.hide();
      log("[world] window close -> hidden (still running; quit from the tray)");
    }
  });
  win.on("closed", () => {
    win = null;
    updateTrayMenu();
  });
  win.on("show", () => updateTrayMenu());
  win.on("hide", () => updateTrayMenu());
  return win;
}

function openConsole() {
  if (!win || win.isDestroyed()) {
    log("[world] tray: no window to show");
    updateTrayMenu();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  log("[world] tray: console shown");
  updateTrayMenu();
}

function hideConsole() {
  if (win && !win.isDestroyed()) win.hide();
  log("[world] tray: console hidden (process keeps running)");
  updateTrayMenu();
}

function quitFromTray() {
  quitting = true;
  log("[world] tray: quit requested");
  app.quit();
}

function reloadPage() {
  if (!win || win.isDestroyed()) {
    log("[world] tray: no window to reload");
    updateTrayMenu();
    return;
  }
  win.webContents.reload();
  log("[world] tray: page reload requested");
}

function updateTrayMenu() {
  if (!tray) return;
  const open = Boolean(win && !win.isDestroyed() && win.isVisible());
  const template = [
    {
      label: open ? "Close console" : "Open console",
      click: () => (open ? hideConsole() : openConsole()),
    },
    { label: "Reload page", click: () => reloadPage() },
    { type: "separator" },
    { label: "Quit Aria's World", click: () => quitFromTray() },
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
  tray.setToolTip(open ? "Aria's World · running" : "Aria's World · hidden");
  log(`[world] tray: menu updated (window open=${open})`);
}

function createTray() {
  const iconPath = join(__dirname, "assets", "ariaworld.ico");
  const image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) log(`[world] tray icon could not be loaded: ${iconPath}`);
  tray = new Tray(image);
  tray.setToolTip("Aria's World");
  updateTrayMenu();
  tray.on("click", () => openConsole());
  tray.on("double-click", () => openConsole());
  log(`[world] tray: created (icon empty=${image.isEmpty()}, path=${iconPath})`);
  return tray;
}

async function boot() {
  log(`[world] starting Aria's World shell (packaged=${app.isPackaged} root=${ROOT})`);
  const plan = buildWindowPlan();
  log(`[world] window plan rect=${JSON.stringify(plan.rect)} target=${plan.target}`);
  log(`[world] displays=${JSON.stringify(plan.displays)}`);
  createWindow(plan);
  createTray();

  await win.loadFile(join(__dirname, "waiting.html"));

  const model = await ensureModel();
  const sim = await ensureSim();
  if (!model.ok || !sim.ok) {
    log(`[world] not ready (model=${model.ok ? "ok" : "fail"} sim=${sim.ok ? "ok" : "fail"}) -> staying on waiting.html`);
    return;
  }
  const url = `http://127.0.0.1:${CONFIG.simPort}/`;
  log(`[world] loading ${url}`);
  await win.loadURL(url);
  log(`[world] loaded ${url}`);
}

app.whenReady().then(() => {
  boot().catch((error) => log(`[world] boot failed: ${error?.stack ?? error}`));
});

app.on("window-all-closed", () => {
  log("[world] all windows closed -> staying alive in the tray");
});

app.on("before-quit", () => {
  if (owned.size === 0) log("[world] quit: nothing owned, leaving model/sim alone");
  for (const [child, kind] of owned) {
    log(`[world] quit: killing owned ${kind} pid=${child.pid}`);
    try {
      child.kill();
    } catch (error) {
      log(`[world] quit: kill ${kind} failed ${error.message}`);
    }
  }
});
