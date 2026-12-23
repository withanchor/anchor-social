/**
 * A small client for Monid's REST API (https://api.monid.ai): start a run of
 * one endpoint, wait for it within a deadline, and say plainly what came back.
 *
 * The key is passed in by the caller, which reads it from the environment.
 * It is sent in the Authorization header and nowhere else: it is never put in
 * a result, an error, or a log line. `redact` is a second guard for any text
 * from Monid that is logged.
 */

export const MONID_API = 'https://api.monid.ai';

/** Run statuses after which a run does not change (Monid's own list). */
const TERMINAL = new Set(['COMPLETED', 'FAILED', 'BLOCKED', 'STOPPED', 'TIMED_OUT']);

/** The largest answer read from Monid, or from a download link it gives. */
export const MAX_MONID_BYTES = 4_000_000;

export interface MonidRunInput {
  provider: string;
  endpoint: string;
  queryParams: Record<string, string | number>;
}

export interface MonidOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** The time by which an answer is needed, in ms since the epoch. */
  deadline: number;
  /** How long to wait between polls of a run that is still going. */
  pollMs?: number;
  now?: () => number;
}

/** What a run came to, in words the server maps to an HTTP status. */
export type MonidOutcome =
  /** The provider answered 2xx, with this data. */
  | { kind: 'ok'; runId: string; cost: number | undefined; data: unknown }
  /** The provider answered 4xx: the input was refused or the item does not exist. */
  | { kind: 'refused'; runId: string; cost: number | undefined; providerStatus: number; detail: unknown }
  /** Anything else: the provider or Monid failed, refused our key, or ran out of time. */
  | { kind: 'failed'; runId: string | undefined; cost: number | undefined; reason: FailureReason; detail?: string };

export type FailureReason =
  | 'provider_error' // the provider answered 5xx, or the run FAILED or was STOPPED
  | 'timeout' // the run TIMED_OUT, or our deadline passed first
  | 'blocked' // a workspace control (balance, budget, cap) blocked the run
  | 'monid_auth' // Monid refused the key (401/403)
  | 'monid_balance' // Monid said the balance is too low (402), or blocked the run on the workspace wallet's balance
  | 'monid_rate_limited' // Monid's own 429
  | 'monid_error' // Monid answered something else we cannot use
  | 'unreachable'; // no answer from Monid at all

