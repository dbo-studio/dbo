import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const E2E_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(E2E_ROOT, '..');
const BACKEND_ROOT = path.join(REPO_ROOT, 'backend');
const FRONTEND_ROOT = path.join(REPO_ROOT, 'frontend');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('failed to allocate port')));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(port);
      });
    });
    server.on('error', reject);
  });
}

/**
 * @param {string} url
 * @param {{ timeoutMs?: number, intervalMs?: number }} [opts]
 */
async function waitForUrl(url, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const intervalMs = opts.intervalMs ?? 500;
  const started = Date.now();

  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        return;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }

  throw new Error(`Timed out waiting for ${url} after ${timeoutMs}ms`);
}

/**
 * @param {string} command
 * @param {string[]} args
 * @param {import('node:child_process').SpawnOptions} options
 */
function spawnLogged(command, args, options) {
  const child = spawn(command, args, {
    ...options,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const prefix = `[${path.basename(command)}]`;
  child.stdout?.on('data', (chunk) => {
    process.stderr.write(`${prefix} ${chunk}`);
  });
  child.stderr?.on('data', (chunk) => {
    process.stderr.write(`${prefix} ${chunk}`);
  });

  return child;
}

const activeStacks = new Set();

export async function stopActiveStacks() {
  await Promise.all([...activeStacks].map((stop) => stop()));
}

/**
 * @param {import('node:child_process').ChildProcess | undefined} child
 * @param {NodeJS.Signals} [signal]
 */
export function killTree(child, signal = 'SIGTERM') {
  if (!child?.pid) {
    return;
  }
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    } else {
      process.kill(-child.pid, signal);
    }
  } catch {
    try {
      child.kill(signal);
    } catch {
      // ignore
    }
  }
}

/**
 * @returns {Promise<{
 *   apiPort: number,
 *   fePort: number,
 *   baseURL: string,
 *   apiURL: string,
 *   dataDir: string,
 *   stop: () => Promise<void>
 * }>}
 */
export async function startStack() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbo-e2e-'));
  let backend;
  let frontend;
  let stopped = false;
  const stop = async () => {
    if (stopped) {
      return;
    }
    stopped = true;
    activeStacks.delete(stop);
    killTree(frontend);
    killTree(backend);
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  };
  activeStacks.add(stop);

  const apiPort = await getFreePort();
  const fePort = await getFreePort();

  const dbPath = path.join(dataDir, 'dbo.db');
  const secretPath = path.join(dataDir, 'app_secret.key');
  const sshKnownHostsPath = path.join(dataDir, 'ssh_known_hosts');
  const logPath = path.join(dataDir, 'logs');
  fs.mkdirSync(logPath, { recursive: true });

  const apiURL = `http://127.0.0.1:${apiPort}/api`;
  const baseURL = `http://127.0.0.1:${fePort}`;
  // E2E_LOCAL_AUTH=1: login on with a seeded admin. =setup: login on, no account yet.
  const localAuth = process.env.E2E_LOCAL_AUTH === '1';
  const setupAuth = process.env.E2E_LOCAL_AUTH === 'setup';

  const backendEnv = {
    ...process.env,
    APP_PORT: String(apiPort),
    APP_ENV: 'local',
    APP_CLIENT: 'web',
    // Enables the in-memory NoSQL fixture connection type used by tests/shared/fixture-browse.spec.ts and bottom-panels.spec.ts.
    DBO_ENABLE_NOSQL_FIXTURE: '1',
    APP_DATABASE_PATH: dbPath,
    APP_SECRET_KEY_PATH: secretPath,
    // Ephemeral TOFU file only for this run — never write to <user config>/dbo/ssh_known_hosts
    // (desktop/docker dev keeps that file; bastion container recreation would otherwise MITM-fail e2e).
    SSH_KNOWN_HOSTS_PATH: sshKnownHostsPath,
    APP_LOG_PATH: logPath,
    // Pin login settings so backend/.env cannot change them (or fail Bootstrap on a
    // non-policy password) during e2e runs. godotenv does not override these.
    // Never post feedback to the real website from tests; specs listen on this port.
    APP_WEBSITE_API_URL: 'http://127.0.0.1:4599/api',
    APP_EMBED_ORIGINS: 'http://embed.localhost:*',
    APP_AUTH_MODE: localAuth || setupAuth ? 'local' : 'none',
    APP_ADMIN_EMAIL: '',
    APP_ADMIN_PASSWORD: '',
    ...(localAuth
      ? {
          APP_ADMIN_EMAIL: process.env.E2E_ADMIN_EMAIL ?? 'admin@example.com',
          APP_ADMIN_PASSWORD: process.env.E2E_ADMIN_PASSWORD ?? 'bootstrap1'
        }
      : {}),
    ...(localAuth || setupAuth ? { APP_ALLOWED_ORIGINS: baseURL } : {})
  };

  backend = spawnLogged('go', ['run', '.', 'serve'], {
    cwd: BACKEND_ROOT,
    env: backendEnv,
    detached: process.platform !== 'win32'
  });

  await waitForUrl(`http://127.0.0.1:${apiPort}/healthz`);

  const frontendEnv = {
    ...process.env,
    VITE_PORT: String(fePort),
    VITE_PUBLIC_SERVER_URL: '/api',
    API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
    NODE_ENV: 'development'
  };

  frontend = spawnLogged(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['vite', ...(process.env.E2E_PREVIEW === '1' ? ['preview', '--outDir', process.env.E2E_PREVIEW_DIR ?? 'dist'] : []), '--host', '127.0.0.1', '--port', String(fePort), '--strictPort', '--bypass-lock'],
    {
      cwd: FRONTEND_ROOT,
      env: frontendEnv,
      detached: process.platform !== 'win32'
    }
  );

  await waitForUrl(baseURL);

  const runEnv = [
    `PLAYWRIGHT_BASE_URL=${baseURL}`,
    `PLAYWRIGHT_API_URL=${apiURL}`,
    `E2E_DATA_DIR=${dataDir}`,
    `E2E_API_PORT=${apiPort}`,
    `E2E_FE_PORT=${fePort}`,
    ...(localAuth
      ? [
          `E2E_LOCAL_AUTH=1`,
          `E2E_ADMIN_EMAIL=${backendEnv.APP_ADMIN_EMAIL}`,
          `E2E_ADMIN_PASSWORD=${backendEnv.APP_ADMIN_PASSWORD}`
        ]
      : []),
    ''
  ].join('\n');
  // Per run, so concurrent runs (npm run test:parallel) never read each other's ports.
  const runEnvPath = path.join(dataDir, '.run-env');
  fs.writeFileSync(runEnvPath, runEnv);

  for (const child of [backend, frontend]) {
    child.on('exit', (code, signal) => {
      if (!stopped && code !== 0 && code !== null) {
        process.stderr.write(
          `[start-stack] child exited unexpectedly code=${code} signal=${signal}\n`
        );
      }
    });
  }

  return { apiPort, fePort, baseURL, apiURL, dataDir, runEnvPath, sshKnownHostsPath, stop };
}

export { E2E_ROOT, REPO_ROOT };
