const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

function readPng(filePath) {
  return new Promise((resolve, reject) => {
    fs.createReadStream(filePath)
      .pipe(new PNG())
      .on('parsed', function parsed() {
        resolve({
          path: filePath,
          width: this.width,
          height: this.height,
          data: this.data
        });
      })
      .on('error', reject);
  });
}

function pixel(img, x, y) {
  const index = (y * img.width + x) * 4;
  return {
    r: img.data[index],
    g: img.data[index + 1],
    b: img.data[index + 2],
    a: img.data[index + 3]
  };
}

function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const diff = max - min;
  let h = 0;

  if (diff !== 0) {
    if (max === rn) h = ((gn - bn) / diff) % 6;
    else if (max === gn) h = (bn - rn) / diff + 2;
    else h = (rn - gn) / diff + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  return {
    h,
    s: max === 0 ? 0 : diff / max,
    v: max * 255
  };
}

function hueDistance(a, b) {
  const diff = Math.abs(a - b) % 360;
  return Math.min(diff, 360 - diff);
}

function isColorFeature(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const hsv = rgbToHsv(r, g, b);
  return max > 65 && max - min > 30 && hsv.s > 0.22;
}

function buildTemplateFeatures(template, maxPoints = 900) {
  const points = [];
  let minX = template.width;
  let minY = template.height;
  let maxX = 0;
  let maxY = 0;
  let hueX = 0;
  let hueY = 0;
  let hueCount = 0;

  for (let y = 0; y < template.height; y += 1) {
    for (let x = 0; x < template.width; x += 1) {
      const c = pixel(template, x, y);
      if (c.a < 16 || !isColorFeature(c.r, c.g, c.b)) continue;
      const hsv = rgbToHsv(c.r, c.g, c.b);
      points.push({ x, y, r: c.r, g: c.g, b: c.b, h: hsv.h });
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      hueX += Math.cos((hsv.h * Math.PI) / 180);
      hueY += Math.sin((hsv.h * Math.PI) / 180);
      hueCount += 1;
    }
  }

  if (points.length < 20) {
    for (let y = 0; y < template.height; y += 1) {
      for (let x = 0; x < template.width; x += 1) {
        const c = pixel(template, x, y);
        const brightness = (c.r + c.g + c.b) / 3;
        if (c.a < 16 || brightness < 45) continue;
        const hsv = rgbToHsv(c.r, c.g, c.b);
        points.push({ x, y, r: c.r, g: c.g, b: c.b, h: hsv.h });
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        hueX += Math.cos((hsv.h * Math.PI) / 180);
        hueY += Math.sin((hsv.h * Math.PI) / 180);
        hueCount += 1;
      }
    }
  }

  const sampleStep = Math.max(1, Math.ceil(points.length / maxPoints));
  const sampled = points.filter((_, index) => index % sampleStep === 0);
  let averageHue = 0;
  if (hueCount > 0) {
    averageHue = (Math.atan2(hueY / hueCount, hueX / hueCount) * 180) / Math.PI;
    if (averageHue < 0) averageHue += 360;
  }

  return {
    points: sampled,
    featureCount: points.length,
    hue: averageHue,
    bbox: {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(1, maxX - minX + 1),
      height: Math.max(1, maxY - minY + 1)
    }
  };
}

function buildSourceMask(source, hue) {
  const mask = new Uint8Array(source.width * source.height);
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      const c = pixel(source, x, y);
      if (c.a < 16 || !isColorFeature(c.r, c.g, c.b)) continue;
      const hsv = rgbToHsv(c.r, c.g, c.b);
      if (hueDistance(hsv.h, hue) <= 42) {
        mask[y * source.width + x] = 1;
      }
    }
  }
  return mask;
}

