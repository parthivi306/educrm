// One command for both addresses: builds, uploads the secrets, deploys, then checks that they answer.
// With --office it deploys a real office next to the test site, with a database and keys of its own.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/^[a-z]:/, (d) => d.toUpperCase());
const at = (...p) => path.join(root, ...p);
const office = process.argv.includes('--office');
/** The two names are environments in wrangler.jsonc. */
const target = office ? { staff: 'office', student: 'office-student', settings: '.office.vars', saved: '.deploy-office.json' } : { staff: '', student: 'student', settings: '.prod.vars', saved: '.deploy.json' };
const settings = at(target.settings);
const saved = at(target.saved);
const output = at('.wrangler', 'deploy-output.ndjson');
const secrets = at('.wrangler', 'deploy-secrets.json');
const say = (text) => console.log(`\n${text}`);
const stop = (text) => {
  console.error(`\n${text}`);
  process.exit(1);
};
const run = (file, args, options = {}) => spawnSync(process.execPath, [file, ...args], { cwd: root, stdio: 'inherit', ...options, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', ...options.env } });
const wrangler = (args, options) => run(at('node_modules', 'wrangler', 'bin', 'wrangler.js'), args, options);

/** KEY=VALUE lines. Empty ones are left out, so an unused provider stays switched off. */
export const readSettings = (text) =>
  Object.fromEntries(
    text
      .split(/\r?\n/)
      .map((line) => /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line))
      .filter((m) => m && m[2])
      .map((m) => [m[1], m[2].replace(/^(["'])(.*)\1$/, '$2')]),
  );
/** educrm.name.workers.dev is the staff address, so the student one is educrm-student.name.workers.dev. */
export const studentAddress = (staff) => staff.replace(/^(https:\/\/[^.]+)/, '$1-student');

async function answers(origin, surface) {
  for (let i = 0; i < 20; i++) {
    const config = await fetch(`${origin}/api/config`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (config?.surface === surface) return config;
    await new Promise((done) => setTimeout(done, 3000));
  }
  return null;
}

async function main() {
  if (wrangler(['whoami'], { stdio: 'ignore' }).status !== 0 || /not authenticated/i.test(wrangler(['whoami'], { stdio: 'pipe', encoding: 'utf8' }).stdout ?? '')) {
    say('Your browser will open so that you can sign in to Cloudflare. A free account is enough.');
    if (wrangler(['login']).status !== 0) stop('Sign-in did not finish. Run "npm run deploy" again when you are ready.');
  }
  if (!existsSync(settings)) {
    const example = readFileSync(at('.prod.vars.example'), 'utf8').replace(/^MASTER_KEY=$/m, `MASTER_KEY=${randomBytes(32).toString('base64')}`);
    writeFileSync(settings, office ? example.replace(/^SETUP_CODE=$/m, `SETUP_CODE=${randomBytes(18).toString('base64url')}`) : example);
    say(`Created ${target.settings} with a new random key. Git ignores it. Keep a copy somewhere safe.`);
  }
  const values = readSettings(readFileSync(settings, 'utf8'));
  if (Buffer.from(values.MASTER_KEY ?? '', 'base64').length < 32) stop(`MASTER_KEY in ${target.settings} must be 32 random bytes in base64. Delete the file and run this again to make a new one.`);

  say('Building');
  if (run(at('node_modules', 'vite', 'bin', 'vite.js'), ['build']).status !== 0) stop('The build failed, so nothing was deployed.');
  mkdirSync(at('.wrangler'), { recursive: true });

  // The student address only checks workspace links. The data and the providers live behind the staff one.
  const deploy = (env, origins) => {
    rmSync(output, { force: true });
    writeFileSync(secrets, JSON.stringify(env === target.student ? { MASTER_KEY: values.MASTER_KEY } : values));
    const vars = origins ? ['--var', `STAFF_ORIGIN:${origins.staff}`, `STUDENT_ORIGIN:${origins.student}`] : [];
    const done = wrangler(['deploy', `--env=${env}`, '--secrets-file', secrets, ...vars], { env: { WRANGLER_OUTPUT_FILE_PATH: output } });
    if (done.status !== 0) throw new Error('Cloudflare did not accept the deployment. Its message is above.');
    const entry = readFileSync(output, 'utf8').trim().split('\n').map((line) => JSON.parse(line)).findLast((e) => e.type === 'deploy');
    return (entry?.targets ?? []).find((t) => t.includes('.workers.dev'))?.replace(/^(?!https?:)/, 'https://').replace(/\/$/, '');
  };
  let origins = existsSync(saved) ? JSON.parse(readFileSync(saved, 'utf8')) : null;
  try {
    say('Deploying the staff address');
    const staff = deploy(target.staff, origins);
    if (staff && staff !== origins?.staff) {
      // The first time, the address is known only after deploying, so the two are introduced to each other now.
      origins = { staff, student: studentAddress(staff) };
      writeFileSync(saved, JSON.stringify(origins, null, 2));
      deploy(target.staff, origins);
    }
    if (!origins) throw new Error('No workers.dev address came back. Open Workers & Pages once in the Cloudflare dashboard, then run this again.');
    say('Deploying the student address');
    deploy(target.student, origins);
  } catch (error) {
    return stop(error.message);
  } finally {
    rmSync(secrets, { force: true });
    rmSync(output, { force: true });
  }

  say('Checking that both addresses answer. A new address can take a minute.');
  const [staff, student] = await Promise.all([answers(origins.staff, 'staff'), answers(origins.student, 'student')]);
  if (!staff || !student || staff.studentOrigin !== origins.student) stop(`Deployed, but ${staff ? 'the student' : 'the staff'} address is not answering yet. Wait a minute and open ${origins.staff}`);
  console.log(`\n  Staff      ${origins.staff}\n  Students   ${origins.student}\n`);
  if (!office) return console.log('  To test the live site:  npm run test:live\n');
  const { ready } = await fetch(`${origins.staff}/api/setup`).then((r) => r.json()).catch(() => ({}));
  console.log(ready ? '  This office is already set up.\n' : `  Now open the staff address on the first office computer.\n  Setup code, for the first person:  ${values.SETUP_CODE}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
