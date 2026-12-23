/**
 * The social-data API: a few TikTok routes, each one Monid run of a
 * Litescrape endpoint, answered as clean JSON.
 *
 * It sits behind Anchor's seller, which asks for payment before a request
 * reaches it. Under the seller's `authorization` flow a sale is settled only
 * when this server answers 2xx, so every answer that does not deliver the
 * data asked for is a 4xx or 5xx: the sale is cancelled and the buyer pays
 * nothing.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { redact, runMonid, type FailureReason } from './monid.ts';
import { PROVIDER, PROVIDER_TIMEOUT_SECONDS, ROUTES } from './routes.ts';

/** The most a whole answer from this API may be, below the seller's 5 MB. */
export const MAX_ANSWER_BYTES = 4_500_000;

export interface SocialApiOptions {
  apiKey: string;
  monidBaseUrl?: string;
  fetch?: typeof fetch;
  /** How long one request may take here, in ms. Below the seller's upstream timeout (18 s in seller.json). */
  deadlineMs?: number;
  /** How long /health and /v1 report Monid as unavailable after it would not run, in ms. Default 10 minutes. */
  unavailableMs?: number;
  pollMs?: number;
  /** At most this many Monid runs at once; more are answered 503. */
  maxConcurrent?: number;
  log?: (line: string) => void;
}

export interface Spending {
  runs: number;
  usd: number;
}

const FAILURE_STATUS: Record<FailureReason, number> = {
  provider_error: 502,
  monid_error: 502,
  unreachable: 502,
  timeout: 504,
  monid_rate_limited: 503,
  blocked: 503,
  monid_balance: 503,
  monid_auth: 503,
};

const FAILURE_MESSAGE: Record<FailureReason, string> = {
  provider_error: 'the data source failed to answer; try again',
  monid_error: 'the data source gave an answer that could not be used; try again',
  unreachable: 'the data source could not be reached; try again',
  timeout: 'the data source did not answer in time; try again',
  monid_rate_limited: 'busy; try again shortly',
  blocked: 'temporarily unavailable',
  monid_balance: "temporarily unavailable: the data provider's prepaid credit ran out",
  monid_auth: 'temporarily unavailable',
};

/** Failures that mean Monid will not run anything for this workspace until a person acts. */
const WORKSPACE_REASONS: ReadonlySet<FailureReason> = new Set(['monid_balance', 'monid_auth', 'blocked']);

function send(res: ServerResponse, status: number, body: unknown): void {
  let text = JSON.stringify(body);
  if (Buffer.byteLength(text) > MAX_ANSWER_BYTES) {
    status = 502;
    text = JSON.stringify({ error: 'the answer is larger than this API returns; nothing was charged' });
  }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(text);
}