function collectComponents(mask, width, height) {
  const visited = new Uint8Array(mask.length);
  const components = [];
  const stack = [];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const startIndex = y * width + x;
      if (!mask[startIndex] || visited[startIndex]) continue;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;
      let sumX = 0;
      let sumY = 0;
      stack.length = 0;
      stack.push(startIndex);
      visited[startIndex] = 1;

      while (stack.length) {
        const index = stack.pop();
        const px = index % width;
        const py = Math.floor(index / width);
        area += 1;
        sumX += px;
        sumY += py;
        minX = Math.min(minX, px);
        maxX = Math.max(maxX, px);
        minY = Math.min(minY, py);
        maxY = Math.max(maxY, py);

        const left = px > 0 ? index - 1 : -1;
        const right = px < width - 1 ? index + 1 : -1;
        const up = py > 0 ? index - width : -1;
        const down = py < height - 1 ? index + width : -1;
        if (left >= 0 && mask[left] && !visited[left]) {
          visited[left] = 1;
          stack.push(left);
        }
        if (right >= 0 && mask[right] && !visited[right]) {
          visited[right] = 1;
          stack.push(right);
        }
        if (up >= 0 && mask[up] && !visited[up]) {
          visited[up] = 1;
          stack.push(up);
        }
        if (down >= 0 && mask[down] && !visited[down]) {
          visited[down] = 1;
          stack.push(down);
        }
      }

      if (area >= 8) {
        components.push({
          minX,
          minY,
          maxX,
          maxY,
          width: maxX - minX + 1,
          height: maxY - minY + 1,
          area,
          cx: sumX / area,
          cy: sumY / area
        });
      }
    }
  }

  return components;
}

function scoreAt(source, features, x0, y0, scale) {
  let hits = 0;
  let colorScore = 0;
  const used = new Set();

  for (const point of features.points) {
    const sx = Math.round(x0 + point.x * scale);
    const sy = Math.round(y0 + point.y * scale);
    if (sx < 0 || sy < 0 || sx >= source.width || sy >= source.height) continue;
    const key = sy * source.width + sx;
    if (used.has(key)) continue;
    used.add(key);

    const c = pixel(source, sx, sy);
    if (c.a < 16 || !isColorFeature(c.r, c.g, c.b)) continue;
    const hsv = rgbToHsv(c.r, c.g, c.b);
    if (hueDistance(hsv.h, point.h) > 46) continue;

    const diff =
      Math.abs(c.r - point.r) +
      Math.abs(c.g - point.g) +
      Math.abs(c.b - point.b);
    const colorFit = Math.max(0, 1 - diff / 360);
    hits += 1;
    colorScore += colorFit;
  }

  const coverage = hits / Math.max(1, used.size || features.points.length);
  const averageColorScore = hits ? colorScore / hits : 0;
  return coverage * 0.78 + averageColorScore * 0.22;
}

function buildWindowFeatures(template, maxPoints = 850) {
  const points = [];
  const step = Math.max(1, Math.floor(Math.sqrt((template.width * template.height) / maxPoints)));
  const offset = Math.max(0, Math.floor(step / 2));

  for (let y = offset; y < template.height; y += step) {
    for (let x = offset; x < template.width; x += step) {
      const c = pixel(template, x, y);
      if (c.a < 16) continue;

      const right = pixel(template, Math.min(template.width - 1, x + 1), y);
      const down = pixel(template, x, Math.min(template.height - 1, y + 1));
      const localContrast =
        Math.abs(c.r - right.r) +
        Math.abs(c.g - right.g) +
        Math.abs(c.b - right.b) +
        Math.abs(c.r - down.r) +
        Math.abs(c.g - down.g) +
        Math.abs(c.b - down.b);
      const hsv = rgbToHsv(c.r, c.g, c.b);
      const weight = 0.8 + Math.min(1.8, localContrast / 180 + hsv.s * 0.7);

      points.push({
        x,
        y,
        r: c.r,
        g: c.g,
        b: c.b,
        weight
      });
    }
  }

  return points;
}

function scoreWindowAt(source, features, x0, y0, scale) {
  let total = 0;
  let weightTotal = 0;
  const used = new Set();

  for (const point of features) {
    const sx = Math.round(x0 + point.x * scale);
    const sy = Math.round(y0 + point.y * scale);
    if (sx < 0 || sy < 0 || sx >= source.width || sy >= source.height) continue;

    const key = sy * source.width + sx;
    if (used.has(key)) continue;
    used.add(key);

    const c = pixel(source, sx, sy);
    const diff =
      (Math.abs(c.r - point.r) +
        Math.abs(c.g - point.g) +
        Math.abs(c.b - point.b)) /
      3;
    const fit = Math.max(0, 1 - diff / 170);
    total += fit * point.weight;
    weightTotal += point.weight;
  }

  return weightTotal ? total / weightTotal : 0;
}

