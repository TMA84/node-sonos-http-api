import { describe, it, expect, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

/**
 * The Home Assistant watchdog checks the user-configured port. The add-on only
 * listened on 5005, so any other port made the watchdog restart it forever.
 */

const root = fileURLToPath(new URL('..', import.meta.url));
let child;
let blocker;

function listen() {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, '0.0.0.0', () => resolve(server));
  });
}

function startServer(port) {
  child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, SONOS_HTTP_API_EXTRA_PORT: String(port) },
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  return async (pattern) => {
    const end = Date.now() + 10000;
    while (!pattern.test(output)) {
      if (Date.now() > end) throw new Error(`"${pattern}" not logged:\n${output}`);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  };
}

afterEach(async () => {
  if (child && child.exitCode === null) {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGKILL');
    await exited;
  }
  if (blocker) blocker.close();
  blocker = undefined;
});

describe('additional http port', () => {
  it('answers the health check on the configured port', async () => {
    const probe = await listen();
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));

    const logged = startServer(port);
    await logged(/also listening on/);
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    expect(res.status).toBe(200);
    // Home Assistant Ingress can send a doubled leading slash
    expect((await fetch(`http://127.0.0.1:${port}//health`)).status).toBe(200);
  }, 15000);

  it('keeps running when the configured port is taken', async () => {
    blocker = await listen();
    const logged = startServer(blocker.address().port);
    await logged(/Could not listen on additional port/);
    await logged(/http server listening on/);
    expect(child.exitCode).toBeNull();
  }, 15000);
});
