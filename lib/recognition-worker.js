const { parentPort, workerData } = require('worker_threads');
const { recognize } = require('./recognition');

async function run() {
  const { sourcePath, templatePath, threshold } = workerData;
  const startedAt = Date.now();
  const result = await recognize({
    sourcePath,
    templatePaths: [templatePath],
    threshold
  });
  const template = result.templates[0] || {
    template: templatePath,
    templateName: '',
    recognized: false,
    score: 0,
    matches: []
  };

  parentPort.postMessage({
    ok: true,
    template: {
      ...template,
      workerThreadId: workerData.threadIndex,
      elapsedMs: Date.now() - startedAt
    }
  });
}

run().catch((error) => {
  parentPort.postMessage({
    ok: false,
    template: {
      template: workerData.templatePath,
      templateName: workerData.templateName,
      recognized: false,
      score: 0,
      matches: [],
      error: error.message,
      workerThreadId: workerData.threadIndex
    }
  });
});
