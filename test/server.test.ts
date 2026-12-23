import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createSocialApi } from '../src/server.ts';
import { runMonid } from '../src/monid.ts';
import { startFakeMonid, type FakeMonid, type FakeRun } from './fake-monid.ts';

// Made up for the test; opens nothing.
const KEY = 'monid_test_FAKEKEY0123456789abcdef';

let monid: FakeMonid;
let base: string;
let logs: string[];
let close: () => Promise<void>;
let spending: { runs: number; usd: number };

before(async () => {
  monid = await startFakeMonid();
  logs = [];
  const api = createSocialApi({ apiKey: KEY, monidBaseUrl: monid.url, pollMs: 20, deadlineMs: 1500, log: (line) => logs.push(line) });
  spending = api.spending;
  await new Promise<void>((resolve) => api.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
  close = () =>
    new Promise<void>((resolve) => {
      api.server.closeAllConnections();
      api.server.close(() => resolve());
    });
});

after(async () => {
  await close();
  await monid.close();
});

beforeEach(() => {
  monid.seen.length = 0;
  monid.next = {};
});

const get = async (path: string) => {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, type: res.headers.get('content-type') };
};

const PROFILE = { user: { id: '107955', uniqueId: 'tiktok', nickname: 'TikTok' }, stats: { followerCount: 1 } };

describe('the routes', () => {
  it('a profile by handle: one Monid run with the inputs inspect gives, and clean JSON back', async () => {
    monid.next = { data: PROFILE };
    const { status, body, type } = await get('/v1/tiktok/profile?handle=@tiktok');
    assert.equal(status, 200);
    assert.match(type!, /application\/json/);
    assert.deepEqual(body.data, PROFILE);
    assert.equal(body.route, '/v1/tiktok/profile');
    const posts = monid.seen.filter((s) => s.method === 'POST');
    assert.equal(posts.length, 1);
    assert.deepEqual(posts[0]!.body, { provider: 'litescrape', endpoint: '/tiktok/profile', input: { queryParams: { handle: 'tiktok', timeout: 14 } } });
  });

  it('a profile by user_id', async () => {
    monid.next = { data: PROFILE };
    assert.equal((await get('/v1/tiktok/profile?user_id=107955')).status, 200);
    assert.deepEqual((monid.seen[0]!.body as { input: unknown }).input, { queryParams: { user_id: '107955', timeout: 14 } });
  });

  it('a video by url, a transcript with a language, and trending with its default count', async () => {
    monid.next = { data: { item: { id: '1', desc: 'hi' } } };
    assert.equal((await get(`/v1/tiktok/video?url=${encodeURIComponent('https://www.tiktok.com/@a/video/123')}`)).status, 200);
    monid.next = { data: { text: 'hello', segments: [{ start: 0, end: 1, text: 'hello' }] } };
    assert.equal((await get('/v1/tiktok/transcript?video_id=123&language=eng-US')).status, 200);
    monid.next = { data: { items: [{ id: '1' }] } };
    assert.equal((await get('/v1/tiktok/trending')).status, 200);
    const inputs = monid.seen.filter((s) => s.method === 'POST').map((s) => s.body as { endpoint: string; input: { queryParams: unknown } });
    assert.deepEqual(
      inputs.map((i) => [i.endpoint, i.input.queryParams]),
      [
        ['/tiktok/video', { url: 'https://www.tiktok.com/@a/video/123', timeout: 14 }],
        ['/tiktok/transcript', { video_id: '123', language: 'eng-US', timeout: 14 }],
        ['/tiktok/trending-feed', { count: 10, timeout: 14 }],
      ],
    );
  });

  it('waits for a run that is still going, polling it', async () => {
    monid.next = { statuses: ['RUNNING', 'RUNNING', 'COMPLETED'], data: PROFILE };
    assert.equal((await get('/v1/tiktok/profile?handle=tiktok')).status, 200);
    assert.equal(monid.seen.filter((s) => s.method === 'GET').length, 2);
  });

  it('health and the route list are free and call nothing', async () => {
    assert.equal((await get('/health')).status, 200);
    const list = await get('/v1');
    assert.equal((list.body.routes as unknown[]).length, 4);
    assert.equal(monid.seen.length, 0);
  });
});

describe('bad input is a 400 and never reaches Monid', () => {
  const bad = [
    '/v1/tiktok/profile',
    '/v1/tiktok/profile?handle=a&user_id=1',
    '/v1/tiktok/profile?handle=' + 'a'.repeat(25),
    '/v1/tiktok/profile?handle=bad%20name',
    '/v1/tiktok/profile?user_id=12x',
    '/v1/tiktok/profile?handle=a&handle=b',
    '/v1/tiktok/profile?handle=a&extra=1',
    '/v1/tiktok/video',
    '/v1/tiktok/video?url=https://example.com/video/1',
    '/v1/tiktok/video?url=file:///etc/passwd',
    '/v1/tiktok/video?url=' + encodeURIComponent('https://www.tiktok.com/' + 'a'.repeat(2050)),
    '/v1/tiktok/video?url=x&video_id=1',
    '/v1/tiktok/transcript?video_id=1&language=english!',
    '/v1/tiktok/trending?count=0',
    '/v1/tiktok/trending?count=36',
    '/v1/tiktok/trending?count=1.5',
  ];
  for (const path of bad) {
    it(path.slice(0, 80), async () => {
      const { status, body } = await get(path);
      assert.equal(status, 400);
      assert.equal(typeof body.error, 'string');
      assert.equal(monid.seen.length, 0);
    });
  }

  it('an unknown path is 404 and a POST is 405, without a Monid run', async () => {
    assert.equal((await get('/v1/instagram/profile')).status, 404);
    const res = await fetch(`${base}/v1/tiktok/profile?handle=a`, { method: 'POST' });
    assert.equal(res.status, 405);
    assert.equal(monid.seen.length, 0);
  });
});