export function createSocialApi(options: SocialApiOptions): { server: Server; spending: Spending } {
  const { apiKey } = options;
  if (typeof apiKey !== 'string' || apiKey.trim() === '') throw new Error('a Monid API key is needed');
  const deadlineMs = options.deadlineMs ?? 16_000;
  const maxConcurrent = options.maxConcurrent ?? 8;
  const log = (line: string) => (options.log ?? console.log)(redact(line, apiKey));
  const spending: Spending = { runs: 0, usd: 0 };
  let inFlight = 0;
  // Monid would not run anything for this workspace (no credit, key refused, a
  // workspace control). /health and /v1 say so, so an agent can see it before
  // it pays and a monitor can see it at all. Cleared by the next run Monid
  // accepts, or after unavailableMs, when the next paid request tries again.
  const unavailableMs = options.unavailableMs ?? 10 * 60_000;
  let unavailable: { reason: FailureReason; since: number } | undefined;
  const stillUnavailable = () => (unavailable && Date.now() - unavailable.since < unavailableMs ? unavailable : undefined);

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/health') {
      if (req.method !== 'GET') return send(res, 405, { error: 'GET only' });
      const down = stillUnavailable();
      if (down) return send(res, 503, { ok: false, unavailable: FAILURE_MESSAGE[down.reason], since: new Date(down.since).toISOString() });
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/v1' || url.pathname === '/v1/') {
      if (req.method !== 'GET') return send(res, 405, { error: 'GET only' });
      const down = stillUnavailable();
      return send(res, 200, {
        available: !down,
        ...(down ? { unavailable: `${FAILURE_MESSAGE[down.reason]}; paid requests answer 503 and nothing is charged` } : {}),
        routes: ROUTES.map((r) => ({ method: 'GET', path: r.path, summary: r.summary })),
      });
    }
    const route = ROUTES.find((r) => r.path === url.pathname);
    if (!route) return send(res, 404, { error: 'not found', routes: ROUTES.map((r) => r.path) });
    if (req.method !== 'GET') return send(res, 405, { error: 'GET only' });

    const parsed = route.parse(url.searchParams);
    if (!parsed.ok) return send(res, 400, { error: parsed.error });

    if (inFlight >= maxConcurrent) return send(res, 503, { error: 'busy; try again shortly' });
    inFlight += 1;
    const startedAt = Date.now();
    try {
      const outcome = await runMonid(
        { provider: PROVIDER, endpoint: route.endpoint, queryParams: { ...parsed.params, timeout: PROVIDER_TIMEOUT_SECONDS } },
        { apiKey, baseUrl: options.monidBaseUrl, fetch: options.fetch, deadline: startedAt + deadlineMs, pollMs: options.pollMs },
      );
      if (outcome.runId !== undefined) spending.runs += 1;
      if (outcome.cost !== undefined) spending.usd += outcome.cost;
      const result = outcome.kind === 'ok' ? (route.hasData(outcome.data) ? 'ok' : 'empty') : outcome.kind === 'refused' ? `refused ${outcome.providerStatus}` : `failed ${outcome.reason}`;
      log(
        JSON.stringify({
          at: new Date().toISOString(),
          route: route.path,
          monid: `${PROVIDER} ${route.endpoint}`,
          runId: outcome.runId ?? null,
          result,
          detail: outcome.kind === 'failed' ? (outcome.detail ?? null) : null,
          costUsd: outcome.cost ?? null,
          ms: Date.now() - startedAt,
          totalRuns: spending.runs,
          totalUsd: Number(spending.usd.toFixed(6)),
        }),
      );

      if (outcome.kind === 'failed' && WORKSPACE_REASONS.has(outcome.reason)) {
        if (!stillUnavailable()) {
          const hint = outcome.reason === 'monid_balance' ? ' Top up the Monid workspace wallet.' : '';
          log(`ATTENTION: Monid would not run (${outcome.reason}${outcome.detail ? `: ${outcome.detail}` : ''}). /health answers 503 and /v1 says unavailable until a run succeeds.${hint}`);
        }
        unavailable = { reason: outcome.reason, since: Date.now() };
      } else if (outcome.kind !== 'failed') {
        unavailable = undefined;
      }

      if (outcome.kind === 'ok') {
        if (!route.hasData(outcome.data)) return send(res, 404, { error: 'nothing was found for this input; nothing was charged' });
        return send(res, 200, { source: 'tiktok', route: route.path, fetchedAt: new Date().toISOString(), data: outcome.data });
      }
      if (outcome.kind === 'refused') {
        if (outcome.providerStatus === 404) return send(res, 404, { error: 'nothing was found for this input; nothing was charged' });
        return send(res, 422, { error: 'the data source refused this input; nothing was charged' });
      }
      return send(res, FAILURE_STATUS[outcome.reason], { error: `${FAILURE_MESSAGE[outcome.reason]}; nothing was charged` });
    } finally {
      inFlight -= 1;
    }
  };

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, { error: 'internal error; nothing was charged' });
      else res.destroy();
    });
  });
  server.requestTimeout = deadlineMs + 5_000;
  return { server, spending };
}
