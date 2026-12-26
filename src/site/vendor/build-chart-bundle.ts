import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');
const OUT_FILE = path.join(REPO_ROOT, 'web', 'assets', 'vendor', 'chart.umd.min.js');

const ENTRY_SOURCE = `
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';

Chart.register(
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Filler,
  Legend,
  Tooltip,
);

globalThis.Chart = Chart;
`;

async function main(): Promise<void> {
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  await esbuild.build({
    stdin: {
      contents: ENTRY_SOURCE,
      resolveDir: REPO_ROOT,
      sourcefile: 'chart-vendor-entry.js',
      loader: 'js',
    },
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['es2020'],
    platform: 'browser',
    legalComments: 'inline',
    outfile: OUT_FILE,
  });
  const bytes = fs.statSync(OUT_FILE).size;
  console.log(`chart vendor bundle written: ${OUT_FILE} (${bytes.toLocaleString('ko-KR')} B)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