function scanWindowMatches(source, template, threshold) {
  const features = buildWindowFeatures(template);
  if (!features.length) return { matches: [], score: 0, debug: { windowFeatures: 0, windowCandidates: 0 } };

  const requestedScales = uniqueScales([
    1,
    0.96,
    1.04,
    0.92,
    1.08,
    0.86,
    1.16,
    0.78,
    1.28,
    0.68,
    1.42,
    0.55,
    1.65,
    source.width / template.width,
    source.height / template.height
  ]);
  const scales = requestedScales.filter(
    (scale) =>
      Math.round(template.width * scale) <= source.width &&
      Math.round(template.height * scale) <= source.height
  );
  const coarseCandidates = [];
  let best = null;

  for (const scale of scales) {
    const width = Math.max(1, Math.round(template.width * scale));
    const height = Math.max(1, Math.round(template.height * scale));
    const maxX = source.width - width;
    const maxY = source.height - height;
    const step = Math.max(3, Math.round(Math.min(width, height) / 18));

    for (let y = 0; y <= maxY; y += step) {
      for (let x = 0; x <= maxX; x += step) {
        const score = scoreWindowAt(source, features, x, y, scale);
        const candidate = { x, y, width, height, scale, score };
        if (!best || score > best.score) best = candidate;
        if (score >= threshold * 0.72) coarseCandidates.push(candidate);
      }
    }

    const edgePositions = [
      [maxX, 0],
      [0, maxY],
      [maxX, maxY]
    ];
    for (const [x, y] of edgePositions) {
      if (x < 0 || y < 0) continue;
      const score = scoreWindowAt(source, features, x, y, scale);
      const candidate = { x, y, width, height, scale, score };
      if (!best || score > best.score) best = candidate;
      if (score >= threshold * 0.72) coarseCandidates.push(candidate);
    }
  }

  if (best) coarseCandidates.push(best);
  coarseCandidates.sort((a, b) => b.score - a.score);

  const refined = [];
  for (const candidate of coarseCandidates.slice(0, 36)) {
    const step = Math.max(1, Math.floor(Math.min(candidate.width, candidate.height) / 44));
    const radius = Math.max(2, step * 5);
    let localBest = candidate;

    for (let y = candidate.y - radius; y <= candidate.y + radius; y += step) {
      for (let x = candidate.x - radius; x <= candidate.x + radius; x += step) {
        if (
          x < 0 ||
          y < 0 ||
          x + candidate.width > source.width ||
          y + candidate.height > source.height
        ) {
          continue;
        }

        const score = scoreWindowAt(source, features, x, y, candidate.scale);
        if (score > localBest.score) {
          localBest = {
            ...candidate,
            x,
            y,
            score
          };
        }
      }
    }

    refined.push({
      ...localBest,
      score: Number(localBest.score.toFixed(4)),
      method: 'window'
    });
  }

  refined.sort((a, b) => b.score - a.score);
  const matches = [];
  for (const candidate of refined) {
    if (candidate.score < threshold) continue;
    if (matches.some((item) => overlap(item, candidate) > 0.35)) continue;
    matches.push(candidate);
    if (matches.length >= 20) break;
  }

  return {
    matches,
    score: matches[0]?.score || refined[0]?.score || best?.score || 0,
    debug: {
      windowFeatures: features.length,
      windowScales: scales.length,
      windowCandidates: coarseCandidates.length,
      windowRefined: refined.length
    }
  };
}

function uniqueScales(values) {
  const result = [];
  for (const value of values) {
    if (!Number.isFinite(value) || value < 0.35 || value > 2.6) continue;
    const rounded = Number(value.toFixed(2));
    if (!result.some((item) => Math.abs(item - rounded) < 0.04)) {
      result.push(rounded);
    }
  }
  return result;
}

function overlap(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const width = Math.max(0, x2 - x1);
  const height = Math.max(0, y2 - y1);
  const area = width * height;
  const union = a.width * a.height + b.width * b.height - area;
  return union > 0 ? area / union : 0;
}

