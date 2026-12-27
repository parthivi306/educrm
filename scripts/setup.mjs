// Creates .dev.vars with a fresh random key. Leaves an existing file alone.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, '.dev.vars');
if (existsSync(file)) console.log('.dev.vars is already there. Nothing changed.');
else {
  const example = readFileSync(path.join(root, '.dev.vars.example'), 'utf8');
  writeFileSync(file, example.replace(/^MASTER_KEY=$/m, `MASTER_KEY=${randomBytes(32).toString('base64')}`));
  console.log('Created .dev.vars with a new random key.');
}
