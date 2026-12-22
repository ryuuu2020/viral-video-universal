const { app, BrowserWindow, shell, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const net = require("net");
const os = require("os");
const { spawn } = require("child_process");

let serverProcess = null;
let mainWindow = null;
let serverLog = "";

function enrichPath() {
  const home = os.homedir();
  const extra = [
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".kimi-code", "bin"),
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  const current = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  process.env.PATH = [...new Set([...current, ...extra])].join(path.delimiter);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function startServer(port, dataDir) {
  const appRoot = app.isPackaged ? path.join(process.resourcesPath, "app") : path.join(__dirname, "..");
  const serverEntry = path.join(appRoot, "dist-server", "index.mjs");
  const env = {
    ...process.env,
    PORT: String(port),
    VIRAL_DATA_DIR: dataDir,
    VIRAL_APP_VERSION: app.getVersion(),
    VIRAL_UPDATE_REPO: process.env.VIRAL_UPDATE_REPO || "ryuuu2020/viral-video-universal",
    NODE_ENV: "production",
    SERVE_STATIC: "1",
    VIRAL_STATIC_DIR: path.join(appRoot, "dist"),
    ELECTRON_RUN_AS_NODE: "1",
  };
  const child = spawn(process.execPath, [serverEntry], { env, cwd: appRoot, stdio: ["ignore", "pipe", "pipe"] });
  const capture = (chunk) => {
    serverLog = (serverLog + chunk.toString()).slice(-6000);
  };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  child.on("exit", (code) => {
    if (code && !app.isQuitting) console.error(`服务进程退出（${code}）\n${serverLog}`);
  });
  return child;
}

async function waitForServer(base, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return true;
    } catch { /* still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  return false;
}

async function createWindow() {
  const dataDir = process.env.VIRAL_DATA_DIR || path.join(app.getPath("userData"), "data");
  fs.mkdirSync(dataDir, { recursive: true });
  let url = process.env.VIRAL_DEV_URL;
  if (!url) {
    const port = await freePort();
    serverProcess = startServer(port, dataDir);
    const base = `http://127.0.0.1:${port}`;
    const ready = await waitForServer(base);
    if (!ready) {
      dialog.showErrorBox("爆款视频分析启动失败", `本地服务没有就绪。\n\n${serverLog || "没有日志"}`);
      app.quit();
      return;
    }
    url = base;
    console.log(`[viral] 本地服务已就绪：${base}`);
  }
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1080,
    minHeight: 700,
    title: "爆款视频分析",
    backgroundColor: "#f6f4ee",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//.test(target)) void shell.openExternal(target);
    return { action: "deny" };
  });
  await mainWindow.loadURL(url);
  mainWindow.on("closed", () => { mainWindow = null; });
  console.log(`[viral] 窗口已加载：${url}`);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(async () => {
    enrichPath();
    await createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) void createWindow();
    });
  });
  app.on("before-quit", () => {
    app.isQuitting = true;
    if (serverProcess && !serverProcess.killed) {
      serverProcess.kill("SIGTERM");
      serverProcess = null;
    }
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
