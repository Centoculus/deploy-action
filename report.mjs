#!/usr/bin/env node
/**
 * Reports a deploy marker to the Centoculus API (POST /deployments). No dependencies:
 * runs on every GitHub-hosted runner. Inputs arrive as INPUT_* variables (action.yml).
 */
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The request body from the inputs and the workflow context. */
export function deployment(env) {
  const input = (name) => (env[`INPUT_${name}`] ?? '').trim() || null;
  const sha = env.GITHUB_SHA ?? null;
  const tag = env.GITHUB_REF_TYPE === 'tag' ? env.GITHUB_REF_NAME : null;
  const runUrl = env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : null;
  const body = {
    version: input('VERSION') ?? tag ?? (sha ? sha.slice(0, 7) : null),
    service: input('SERVICE'),
    environment: input('ENVIRONMENT'),
    commit: input('COMMIT') ?? sha,
    url: input('URL') ?? runUrl,
    description: input('DESCRIPTION'),
    monitor_id: input('MONITOR_ID'),
    server_id: input('SERVER_ID'),
  };

  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== null));
}

/** Posts the deploy, retrying 429 and 5xx answers and network failures. */
export async function report(env, { fetchImpl = fetch, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), attempts = 4 } = {}) {
  const token = (env.INPUT_TOKEN ?? '').trim();
  const baseUrl = ((env.INPUT_BASE_URL ?? '').trim() || 'https://app.centoculus.com/api/v1').replace(/\/+$/, '');
  const body = deployment(env);

  if (!token) throw new Error('The input "token" is empty: store a Centoculus API token as a secret and pass it.');
  if (!body.version) throw new Error('No version: set the input "version".');

  for (let attempt = 1; ; attempt++) {
    let response;

    try {
      response = await fetchImpl(`${baseUrl}/deployments`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'User-Agent': 'centoculus-deploy-action/1' },
        body: JSON.stringify(body),
      });
    } catch (error) {
      if (attempt < attempts) {
        await wait(1000 * 2 ** (attempt - 1));
        continue;
      }

      throw new Error(`Centoculus not reachable: ${error.message}`);
    }

    const text = await response.text();
    let answer = null;

    try {
      answer = JSON.parse(text);
    } catch {
      // A proxy's error page: reported as text.
    }

    if (response.ok) return answer?.data ?? {};

    if ((response.status === 429 || response.status >= 500) && attempt < attempts) {
      const retryAfter = Number(response.headers.get('retry-after'));
      await wait(Number.isFinite(retryAfter) && retryAfter >= 0 ? Math.min(retryAfter, 60) * 1000 : 1000 * 2 ** (attempt - 1));
      continue;
    }

    const fields = Object.entries(answer?.errors ?? {}).map(([field, messages]) => `${field}: ${[].concat(messages).join(' ')}`);
    throw new Error([`Centoculus answered ${response.status}: ${answer?.message ?? text.slice(0, 200)}`, ...fields].join('\n'));
  }
}

async function main() {
  const failOnError = (process.env.INPUT_FAIL_ON_ERROR ?? 'true').trim().toLowerCase() !== 'false';

  try {
    const deployment = await report(process.env);
    console.log(`Deploy ${deployment.version ?? ''} reported to Centoculus (${deployment.id ?? 'no id'}).`);

    if (process.env.GITHUB_OUTPUT && deployment.id) {
      appendFileSync(process.env.GITHUB_OUTPUT, `deployment-id=${deployment.id}\n`);
    }
  } catch (error) {
    const lines = String(error.message).split('\n');
    console.log(`::${failOnError ? 'error' : 'warning'} title=Centoculus deploy marker::${lines.join('%0A')}`);
    process.exitCode = failOnError ? 1 : 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
