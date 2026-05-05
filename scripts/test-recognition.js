const path = require('path');
const { recognizeTargetsInWorkers } = require('../lib/parallel-recognition');

async function main() {
  const root = path.resolve(__dirname, '..');
  const resDir = path.join(root, 'res');
  const target = process.argv[2] || path.join(resDir, '图片1.png');
  const sources = process.argv.slice(3);
  const defaultSources = ['图片2.png', '图片3.png', '图片4.png'].map((name) => path.join(resDir, name));
  const testSources = sources.length ? sources : defaultSources;
  const threshold = Number(process.env.MATCH_THRESHOLD || 0.86);

  for (const source of testSources) {
    const result = await recognizeTargetsInWorkers({
      sourcePath: source,
      templatePaths: [target],
      threshold
    });
    console.log(
      JSON.stringify(
        {
          source: path.basename(source),
          target: path.basename(target),
          recognized: result.recognized,
          bestScore: result.bestScore,
          workerCount: result.workerCount,
          elapsedMs: result.elapsedMs,
          count: result.count,
          firstMatch: result.matches[0] || null,
          templates: result.templates.map((item) => ({
            template: item.templateName,
            recognized: item.recognized,
            score: item.score,
            count: item.matches.length
          }))
        },
        null,
        2
      )
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
