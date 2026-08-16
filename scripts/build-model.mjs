import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = resolve(import.meta.dirname, '..');
const temporary = await mkdtemp(join(tmpdir(), 'form65-model-build-'));
const baseline = join(temporary, 'baseline.onnx');
const headOnly = join(temporary, 'e8-head-only.onnx');
const python = process.env.PYTHON || 'python3';

try {
  for (const commandArgs of [
    [
      join(root, 'tools/build-patch-model.py'),
      join(root, 'models/sieve-ft1.fp16.onnx'),
      join(root, 'models/form65-promotion-head.json'),
      baseline,
    ],
    [
      join(root, 'tools/build-e8-model.py'),
      baseline,
      join(root, 'models/form65-e8-head.json'),
      join(root, 'models/form65-promotion.fp16.onnx'),
      '--head-only-output',
      headOnly,
    ],
  ]) {
    const result = await run(python, commandArgs, { cwd: root, maxBuffer: 10 * 1024 * 1024 });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
} finally {
  await rm(temporary, { recursive: true, force: true });
}
