// Drives the deployed site in a real browser. Five tests, and each opens a test workspace of its own.
// One connection may open 20 a day, and everybody together 40.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/^[a-z]:/, (d) => d.toUpperCase());
const saved = path.join(root, '.deploy.json');
const staff = process.argv[2]?.startsWith('http') ? process.argv[2] : existsSync(saved) ? JSON.parse(readFileSync(saved, 'utf8')).staff : null;
if (!staff) {
  console.error('Nothing is deployed from this folder yet. Run "npm run deploy" first, or name the address: npm run test:live -- https://educrm.example.workers.dev');
  process.exit(1);
}
console.log(`Testing ${staff}`);
const cli = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');
const run = spawnSync(process.execPath, [cli, 'test', '--project', 'chrome', '--grep', '@live', '--workers', '2'], { cwd: root, stdio: 'inherit', env: { ...process.env, BASE_URL: staff } });
process.exit(run.status ?? 1);
