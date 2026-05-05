const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execFile } = require('child_process');
const {
  createDefaultConfig,
  normalizeConfig,
  parseIni,
  splitList,
  stringifyIni
} = require('./lib/config');
const { recognizeTargetsInWorkers } = require('./lib/parallel-recognition');

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');
app.commandLine.appendSwitch('disable-gpu-sandbox');

let mainWindow;
let currentConfig;
let apiServer;
let apiState = { running: false, url: '', error: '' };
let latestScreenshot = null;
let latestApiResult = {
  code: 204,
  message: 'no_result',
  data: null,
  updatedAt: null
};

function logRuntime(message, error) {
  const target = path.join(process.cwd(), 'runtime.log');
  const detail = error
    ? `${message}\n${error.stack || error.message || String(error)}`
    : message;
  try {
    fs.appendFileSync(target, `[${new Date().toISOString()}] ${detail}\n`, 'utf8');
  } catch {
    // Logging must never prevent the app from starting.
  }
}

process.on('uncaughtException', (error) => {
  logRuntime('uncaughtException', error);
});

process.on('unhandledRejection', (error) => {
  logRuntime('unhandledRejection', error);
});

function getBaseDir() {
  return app.isPackaged ? path.dirname(process.execPath) : __dirname;
}

function getResDir() {
  const external = path.join(getBaseDir(), 'res');
  if (fs.existsSync(external)) return external;
  if (app.isPackaged) return path.join(process.resourcesPath, 'res');
  return path.join(__dirname, 'res');
}

function getAdbDefaultPath() {
  const baseDir = getBaseDir();
  const candidates = [
    path.join(baseDir, 'platform-tools', 'adb.exe'),
    path.join(baseDir, 'platform-tools', 'platform-tools', 'adb.exe'),
    app.isPackaged ? path.join(process.resourcesPath, 'platform-tools', 'adb.exe') : '',
    path.join(__dirname, 'platform-tools', 'platform-tools', 'adb.exe')
  ];
  return candidates.find((item) => item && fs.existsSync(item)) || candidates[0];
}

function getConfigPath() {
  return path.join(getBaseDir(), 'config.ini');
}

function getPathBundle() {
  return {
    baseDir: getBaseDir(),
    resDir: getResDir(),
    adbPath: getAdbDefaultPath()
  };
}

function sendEvent(type, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('app:event', { type, payload });
}

function listResImages() {
  const resDir = getResDir();
  try {
    return fs
      .readdirSync(resDir)
      .filter((name) => /\.(png|jpg|jpeg|bmp|webp)$/i.test(name))
      .map((name) => path.join(resDir, name));
  } catch {
    return [];
  }
}

function normalizeFlatConfig(input) {
  const defaults = createDefaultConfig(getPathBundle());
  const raw = {
    general: {
      screenshotFrequencyMs: input.screenshotFrequencyMs,
      recognitionFrequencyMs: input.recognitionFrequencyMs,
      apiHost: input.apiHost,
      apiPort: input.apiPort,
      matchThreshold: input.matchThreshold
    },
    adb: {
      adbPath: input.adbPath,
      remoteScreenshotPath: input.remoteScreenshotPath,
      localScreenshotDir: input.localScreenshotDir
    },
    recognition: {
      targetImages: Array.isArray(input.targetImages)
        ? input.targetImages.join(';')
        : input.targetImages,
      sourceTestImage: input.sourceTestImage
    }
  };
  return normalizeConfig(raw, defaults, getBaseDir());
}

function loadConfig() {
  const configPath = getConfigPath();
  const defaults = createDefaultConfig(getPathBundle());
  if (!fs.existsSync(configPath)) {
    fs.writeFileSync(configPath, stringifyIni(defaults), 'utf8');
  }
  const raw = parseIni(fs.readFileSync(configPath, 'utf8'));
  currentConfig = normalizeConfig(raw, defaults, getBaseDir());
  fs.mkdirSync(currentConfig.localScreenshotDir, { recursive: true });
  return currentConfig;
}

function saveConfig(input) {
  const normalized = normalizeFlatConfig(input);
  fs.mkdirSync(normalized.localScreenshotDir, { recursive: true });
  fs.writeFileSync(getConfigPath(), stringifyIni(normalized), 'utf8');
  currentConfig = normalized;
  restartApiServer(normalized);
  return normalized;
}

function execFilePromise(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        timeout: options.timeout || 15000,
        windowsHide: true,
        cwd: options.cwd || getBaseDir()
      },
      (error, stdout, stderr) => {
        if (error) {
          error.stdout = stdout;
          error.stderr = stderr;
          reject(error);
          return;
        }
        resolve({ stdout, stderr });
      }
    );
  });
}

function ensureAdb(adbPath) {
  const target = adbPath || currentConfig?.adbPath || getAdbDefaultPath();
  if (!fs.existsSync(target)) {
    throw new Error(`ADB not found: ${target}`);
  }
  return target;
}

async function getAdbStatus(input = {}) {
  const adbPath = ensureAdb(input.adbPath);
  const { stdout, stderr } = await execFilePromise(adbPath, ['devices'], { timeout: 9000 });
  const devices = stdout
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [serial, status] = line.split(/\s+/);
      return { serial, status };
    });

  return {
    adbPath,
    ok: devices.some((device) => device.status === 'device'),
    devices,
    stdout,
    stderr
  };
}

function timestampName() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join('');
}

