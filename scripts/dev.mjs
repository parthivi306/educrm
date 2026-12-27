// Runs the built app in the Workers runtime on this computer.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/^[a-z]:/, (d) => d.toUpperCase());
const need = (file, command) => {
  if (existsSync(path.join(root, file))) return;
  console.error(`${file} is missing. Run "${command}" first, or "npm start" to do everything.`);
  process.exit(1);
};
need('.dev.vars', 'npm run setup');
need('dist/client/staff.html', 'npm run build');
const port = process.env.PORT ?? '8787';
console.log(`\n  Staff      http://localhost:${port}\n  Students   http://student.localhost:${port}   (opened from the staff app)\n  Use Chrome or Edge. Press Ctrl+C to stop.\n`);
const cli = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const child = spawn(process.execPath, [cli, 'dev', '--port', port, '--show-interactive-dev-session=false', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' } });
child.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
