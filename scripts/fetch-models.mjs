// Downloads the detector models into public/models. Runs after npm install.
// Runs after npm install. Models are YOLOX by Megvii (Apache-2.0), from the project's GitHub releases.
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const models = join(root, 'public', 'models');
mkdirSync(models, { recursive: true });

const RELEASE = 'https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0';
const wanted = [
  { name: 'yolox_nano.onnx', size: 3659407 },
  { name: 'yolox_s.onnx', size: 35858002 },
];

for (const m of wanted) {
  const dest = join(models, m.name);
  if (existsSync(dest) && statSync(dest).size === m.size) continue;
  process.stdout.write(`Downloading ${m.name}… `);
  const r = await fetch(`${RELEASE}/${m.name}`);
  if (!r.ok) throw new Error(`Could not download ${m.name}: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length !== m.size) throw new Error(`${m.name} has the wrong size (${buf.length} bytes)`);
  writeFileSync(dest, buf);
  console.log(`${(buf.length / 1e6).toFixed(1)} MB`);
}

