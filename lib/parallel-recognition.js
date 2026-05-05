const path = require('path');
const { Worker } = require('worker_threads');

function runTargetWorker({ sourcePath, templatePath, threshold, threadIndex }) {
  const workerPath = path.join(__dirname, 'recognition-worker.js');

  return new Promise((resolve) => {
    const worker = new Worker(workerPath, {
      workerData: {
        sourcePath,
        templatePath,
        templateName: path.basename(templatePath || ''),
        threshold,
        threadIndex
      }
    });

    let settled = false;
    const finish = (template) => {
      if (settled) return;
      settled = true;
      resolve(template);
    };

    worker.once('message', (message) => {
      finish(message.template);
    });

    worker.once('error', (error) => {
      finish({
        template: templatePath,
        templateName: path.basename(templatePath || ''),
        recognized: false,
        score: 0,
        matches: [],
        error: error.message,
        workerThreadId: threadIndex
      });
    });

    worker.once('exit', (code) => {
      if (code !== 0) {
        finish({
          template: templatePath,
          templateName: path.basename(templatePath || ''),
          recognized: false,
          score: 0,
          matches: [],
          error: `Worker exited with code ${code}`,
          workerThreadId: threadIndex
        });
      }
    });
  });
}

async function recognizeTargetsInWorkers(options) {
  const sourcePath = options.sourcePath;
  const templatePaths = Array.isArray(options.templatePaths)
    ? options.templatePaths.filter(Boolean)
    : [options.templatePaths].filter(Boolean);
  const threshold = Number.isFinite(Number(options.threshold))
    ? Number(options.threshold)
    : 0.86;

  if (!sourcePath) throw new Error('sourcePath is required');
  if (!templatePaths.length) throw new Error('At least one target image is required');

  const startedAt = Date.now();
  const templates = await Promise.all(
    templatePaths.map((templatePath, index) =>
      runTargetWorker({
        sourcePath,
        templatePath,
        threshold,
        threadIndex: index + 1
      })
    )
  );

  const best = templates
    .slice()
    .sort((a, b) => (b.matches?.[0]?.score || b.score || 0) - (a.matches?.[0]?.score || a.score || 0))[0];
  const recognized = best?.matches?.length ? best.templateName || path.basename(best.template) : '未识别';

  return {
    recognized,
    threshold,
    source: sourcePath,
    sourceName: path.basename(sourcePath),
    bestTemplate: best?.template || '',
    bestTemplateName: best?.templateName || '',
    bestScore: Number((best?.matches?.[0]?.score || best?.score || 0).toFixed(4)),
    count: best?.matches?.length || 0,
    matches: best?.matches || [],
    templates,
    workerMode: 'one-worker-per-target',
    workerCount: templates.length,
    elapsedMs: Date.now() - startedAt,
    time: new Date().toISOString()
  };
}

module.exports = {
  recognizeTargetsInWorkers
};