/** Replace every appearance of the key in a piece of text. */
export function redact(text: string, apiKey: string): string {
  return apiKey.length >= 8 ? text.split(apiKey).join('[redacted]') : text;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class Deadline extends Error {}

async function readCapped(res: Response): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > MAX_MONID_BYTES) throw new RangeError('too large');
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_MONID_BYTES) {
      await reader.cancel().catch(() => {});
      throw new RangeError('too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Monid's envelope for an answer too large to give inline: one key holding a download link on sfs.monid.ai. */
function overflowLink(output: unknown): string | undefined {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return undefined;
  const values = Object.values(output);
  if (values.length !== 1) return undefined;
  const env = values[0] as Record<string, unknown> | null;
  if (!env || typeof env !== 'object' || typeof env.download_link !== 'string') return undefined;
  const allowed = ['download_link', 'content_type', 'link_expires_at', 'file_expires_at'];
  if (!Object.keys(env).every((k) => allowed.includes(k))) return undefined;
  try {
    const url = new URL(env.download_link);
    const host = url.hostname;
    if (url.protocol !== 'https:' || !(host === 'sfs.monid.ai' || (host.startsWith('sfs.') && host.endsWith('.monid.ai')))) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

interface RunBody {
  runId?: string;
  status?: string;
  cost?: { value?: number } | null;
  providerResponse?: { httpStatus?: number; data?: unknown; error?: unknown } | null;
  output?: unknown;
  error?: { message?: string; code?: string } | string;
  /** Why a BLOCKED run was blocked, in words. */
  reason?: string;
  /** The workspace controls that blocked it. */
  controls?: Array<{ controlId?: string; controlType?: string }>;
}

/** A BLOCKED run that the workspace wallet's balance blocked: Monid names the control. */
const blockedOnBalance = (run: RunBody): boolean =>
  Array.isArray(run.controls) && run.controls.some((c) => /WALLET_BALANCE/.test(`${c?.controlId ?? ''} ${c?.controlType ?? ''}`));

const costOf = (run: RunBody): number | undefined => (typeof run.cost?.value === 'number' ? run.cost.value : undefined);

/**
 * Run one Monid endpoint and wait for it, no later than `deadline`.
 * Never throws for a failure Monid or the provider reports: it returns `failed`.
 */
export async function runMonid(input: MonidRunInput, options: MonidOptions): Promise<MonidOutcome> {
  const base = (options.baseUrl ?? MONID_API).replace(/\/+$/, '');
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const pollMs = options.pollMs ?? 1500;
  const headers = { Authorization: `Bearer ${options.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' };

  const call = async (method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
    const left = options.deadline - now();
    if (left <= 0) throw new Deadline();
    const res = await doFetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(left),
    });
    const raw = await readCapped(res);
    let json: unknown;
    try {
      json = raw === '' ? undefined : JSON.parse(raw);
    } catch {
      json = undefined;
    }
    return { status: res.status, json };
  };

  let runId: string | undefined;
  let cost: number | undefined;
  const failed = (reason: FailureReason, detail?: string): MonidOutcome => ({ kind: 'failed', runId, cost, reason, detail });

  try {
    const started = await call('POST', '/v1/run', { provider: input.provider, endpoint: input.endpoint, input: { queryParams: input.queryParams } });
    let run = (started.json ?? {}) as RunBody;
    const isRun = typeof run === 'object' && run !== null && typeof run.runId === 'string' && typeof run.status === 'string';
    if (!isRun) {
      const message = typeof run?.error === 'object' ? run.error?.message : typeof run?.error === 'string' ? run.error : undefined;
      if (started.status === 401 || started.status === 403) return failed('monid_auth', message);
      if (started.status === 402) return failed('monid_balance', message);
      if (started.status === 429) return failed('monid_rate_limited', message);
      return failed('monid_error', `HTTP ${started.status}${message ? `: ${message}` : ''}`);
    }
    runId = run.runId;
    cost = costOf(run);

    while (!TERMINAL.has(run.status!)) {
      if (options.deadline - now() <= pollMs) throw new Deadline();
      await sleep(pollMs);
      const polled = await call('GET', `/v1/runs/${encodeURIComponent(runId!)}`);
      if (polled.status === 429) continue;
      const next = polled.json as RunBody | undefined;
      if (!next || typeof next.status !== 'string') return failed('monid_error', `HTTP ${polled.status} while polling`);
      run = next;
      cost = costOf(run) ?? cost;
    }

    if (run.status === 'BLOCKED') {
      const why = typeof run.reason === 'string' ? run.reason.slice(0, 200) : undefined;
      return failed(blockedOnBalance(run) ? 'monid_balance' : 'blocked', why);
    }
    if (run.status === 'TIMED_OUT') return failed('timeout');
    if (run.status !== 'COMPLETED') return failed('provider_error', `run ${run.status}`);

    const providerStatus = run.providerResponse?.httpStatus ?? 0;
    if (providerStatus >= 500 || providerStatus === 0) return failed('provider_error', `provider answered ${providerStatus || 'nothing'}`);
    if (providerStatus === 408 || providerStatus === 429) return failed('provider_error', `provider answered ${providerStatus}`);
    if (providerStatus >= 400) {
      return { kind: 'refused', runId: runId!, cost, providerStatus, detail: run.providerResponse?.error ?? run.providerResponse?.data ?? run.output };
    }

    let data = run.providerResponse?.data ?? run.output;
    const link = overflowLink(data);
    if (link) {
      const left = options.deadline - now();
      if (left <= 0) throw new Deadline();
      const res = await doFetch(link, { signal: AbortSignal.timeout(left) });
      if (!res.ok) return failed('monid_error', `download answered ${res.status}`);
      data = JSON.parse(await readCapped(res));
    }
    return { kind: 'ok', runId: runId!, cost, data };
  } catch (error) {
    if (error instanceof Deadline || (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))) return failed('timeout');
    if (error instanceof RangeError) return failed('monid_error', 'answer too large');
    if (error instanceof SyntaxError) return failed('monid_error', 'answer was not JSON');
    return failed('unreachable');
  }
}
