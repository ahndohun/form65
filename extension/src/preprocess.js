// Pillow-compatible bicubic resize, adapted from agentatwork/local-ai-image-detector
// under the MIT License. Keeping the filter explicit makes Python and Chrome see the
// same pixels instead of relying on browser-dependent canvas smoothing.

export const CROP = 384;
const RESIZE_SHORT = 440;

function cubic(value) {
  const x = Math.abs(value);
  const a = -0.5;
  if (x < 1) return ((a + 2) * x - (a + 3)) * x * x + 1;
  if (x < 2) return (((x - 5) * x + 8) * x - 4) * a;
  return 0;
}

function pythonRound(value) {
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (fraction > 0.5) return floor + 1;
  if (fraction < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

function coefficients(inputSize, outputSize, start, count) {
  const scale = inputSize / outputSize;
  const filterScale = Math.max(1, scale);
  const support = 2 * filterScale;
  const output = [];
  for (let index = 0; index < count; index += 1) {
    const center = (start + index + 0.5) * scale;
    const minimum = Math.max(0, Math.trunc(center - support + 0.5));
    const maximum = Math.min(inputSize, Math.trunc(center + support + 0.5));
    const weights = new Float32Array(Math.max(0, maximum - minimum));
    let sum = 0;
    for (let source = minimum; source < maximum; source += 1) {
      const weight = cubic((source - center + 0.5) / filterScale);
      weights[source - minimum] = weight;
      sum += weight;
    }
    if (sum) {
      for (let weight = 0; weight < weights.length; weight += 1) weights[weight] /= sum;
    }
    output.push({ minimum, weights });
  }
  return output;
}

const clampByte = (value) => Math.max(0, Math.min(255, value));

function resizeWindow(inputWidth, inputHeight, outputWidth, outputHeight, cropX, cropY, readRows) {
  const vertical = coefficients(inputHeight, outputHeight, cropY, CROP);
  const horizontal = coefficients(inputWidth, outputWidth, cropX, CROP);
  let rowMinimum = inputHeight;
  let rowMaximum = 0;
  for (const coefficient of vertical) {
    rowMinimum = Math.min(rowMinimum, coefficient.minimum);
    rowMaximum = Math.max(rowMaximum, coefficient.minimum + coefficient.weights.length);
  }

  const source = readRows(rowMinimum, rowMaximum);
  const rowCount = rowMaximum - rowMinimum;
  const horizontalPass = new Uint8ClampedArray(rowCount * CROP * 3);
  for (let y = 0; y < rowCount; y += 1) {
    const sourceRow = y * inputWidth * 4;
    const targetRow = y * CROP * 3;
    for (let x = 0; x < CROP; x += 1) {
      const { minimum, weights } = horizontal[x];
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let index = 0; index < weights.length; index += 1) {
        const pixel = sourceRow + (minimum + index) * 4;
        const weight = weights[index];
        red += weight * source[pixel];
        green += weight * source[pixel + 1];
        blue += weight * source[pixel + 2];
      }
      const target = targetRow + x * 3;
      horizontalPass[target] = clampByte(Math.round(red));
      horizontalPass[target + 1] = clampByte(Math.round(green));
      horizontalPass[target + 2] = clampByte(Math.round(blue));
    }
  }

  const output = new Uint8ClampedArray(CROP * CROP * 3);
  for (let y = 0; y < CROP; y += 1) {
    const { minimum, weights } = vertical[y];
    for (let x = 0; x < CROP; x += 1) {
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let index = 0; index < weights.length; index += 1) {
        const pixel = ((minimum + index - rowMinimum) * CROP + x) * 3;
        const weight = weights[index];
        red += weight * horizontalPass[pixel];
        green += weight * horizontalPass[pixel + 1];
        blue += weight * horizontalPass[pixel + 2];
      }
      const target = (y * CROP + x) * 3;
      output[target] = clampByte(Math.round(red));
      output[target + 1] = clampByte(Math.round(green));
      output[target + 2] = clampByte(Math.round(blue));
    }
  }
  return output;
}

function canvasContext(width, height) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.imageSmoothingEnabled = false;
  return context;
}

export function officialView(bitmap) {
  const width = bitmap.width;
  const height = bitmap.height;
  const scale = RESIZE_SHORT / Math.min(width, height);
  const outputWidth = Math.max(RESIZE_SHORT, pythonRound(width * scale));
  const outputHeight = Math.max(RESIZE_SHORT, pythonRound(height * scale));
  const cropX = (outputWidth - CROP) >> 1;
  const cropY = (outputHeight - CROP) >> 1;
  const readRows = (start, end) => {
    const context = canvasContext(width, end - start);
    context.drawImage(bitmap, 0, start, width, end - start, 0, 0, width, end - start);
    return context.getImageData(0, 0, width, end - start).data;
  };
  return resizeWindow(width, height, outputWidth, outputHeight, cropX, cropY, readRows);
}

export function normalizedCHW(rgb) {
  const mean = [0.485, 0.456, 0.406];
  const standardDeviation = [0.229, 0.224, 0.225];
  const pixels = CROP * CROP;
  const output = new Float32Array(3 * pixels);
  for (let index = 0; index < pixels; index += 1) {
    const source = index * 3;
    output[index] = (rgb[source] / 255 - mean[0]) / standardDeviation[0];
    output[pixels + index] = (rgb[source + 1] / 255 - mean[1]) / standardDeviation[1];
    output[2 * pixels + index] = (rgb[source + 2] / 255 - mean[2]) / standardDeviation[2];
  }
  return output;
}
