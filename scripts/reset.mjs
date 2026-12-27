// Deletes local test workspaces only: .wrangler/state in this folder.
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const state = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.wrangler', 'state');
rmSync(state, { recursive: true, force: true });
console.log('Local test workspaces deleted. Stop and start the app before opening a new one.');
