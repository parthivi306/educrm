// Runs the built app in the Workers runtime on this computer.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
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

const listens = (port, host) => new Promise((done) => {
  const probe = net.createServer();
  probe.once('error', (e) => done(e.code !== 'EADDRINUSE'));
  probe.listen({ port, host, exclusive: true }, () => probe.close(() => done(true)));
});
const free = async (port) => (await listens(port, '127.0.0.1')) && (await listens(port, '::1'));

/** PORT asks for one in particular. Otherwise the first free one from 8787 on. */
let port = Number(process.env.PORT ?? 8787);
if (!(await free(port))) {
  if (process.env.PORT) {
    console.error(`Port ${port} is in use. Choose another one with PORT.`);
    process.exit(1);
  }
  const taken = port;
  while (!(await free(port))) port += 1;
  console.log(`\n  Port ${taken} is in use, perhaps by this app in another window. This one runs on ${port}.`);
}
const staff = `http://localhost:${port}`;
const student = `http://student.localhost:${port}`;
console.log(`\n  Staff      ${staff}\n  Students   ${student}   (opened from the staff app)\n  Use Chrome or Edge. Press Ctrl+C to stop.\n`);
const cli = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
// The app checks its own addresses, so it has to know the port that was free.
const child = spawn(process.execPath, [cli, 'dev', '--port', String(port), '--var', `STAFF_ORIGIN:${staff}`, '--var', `STUDENT_ORIGIN:${student}`, '--show-interactive-dev-session=false', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' } });
child.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