describe('every answer that does not deliver is 4xx or 5xx, so the seller cancels the sale', () => {
  const cases: Array<[string, FakeRun, number]> = [
    ['the provider answers 404', { providerStatus: 404, error: { message: 'no such user' } }, 404],
    ['the provider refuses the input', { providerStatus: 400, error: { message: 'bad' } }, 422],
    ['the provider answers 500', { providerStatus: 500, error: { message: 'down' } }, 502],
    ['the provider rate-limits', { providerStatus: 429 }, 502],
    ['the run FAILED', { statuses: ['FAILED'] }, 502],
    ['the run TIMED_OUT', { statuses: ['TIMED_OUT'] }, 504],
    ['the run was BLOCKED (balance, budget or cap)', { statuses: ['BLOCKED'] }, 503],
    ['Monid refuses the key', { httpStatus: 401, body: { error: { message: 'API key is expired or invalid' } } }, 503],
    ['Monid says the balance is too low', { httpStatus: 402 }, 503],
    ['Monid rate-limits', { httpStatus: 429 }, 503],
    ['Monid answers 500 without a run', { httpStatus: 500 }, 502],
    ['a 2xx with nothing in it', { data: {} }, 404],
    ['a 2xx with an empty user', { data: { user: {} } }, 404],
  ];
  for (const [name, plan, expected] of cases) {
    it(`${name}: ${expected}`, async () => {
      monid.next = plan;
      const { status, body } = await get('/v1/tiktok/profile?handle=someone');
      assert.equal(status, expected);
      assert.match(String(body.error), /nothing was charged/);
    });
  }

  it('a run blocked on the workspace wallet: 503 that says the credit ran out, and /health and /v1 show it until a run succeeds', async () => {
    const reason = 'Not enough wallet balance: this run requires ~$0.00015, but your wallet has $0.000025.';
    monid.next = { statuses: ['BLOCKED'], reason, controls: [{ controlId: 'WALLET_BALANCE', controlType: 'WORKSPACE_WALLET_BALANCE' }] };
    const blocked = await get('/v1/tiktok/profile?handle=broke');
    assert.equal(blocked.status, 503);
    assert.match(String(blocked.body.error), /credit ran out; nothing was charged/);
    assert.ok(logs.some((line) => line.startsWith('ATTENTION: Monid would not run (monid_balance: Not enough wallet balance') && line.includes('Top up')));

    const health = await get('/health');
    assert.equal(health.status, 503);
    assert.equal(health.body.ok, false);
    const index = await get('/v1');
    assert.equal(index.status, 200);
    assert.equal(index.body.available, false);
    assert.match(String(index.body.unavailable), /credit ran out/);

    monid.next = { data: PROFILE };
    assert.equal((await get('/v1/tiktok/profile?handle=tiktok')).status, 200);
    assert.deepEqual((await get('/health')).body, { ok: true });
    assert.equal((await get('/v1')).body.available, true);
  });

  it('a run blocked by another control stays "temporarily unavailable"', async () => {
    monid.next = { statuses: ['BLOCKED'], reason: 'Monthly budget reached', controls: [{ controlId: 'BUDGET', controlType: 'WORKSPACE_BUDGET' }] };
    const { status, body } = await get('/v1/tiktok/profile?handle=capped');
    assert.equal(status, 503);
    assert.equal(body.error, 'temporarily unavailable; nothing was charged');
    monid.next = { data: PROFILE };
    assert.equal((await get('/v1/tiktok/profile?handle=tiktok')).status, 200);
  });

  it('the unavailable notice lapses after its time, so the next paid request tries Monid again', async () => {
    const api = createSocialApi({ apiKey: KEY, monidBaseUrl: monid.url, pollMs: 20, deadlineMs: 1500, unavailableMs: 50, log: () => {} });
    await new Promise<void>((resolve) => api.server.listen(0, '127.0.0.1', resolve));
    const at = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
    monid.next = { statuses: ['BLOCKED'], controls: [{ controlId: 'WALLET_BALANCE' }] };
    assert.equal((await fetch(`${at}/v1/tiktok/profile?handle=a`)).status, 503);
    assert.equal((await fetch(`${at}/health`)).status, 503);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal((await fetch(`${at}/health`)).status, 200);
    api.server.closeAllConnections();
    await new Promise((r) => api.server.close(r));
  });

  it('Monid too slow: 504 before the deadline the seller allows', async () => {
    monid.next = { delayMs: 3000, data: PROFILE };
    const started = Date.now();
    const { status } = await get('/v1/tiktok/profile?handle=slow');
    assert.equal(status, 504);
    assert.ok(Date.now() - started < 2500);
  });

  it('a run that never finishes: 504 at the deadline', async () => {
    monid.next = { statuses: ['RUNNING'] };
    assert.equal((await get('/v1/tiktok/profile?handle=stuck')).status, 504);
  });

  it('Monid unreachable: 502', async () => {
    const api = createSocialApi({ apiKey: KEY, monidBaseUrl: 'http://127.0.0.1:1', deadlineMs: 1000, log: () => {} });
    await new Promise<void>((resolve) => api.server.listen(0, '127.0.0.1', resolve));
    const res = await fetch(`http://127.0.0.1:${(api.server.address() as AddressInfo).port}/v1/tiktok/profile?handle=a`);
    assert.equal(res.status, 502);
    api.server.closeAllConnections();
    await new Promise((r) => api.server.close(r));
  });
});