function findMatches(source, template, threshold) {
  const features = buildTemplateFeatures(template);
  if (!features.points.length) {
    return {
      template: template.path,
      score: 0,
      matches: [],
      debug: { reason: 'template_has_no_features' }
    };
  }

  const mask = buildSourceMask(source, features.hue);
  const components = collectComponents(mask, source.width, source.height);
  const candidates = [];
  const featureArea = features.bbox.width * features.bbox.height;
  const featureCenterX = (features.bbox.minX + features.bbox.maxX) / 2;
  const featureCenterY = (features.bbox.minY + features.bbox.maxY) / 2;

  for (const component of components) {
    const ratioX = component.width / features.bbox.width;
    const ratioY = component.height / features.bbox.height;
    const aspectSpread = Math.max(ratioX, ratioY) / Math.max(0.01, Math.min(ratioX, ratioY));
    if (aspectSpread > 2.15) continue;

    const scales = uniqueScales([
      (ratioX + ratioY) / 2,
      ratioX,
      ratioY,
      0.5,
      0.6,
      0.7,
      0.8,
      0.9,
      1,
      1.15,
      1.3,
      1.5
    ]);

    for (const scale of scales) {
      const expectedArea = featureArea * scale * scale;
      const areaRatio = component.area / Math.max(1, expectedArea);
      if (areaRatio < 0.2 || areaRatio > 3.6) continue;

      const baseX = component.cx - featureCenterX * scale;
      const baseY = component.cy - featureCenterY * scale;
      const step = Math.max(1, Math.round(scale * 2));
      const radius = Math.max(3, Math.round(scale * 5));

      for (let oy = -radius; oy <= radius; oy += step) {
        for (let ox = -radius; ox <= radius; ox += step) {
          const x = Math.round(baseX + ox);
          const y = Math.round(baseY + oy);
          const score = scoreAt(source, features, x, y, scale);
          if (score >= threshold * 0.86) {
            candidates.push({
              x,
              y,
              width: Math.round(template.width * scale),
              height: Math.round(template.height * scale),
              scale,
              score: Number(score.toFixed(4)),
              componentArea: component.area
            });
          }
        }
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const matches = [];
  for (const candidate of candidates) {
    if (candidate.score < threshold) continue;
    if (matches.some((item) => overlap(item, candidate) > 0.35)) continue;
    matches.push(candidate);
    if (matches.length >= 20) break;
  }

  const shouldUseWindowScan =
    template.width * template.height >= 4096 ||
    (template.width === source.width && template.height === source.height);
  const windowResult = shouldUseWindowScan
    ? scanWindowMatches(source, template, threshold)
    : { matches: [], score: 0, debug: {} };
  for (const candidate of windowResult.matches) {
    if (matches.some((item) => overlap(item, candidate) > 0.35)) continue;
    matches.push(candidate);
    if (matches.length >= 20) break;
  }
  matches.sort((a, b) => b.score - a.score);

  return {
    template: template.path,
    templateName: path.basename(template.path),
    recognized: matches.length > 0,
    score: Number((matches[0]?.score || candidates[0]?.score || windowResult.score || 0).toFixed(4)),
    matches,
    debug: {
      featureCount: features.featureCount,
      sampledFeatures: features.points.length,
      sourceComponents: components.length,
      candidates: candidates.length,
      ...windowResult.debug
    }
  };
}

async function recognize(options) {
  const sourcePath = options.sourcePath;
  const templatePaths = Array.isArray(options.templatePaths)
    ? options.templatePaths
    : [options.templatePaths].filter(Boolean);
  const threshold = Number.isFinite(Number(options.threshold))
    ? Number(options.threshold)
    : 0.58;

  if (!sourcePath) throw new Error('sourcePath is required');
  if (!fs.existsSync(sourcePath)) throw new Error(`Source image not found: ${sourcePath}`);
  if (!templatePaths.length) throw new Error('At least one target image is required');

  const source = await readPng(sourcePath);
  const templateResults = [];
  for (const templatePath of templatePaths) {
    if (!templatePath || !fs.existsSync(templatePath)) {
      templateResults.push({
        template: templatePath,
        templateName: templatePath ? path.basename(templatePath) : '',
        recognized: false,
        score: 0,
        matches: [],
        error: `Template image not found: ${templatePath}`
      });
      continue;
    }

    const template = await readPng(templatePath);
    templateResults.push(findMatches(source, template, threshold));
  }

  const best = templateResults
    .slice()
    .sort((a, b) => (b.matches[0]?.score || b.score || 0) - (a.matches[0]?.score || a.score || 0))[0];
  const recognized = best?.matches?.length ? best.templateName || path.basename(best.template) : '未识别';

  return {
    recognized,
    threshold,
    source: sourcePath,
    sourceName: path.basename(sourcePath),
    bestTemplate: best?.template || '',
    bestTemplateName: best?.templateName || '',
    bestScore: Number((best?.matches[0]?.score || best?.score || 0).toFixed(4)),
    count: best?.matches?.length || 0,
    matches: best?.matches || [],
    templates: templateResults,
    time: new Date().toISOString()
  };
}

module.exports = {
  recognize,
  readPng,
  rgbToHsv
};
