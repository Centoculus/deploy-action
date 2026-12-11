import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deployment, report } from '../report.mjs';

const github = { GITHUB_SHA: 'abc1234def567', GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'acme/shop', GITHUB_RUN_ID: '42', GITHUB_REF_TYPE: 'branch', GITHUB_REF_NAME: 'main' };

test('takes commit, run link and short SHA from the workflow', () => {
  assert.deepEqual(deployment({ ...github, INPUT_SERVICE: 'shop', INPUT_ENVIRONMENT: 'production' }), {
    version: 'abc1234',
    service: 'shop',
    environment: 'production',
    commit: 'abc1234def567',
    url: 'https://github.com/acme/shop/actions/runs/42',
  });
});

test('a tag push uses the tag, explicit inputs win', () => {
  assert.equal(deployment({ ...github, GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v2.4.1' }).version, 'v2.4.1');
  assert.equal(deployment({ ...github, INPUT_VERSION: '1.0.0', INPUT_MONITOR_ID: 'm-1' }).monitor_id, 'm-1');
  assert.equal(deployment({ ...github, INPUT_VERSION: ' 1.0.0 ' }).version, '1.0.0');
});

test('retries 429 and 5xx and returns the deploy', async () => {
  const replies = [new Response('{}', { status: 429, headers: { 'retry-after': '0' } }), new Response('oops', { status: 502 }), Response.json({ data: { id: 'd-1', version: 'v1' } }, { status: 201 })];
  const calls = [];
  const result = await report({ ...github, INPUT_TOKEN: 'secret', INPUT_VERSION: 'v1', INPUT_BASE_URL: 'https://monitor.example.com/api/v1/' }, {
    fetchImpl: async (url, init) => (calls.push({ url, init }), replies.shift()),
    wait: async () => {},
  });

  assert.equal(result.id, 'd-1');
  assert.equal(calls.length, 3);
  assert.equal(calls[0].url, 'https://monitor.example.com/api/v1/deployments');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer secret');
});

test('fails with the API message and field errors', async () => {
  await assert.rejects(
    report({ ...github, INPUT_TOKEN: 'secret' }, { fetchImpl: async () => Response.json({ message: 'The monitor is not valid.', errors: { monitor_id: ['The monitor is not valid.'] } }, { status: 422 }), wait: async () => {} }),
    /422: The monitor is not valid\.\nmonitor_id: The monitor is not valid\./,
  );
  await assert.rejects(report({ ...github }), /token/);
});

test('end to end against a local server: writes the output and honours fail-on-error', async () => {
  const received = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      received.push({ url: request.url, auth: request.headers.authorization, body: JSON.parse(body) });
      const ok = received.length === 1;
      response.writeHead(ok ? 201 : 403, { 'content-type': 'application/json' });
      response.end(JSON.stringify(ok ? { data: { id: 'd-9', version: 'v9' } } : { message: 'This API token lacks the scope deployments:write.' }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const output = join(mkdtempSync(join(tmpdir(), 'action-')), 'out');
  const script = fileURLToPath(new URL('../report.mjs', import.meta.url));
  const run = (extra) => new Promise((resolve) => execFile(process.execPath, [script], { env: { ...process.env, ...github, GITHUB_OUTPUT: output, INPUT_TOKEN: 't', INPUT_BASE_URL: base, INPUT_VERSION: 'v9', ...extra } }, (error, stdout) => resolve({ code: error?.code ?? 0, stdout })));

  const ok = await run({});
  assert.equal(ok.code, 0);
  assert.match(readFileSync(output, 'utf8'), /deployment-id=d-9/);
  assert.equal(received[0].url, '/api/v1/deployments');
  assert.equal(received[0].body.commit, github.GITHUB_SHA);

  const failed = await run({});
  assert.equal(failed.code, 1);
  assert.match(failed.stdout, /::error title=Centoculus deploy marker::Centoculus answered 403/);

  const warned = await run({ INPUT_FAIL_ON_ERROR: 'false' });
  assert.equal(warned.code, 0);
  assert.match(warned.stdout, /::warning/);
  server.close();
});