describe('the key and the spending', () => {
  it('the key goes in the Authorization header only, and never into an answer or a log line', async () => {
    monid.next = { httpStatus: 401, body: { error: { message: `bad key ${KEY}` } } };
    const failed = await fetch(`${base}/v1/tiktok/profile?handle=a`);
    monid.next = { data: PROFILE };
    const ok = await fetch(`${base}/v1/tiktok/profile?handle=a`);
    for (const res of [failed, ok]) {
      const text = await res.text();
      assert.ok(!text.includes(KEY));
      for (const [, value] of res.headers) assert.ok(!value.includes(KEY));
    }
    for (const seen of monid.seen) {
      assert.equal(seen.authorization, `Bearer ${KEY}`);
      assert.ok(!seen.path.includes(KEY));
      assert.ok(!JSON.stringify(seen.body ?? '').includes(KEY));
    }
    assert.ok(logs.length > 0);
    for (const line of logs) assert.ok(!line.includes(KEY), 'a log line holds the key');
  });

  it('logs each run with its cost and a running total', async () => {
    const before = { ...spending };
    monid.next = { data: PROFILE, cost: 0.00015 };
    await get('/v1/tiktok/profile?handle=a');
    const line = JSON.parse(logs.at(-1)!);
    assert.equal(line.route, '/v1/tiktok/profile');
    assert.equal(line.monid, 'litescrape /tiktok/profile');
    assert.equal(line.costUsd, 0.00015);
    assert.equal(line.result, 'ok');
    assert.equal(spending.runs, before.runs + 1);
    assert.ok(Math.abs(spending.usd - before.usd - 0.00015) < 1e-9);
    assert.equal(line.totalRuns, spending.runs);
  });

  it('refuses to be made without a key', () => {
    assert.throws(() => createSocialApi({ apiKey: '' }));
  });

  it('more Monid runs at once than allowed: 503, no extra run', async () => {
    const api = createSocialApi({ apiKey: KEY, monidBaseUrl: monid.url, deadlineMs: 2000, maxConcurrent: 1, log: () => {} });
    await new Promise<void>((resolve) => api.server.listen(0, '127.0.0.1', resolve));
    const at = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
    monid.next = { delayMs: 300, data: PROFILE };
    const [a, b] = await Promise.all([fetch(`${at}/v1/tiktok/profile?handle=a`), new Promise((r) => setTimeout(r, 50)).then(() => fetch(`${at}/v1/tiktok/profile?handle=b`))]);
    assert.deepEqual([a.status, b.status], [200, 503]);
    assert.equal(monid.seen.filter((s) => s.method === 'POST').length, 1);
    api.server.closeAllConnections();
    await new Promise((r) => api.server.close(r));
  });
});

describe('a large answer given as a download link', () => {
  it('is fetched from sfs.monid.ai only', async () => {
    const calls: string[] = [];
    const fakeFetch = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/v1/run')) {
        return Response.json({
          runId: 'r1',
          status: 'COMPLETED',
          cost: { value: 0.00015 },
          providerResponse: { httpStatus: 200, data: { body: { download_link: 'https://sfs.monid.ai/x?s=1', content_type: 'application/json', link_expires_at: '2026-12-17T00:00:00Z' } } },
        });
      }
      if (url.startsWith('https://sfs.monid.ai/')) {
        assert.equal((init?.headers as Record<string, string> | undefined)?.Authorization, undefined);
        return Response.json({ items: [{ id: '9' }] });
      }
      throw new Error(`unexpected ${url}`);
    }) as typeof fetch;
    const outcome = await runMonid({ provider: 'litescrape', endpoint: '/tiktok/trending-feed', queryParams: { count: 1 } }, { apiKey: KEY, fetch: fakeFetch, deadline: Date.now() + 2000 });
    assert.equal(outcome.kind, 'ok');
    assert.deepEqual(outcome.kind === 'ok' && outcome.data, { items: [{ id: '9' }] });
    assert.equal(calls.length, 2);
  });
});
