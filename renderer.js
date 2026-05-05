const api = window.desktopApi;

const state = {
  config: null,
  resImages: [],
  captureTimer: null,
  recognitionTimer: null,
  recognitionBusy: false,
  latestScreenshotPath: '',
  targetImages: []
};

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fileName(filePath) {
  return String(filePath || '').split(/[\\/]/).pop() || '';
}

function addLog(message, type = 'info') {
  const item = document.createElement('div');
  item.className = `log-item ${type}`;
  const time = new Date().toLocaleTimeString();
  item.innerHTML = `<span>${escapeHtml(time)}</span><p>${escapeHtml(message)}</p>`;
  $('logList').prepend(item);
  while ($('logList').children.length > 80) {
    $('logList').lastElementChild.remove();
  }
}

function setStatus(id, text, mode) {
  const node = $(id);
  node.textContent = text;
  node.className = `status-pill ${mode}`;
}

function parseTargetsFromText() {
  return $('targetImages')
    .value
    .split(/[;\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function collectConfig() {
  return {
    screenshotFrequencyMs: Number($('screenshotFrequencyMs').value || 2000),
    recognitionFrequencyMs: Number($('recognitionFrequencyMs').value || 2000),
    apiHost: $('apiHost').value.trim() || '127.0.0.1',
    apiPort: Number($('apiPort').value || 16990),
    matchThreshold: Number($('matchThreshold').value || 0.86),
    adbPath: $('adbPath').value.trim(),
    remoteScreenshotPath: $('remoteScreenshotPath').value.trim() || '/sdcard/screen.png',
    localScreenshotDir: $('localScreenshotDir').value.trim(),
    targetImages: parseTargetsFromText(),
    sourceTestImage: $('sourceTestImage').value || ''
  };
}

function renderTargetList() {
  state.targetImages = parseTargetsFromText();
  const list = $('targetList');
  list.innerHTML = '';
  state.targetImages.forEach((target, index) => {
    const chip = document.createElement('button');
    chip.className = 'target-chip';
    chip.type = 'button';
    chip.title = target;
    chip.innerHTML = `<span>${escapeHtml(fileName(target))}</span><b>×</b>`;
    chip.addEventListener('click', () => {
      const next = parseTargetsFromText().filter((_, itemIndex) => itemIndex !== index);
      $('targetImages').value = next.join('\n');
      renderTargetList();
      updateTargetPreview();
    });
    list.appendChild(chip);
  });
}

async function renderTargetPreviewCard(container, target) {
  const card = document.createElement('div');
  card.className = 'target-preview-card';
  card.title = target;
  card.innerHTML = `
    <div class="target-thumb"><span>加载中</span></div>
    <strong>${escapeHtml(fileName(target))}</strong>
  `;
  container.appendChild(card);

  try {
    const img = document.createElement('img');
    img.alt = fileName(target);
    img.src = await api.fileToDataUrl(target);
    const thumb = card.querySelector('.target-thumb');
    thumb.innerHTML = '';
    thumb.appendChild(img);
  } catch (error) {
    card.querySelector('.target-thumb').innerHTML = '<span>无法显示</span>';
    addLog(error.message, 'error');
  }
}

function setConfig(config) {
  state.config = config;
  state.targetImages = Array.isArray(config.targetImages) ? config.targetImages : [];
  $('screenshotFrequencyMs').value = config.screenshotFrequencyMs;
  $('recognitionFrequencyMs').value = config.recognitionFrequencyMs;
  $('apiHost').value = config.apiHost;
  $('apiPort').value = config.apiPort;
  $('matchThreshold').value = config.matchThreshold;
  $('adbPath').value = config.adbPath;
  $('remoteScreenshotPath').value = config.remoteScreenshotPath;
  $('localScreenshotDir').value = config.localScreenshotDir;
  $('targetImages').value = state.targetImages.join('\n');
  renderTargetList();
  renderSourceOptions(config.sourceTestImage);
  updateTargetPreview();
  updateSourcePreview();
}

function renderSourceOptions(selected) {
  const select = $('sourceTestImage');
  const values = [...state.resImages];
  if (state.latestScreenshotPath) values.unshift(state.latestScreenshotPath);
  if (selected && !values.includes(selected)) values.push(selected);
  select.innerHTML = values
    .map((item) => `<option value="${escapeHtml(item)}">${escapeHtml(fileName(item))}</option>`)
    .join('');
  select.value = selected && values.includes(selected) ? selected : values[0] || '';
}

async function setImagePreview(imgId, hintId, filePath) {
  const img = $(imgId);
  const hint = $(hintId);
  if (!filePath) {
    img.removeAttribute('src');
    hint.textContent = '未选择';
    return;
  }
  hint.textContent = fileName(filePath);
  hint.title = filePath;
  try {
    img.src = await api.fileToDataUrl(filePath);
  } catch (error) {
    img.removeAttribute('src');
    addLog(error.message, 'error');
  }
}

function updateTargetPreview() {
  const targets = parseTargetsFromText();
  const container = $('targetPreviewList');
  container.innerHTML = '';
  $('targetHint').textContent = targets.length ? `${targets.length} 个目标` : '未选择';
  if (!targets.length) {
    container.innerHTML = '<div class="empty-targets">未选择识别目标</div>';
    return;
  }

  targets.forEach((target) => {
    renderTargetPreviewCard(container, target);
  });
}

function updateSourcePreview() {
  setImagePreview('sourcePreview', 'sourceHint', $('sourceTestImage').value);
}

function renderApiResult(payload) {
  const result = payload?.data;
  $('apiOutput').textContent = JSON.stringify(payload || { message: 'no_result' }, null, 2);
  const score = Number(result?.bestScore || 0);
  const recognizedName = result?.recognized || '未识别';
  const detected = recognizedName !== '未识别';
  $('scoreFill').style.width = `${Math.min(100, Math.round(score * 100))}%`;
  $('recognitionText').textContent = detected ? `识别到 ${recognizedName}` : '未识别到目标';
  $('recognitionDetail').textContent = `score ${score.toFixed(4)} · matches ${result?.count || 0} · threads ${result?.workerCount || 0}`;
  if (detected) {
    setStatus('recognitionStatus', `识别到 ${recognizedName}`, 'good');
  } else if (state.recognitionTimer) {
    setStatus('recognitionStatus', '识别运行中', 'good');
  } else if (!state.recognitionTimer) {
    setStatus('recognitionStatus', '识别已停止', 'idle');
  }
}

function renderApiState(apiState) {
  if (apiState?.running) {
    setStatus('apiStatus', '接口运行中', 'good');
    $('apiUrl').textContent = `${apiState.url}/result`;
  } else {
    setStatus('apiStatus', '接口异常', 'bad');
    $('apiUrl').textContent = apiState?.error || '/result';
  }
}

async function saveCurrentConfig() {
  const result = await api.saveConfig(collectConfig());
  state.resImages = result.resImages || state.resImages;
  setConfig(result.config);
  $('configPath').textContent = `配置文件：${result.configPath}`;
  addLog('配置已写入 config.ini');
}

async function checkAdb() {
  try {
    const status = await api.checkAdb(collectConfig());
    if (status.ok) {
      setStatus('adbStatus', 'ADB 已连接', 'good');
      $('deviceBox').innerHTML = status.devices
        .map((device) => `<div><b>${escapeHtml(device.serial)}</b><span>${escapeHtml(device.status)}</span></div>`)
        .join('');
      addLog(`ADB 检测成功：${status.devices.length} 个设备`);
    } else {
      setStatus('adbStatus', 'ADB 无设备', 'warn');
      $('deviceBox').textContent = status.devices.length ? '设备未授权或离线' : '未发现设备';
      addLog('ADB 可用，但未发现可截图设备', 'warn');
    }
  } catch (error) {
    setStatus('adbStatus', 'ADB 异常', 'bad');
    $('deviceBox').textContent = error.message;
    addLog(error.message, 'error');
  }
}

async function captureOnce() {
  const result = await api.capture(collectConfig());
  state.latestScreenshotPath = result.path;
  $('lastScreenshot').textContent = fileName(result.path);
  renderSourceOptions(result.path);
  $('sourceTestImage').value = result.path;
  await updateSourcePreview();
  addLog(`截图完成：${fileName(result.path)}`);
  return result;
}

async function recognizeOnce() {
  if (state.recognitionBusy) {
    addLog('上一次识别尚未完成，已跳过本轮', 'warn');
    return null;
  }
  state.recognitionBusy = true;
  const config = collectConfig();
  const targetCount = config.targetImages.length;
  setStatus('recognitionStatus', targetCount ? `识别中 · ${targetCount} 线程` : '识别中', 'good');
  $('recognitionText').textContent = '识别中';
  $('recognitionDetail').textContent = targetCount ? `正在并行处理 ${targetCount} 个目标` : '等待识别目标';
  try {
    const payload = await api.recognize({
      sourcePath: $('sourceTestImage').value || state.latestScreenshotPath || config.sourceTestImage,
      targetImages: config.targetImages,
      threshold: config.matchThreshold
    });
    renderApiResult(payload);
    const recognizedName = payload.data?.recognized || '未识别';
    const workerText = payload.data?.workerCount ? `，线程 ${payload.data.workerCount}` : '';
    const elapsedText = payload.data?.elapsedMs ? `，耗时 ${payload.data.elapsedMs}ms` : '';
    addLog(recognizedName !== '未识别' ? `识别到 ${recognizedName}，score ${payload.data.bestScore}${workerText}${elapsedText}` : `未识别到目标，score ${payload.data?.bestScore || 0}${workerText}${elapsedText}`);
    return payload;
  } finally {
    state.recognitionBusy = false;
  }
}

function startCaptureLoop() {
  if (state.captureTimer) return;
  const frequency = Math.max(500, Number($('screenshotFrequencyMs').value || 2000));
  setStatus('captureStatus', '截图运行中', 'good');
  addLog(`开始截图，频率 ${frequency}ms`);
  captureOnce().catch((error) => addLog(error.message, 'error'));
  state.captureTimer = window.setInterval(() => {
    captureOnce().catch((error) => addLog(error.message, 'error'));
  }, frequency);
}

function stopCaptureLoop() {
  if (state.captureTimer) {
    window.clearInterval(state.captureTimer);
    state.captureTimer = null;
  }
  setStatus('captureStatus', '截图已停止', 'idle');
  addLog('截图已停止');
}

function startRecognitionLoop() {
  if (state.recognitionTimer) return;
  const frequency = Math.max(500, Number($('recognitionFrequencyMs').value || 2000));
  setStatus('recognitionStatus', '识别运行中', 'good');
  addLog(`开始识别，频率 ${frequency}ms`);
  recognizeOnce().catch((error) => addLog(error.message, 'error'));
  state.recognitionTimer = window.setInterval(() => {
    recognizeOnce().catch((error) => addLog(error.message, 'error'));
  }, frequency);
}

function stopRecognitionLoop() {
  if (state.recognitionTimer) {
    window.clearInterval(state.recognitionTimer);
    state.recognitionTimer = null;
  }
  setStatus('recognitionStatus', '识别已停止', 'idle');
  addLog('识别已停止');
}

async function boot() {
  api.onEvent((event) => {
    if (event.type === 'api-status') renderApiState(event.payload);
    if (event.type === 'recognition-result') renderApiResult(event.payload);
    if (event.type === 'screenshot') {
      state.latestScreenshotPath = event.payload.path;
      $('lastScreenshot').textContent = fileName(event.payload.path);
    }
  });

  const initial = await api.init();
  state.resImages = initial.resImages || [];
  setConfig(initial.config);
  renderApiState(initial.apiState);
  renderApiResult(initial.latestApiResult);
  $('configPath').textContent = `配置文件：${initial.configPath}`;
  addLog('程序已启动');
}

$('btnLoadConfig').addEventListener('click', async () => {
  const result = await api.loadConfig();
  state.resImages = result.resImages || [];
  setConfig(result.config);
  $('configPath').textContent = `配置文件：${result.configPath}`;
  addLog('配置已读取');
});

$('btnSaveConfig').addEventListener('click', () => {
  saveCurrentConfig().catch((error) => addLog(error.message, 'error'));
});

$('btnPickAdb').addEventListener('click', async () => {
  const files = await api.pickFile({
    title: '选择 adb.exe',
    properties: ['openFile'],
    filters: [{ name: 'ADB', extensions: ['exe'] }]
  });
  if (files[0]) $('adbPath').value = files[0];
});

$('btnPickScreenshotDir').addEventListener('click', async () => {
  const folder = await api.pickFolder();
  if (folder) $('localScreenshotDir').value = folder;
});

$('btnAddTarget').addEventListener('click', async () => {
  const files = await api.pickFile({
    title: '添加识别图片',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Images', extensions: ['png'] }]
  });
  if (!files.length) return;
  const next = [...parseTargetsFromText(), ...files];
  $('targetImages').value = Array.from(new Set(next)).join('\n');
  renderTargetList();
  updateTargetPreview();
});

$('btnCheckAdb').addEventListener('click', () => checkAdb());
$('btnCaptureTest').addEventListener('click', () => captureOnce().catch((error) => addLog(error.message, 'error')));
$('btnRecognitionTest').addEventListener('click', () => recognizeOnce().catch((error) => addLog(error.message, 'error')));
$('btnStartCapture').addEventListener('click', startCaptureLoop);
$('btnStopCapture').addEventListener('click', stopCaptureLoop);
$('btnStartRecognition').addEventListener('click', startRecognitionLoop);
$('btnStopRecognition').addEventListener('click', stopRecognitionLoop);
$('btnClearLog').addEventListener('click', () => {
  $('logList').innerHTML = '';
});

$('targetImages').addEventListener('input', () => {
  renderTargetList();
  updateTargetPreview();
});

$('sourceTestImage').addEventListener('change', updateSourcePreview);

boot().catch((error) => addLog(error.message, 'error'));
