const fs = require('fs');
const path = require('path');

function parseIni(content) {
  const data = {};
  let section = 'general';
  data[section] = {};

  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;

    const sectionMatch = line.match(/^\[([^\]]+)]$/);
    if (sectionMatch) {
      section = sectionMatch[1].trim() || 'general';
      data[section] = data[section] || {};
      continue;
    }

    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key) data[section][key] = value;
  }

  return data;
}

function stringifyIni(config) {
  const targetImages = Array.isArray(config.targetImages)
    ? config.targetImages.filter(Boolean).join(';')
    : String(config.targetImages || '');

  return [
    '; ADB Logo Recognizer config',
    '; targetImages can contain multiple png paths separated by semicolons.',
    '[general]',
    `screenshotFrequencyMs=${config.screenshotFrequencyMs}`,
    `recognitionFrequencyMs=${config.recognitionFrequencyMs}`,
    `apiHost=${config.apiHost}`,
    `apiPort=${config.apiPort}`,
    `matchThreshold=${config.matchThreshold}`,
    '',
    '[adb]',
    `adbPath=${config.adbPath}`,
    `remoteScreenshotPath=${config.remoteScreenshotPath}`,
    `localScreenshotDir=${config.localScreenshotDir}`,
    '',
    '[recognition]',
    `targetImages=${targetImages}`,
    `sourceTestImage=${config.sourceTestImage || ''}`,
    ''
  ].join('\n');
}

function splitList(value) {
  if (Array.isArray(value)) return value.filter(Boolean);
  return String(value || '')
    .split(/[;\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function toInt(value, fallback, min, max) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function toFloat(value, fallback, min, max) {
  const number = Number.parseFloat(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function absMaybe(value, baseDir) {
  if (!value) return value;
  if (path.isAbsolute(value)) return value;
  return path.resolve(baseDir, value);
}

function listPngs(dir) {
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => /\.png$/i.test(name))
      .sort((a, b) => a.localeCompare(b, 'zh-CN'))
      .map((name) => path.join(dir, name));
  } catch {
    return [];
  }
}

function firstExisting(paths) {
  return paths.find((item) => item && fs.existsSync(item)) || paths.find(Boolean) || '';
}

function createDefaultConfig(paths) {
  const pngs = listPngs(paths.resDir);
  const target = firstExisting([pngs[0]]);
  const source = firstExisting([pngs.find((item) => item !== target), pngs[0]]);

  return {
    screenshotFrequencyMs: 2000,
    recognitionFrequencyMs: 2000,
    apiHost: '127.0.0.1',
    apiPort: 16990,
    matchThreshold: 0.86,
    adbPath: paths.adbPath,
    remoteScreenshotPath: '/sdcard/screen.png',
    localScreenshotDir: path.join(paths.baseDir, 'screenshots'),
    targetImages: target ? [target] : [],
    sourceTestImage: source || ''
  };
}

function normalizeConfig(raw, defaults, baseDir) {
  const general = raw.general || {};
  const adb = raw.adb || {};
  const recognition = raw.recognition || {};
  const configuredAdbPath = absMaybe(adb.adbPath || defaults.adbPath, baseDir);

  return {
    screenshotFrequencyMs: toInt(general.screenshotFrequencyMs, defaults.screenshotFrequencyMs, 500, 600000),
    recognitionFrequencyMs: toInt(general.recognitionFrequencyMs, defaults.recognitionFrequencyMs, 500, 600000),
    apiHost: general.apiHost || defaults.apiHost,
    apiPort: toInt(general.apiPort, defaults.apiPort, 1, 65535),
    matchThreshold: toFloat(general.matchThreshold, defaults.matchThreshold, 0.1, 0.99),
    adbPath: fs.existsSync(configuredAdbPath) ? configuredAdbPath : defaults.adbPath,
    remoteScreenshotPath: adb.remoteScreenshotPath || defaults.remoteScreenshotPath,
    localScreenshotDir: absMaybe(adb.localScreenshotDir || defaults.localScreenshotDir, baseDir),
    targetImages: splitList(recognition.targetImages || defaults.targetImages).map((item) => absMaybe(item, baseDir)),
    sourceTestImage: absMaybe(recognition.sourceTestImage || defaults.sourceTestImage, baseDir)
  };
}

module.exports = {
  createDefaultConfig,
  normalizeConfig,
  parseIni,
  stringifyIni,
  splitList
};