async function captureScreenshot(input = {}) {
  const config = normalizeFlatConfig({ ...currentConfig, ...input });
  const adbPath = ensureAdb(config.adbPath);
  fs.mkdirSync(config.localScreenshotDir, { recursive: true });
  const fileName = `screen_${timestampName()}.png`;
  const localPath = path.join(config.localScreenshotDir, fileName);

  await execFilePromise(adbPath, ['shell', 'screencap', '-p', config.remoteScreenshotPath], {
    timeout: 15000
  });
  await execFilePromise(adbPath, ['pull', config.remoteScreenshotPath, localPath], {
    timeout: 20000
  });

  latestScreenshot = {
    path: localPath,
    remotePath: config.remoteScreenshotPath,
    time: new Date().toISOString()
  };
  sendEvent('screenshot', latestScreenshot);
  return latestScreenshot;
}

function jsonResponse(response, status, payload) {
  const body = JSON.stringify(payload, null, 2);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store'
  });
  response.end(body);
}

function restartApiServer(config) {
  if (apiServer) {
    const oldServer = apiServer;
    apiServer = null;
    oldServer.close(() => restartApiServer(config));
    return;
  }

  const bindConfig = config || currentConfig || loadConfig();
  apiState = { running: false, url: '', error: '' };

  apiServer = http.createServer((request, response) => {
    if (request.method === 'OPTIONS') {
      jsonResponse(response, 200, { ok: true });
      return;
    }

    const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    if (url.pathname === '/' || url.pathname === '/health') {
      jsonResponse(response, 200, {
        ok: true,
        service: 'ADB Logo Recognizer',
        api: apiState
      });
      return;
    }

    if (url.pathname === '/status') {
      jsonResponse(response, 200, {
        ok: true,
        api: apiState,
        latestScreenshot,
        latestResult: latestApiResult
      });
      return;
    }

    if (url.pathname === '/result' || url.pathname === '/recognition') {
      jsonResponse(response, 200, latestApiResult);
      return;
    }

    jsonResponse(response, 404, {
      code: 404,
      message: 'not_found',
      data: null
    });
  });

  apiServer.on('error', (error) => {
    apiState = { running: false, url: '', error: error.message };
    logRuntime(`api server error: ${error.message}`);
    sendEvent('api-status', apiState);
  });

  apiServer.listen(bindConfig.apiPort, bindConfig.apiHost, () => {
    apiState = {
      running: true,
      url: `http://${bindConfig.apiHost}:${bindConfig.apiPort}`,
      error: ''
    };
    sendEvent('api-status', apiState);
  });
}

function buildApiResult(result) {
  const detected = result.recognized && result.recognized !== '未识别';
  return {
    code: detected ? 200 : 204,
    message: detected ? 'detected' : 'not_detected',
    data: result,
    updatedAt: new Date().toISOString()
  };
}

async function recognizeImage(input = {}) {
  const config = normalizeFlatConfig({ ...currentConfig, ...input });
  const sourcePath =
    input.sourcePath ||
    latestScreenshot?.path ||
    config.sourceTestImage;
  const targetImages = splitList(input.targetImages || config.targetImages);

  const result = await recognizeTargetsInWorkers({
    sourcePath,
    templatePaths: targetImages,
    threshold: Number(input.threshold ?? config.matchThreshold)
  });

  latestApiResult = buildApiResult(result);
  sendEvent('recognition-result', latestApiResult);
  return latestApiResult;
}

function fileToDataUrl(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }
  const extension = path.extname(filePath).toLowerCase();
  const mime =
    extension === '.jpg' || extension === '.jpeg'
      ? 'image/jpeg'
      : extension === '.webp'
        ? 'image/webp'
        : 'image/png';
  const data = fs.readFileSync(filePath).toString('base64');
  return `data:${mime};base64,${data}`;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 1040,
    minHeight: 720,
    title: 'ADB Logo Recognizer',
    backgroundColor: '#f4f7fb',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

function startRuntime() {
  if (currentConfig) return;
  currentConfig = loadConfig();
  restartApiServer(currentConfig);
}

function onReady() {
  startRuntime();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

if (app.isReady()) {
  onReady();
} else {
  app.on('ready', onReady);
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (apiServer) apiServer.close();
});

ipcMain.handle('app:init', async () => ({
  config: currentConfig || loadConfig(),
  configPath: getConfigPath(),
  resImages: listResImages(),
  apiState,
  latestScreenshot,
  latestApiResult,
  paths: getPathBundle()
}));

ipcMain.handle('config:load', async () => ({
  config: loadConfig(),
  configPath: getConfigPath(),
  resImages: listResImages()
}));

ipcMain.handle('config:save', async (_event, config) => ({
  config: saveConfig(config),
  configPath: getConfigPath(),
  resImages: listResImages()
}));

ipcMain.handle('dialog:pick-file', async (_event, options = {}) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: options.title || '选择文件',
    properties: options.properties || ['openFile'],
    filters: options.filters || [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp'] }]
  });
  return result.canceled ? [] : result.filePaths;
});

ipcMain.handle('dialog:pick-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择目录',
    properties: ['openDirectory', 'createDirectory']
  });
  return result.canceled ? '' : result.filePaths[0];
});

ipcMain.handle('adb:status', async (_event, input) => getAdbStatus(input));
ipcMain.handle('adb:capture', async (_event, input) => captureScreenshot(input));
ipcMain.handle('image:recognize', async (_event, input) => recognizeImage(input));
ipcMain.handle('file:data-url', async (_event, filePath) => fileToDataUrl(filePath));
ipcMain.handle('res:list', async () => listResImages());
