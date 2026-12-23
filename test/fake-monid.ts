/**
 * A fake of Monid's REST API for tests: POST /v1/run and GET /v1/runs/:id.
 * Each test sets `next` to say how the coming run behaves. No network.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';

export interface FakeRun {
  /** What POST /v1/run answers with (HTTP status), when it is not a run. */
  httpStatus?: number;
  /** A non-run body for that status. */
  body?: unknown;
  /** Statuses the run goes through, one per poll; the first is what POST answers. */
  statuses?: string[];
  providerStatus?: number;
  data?: unknown;
  error?: unknown;
  cost?: number;
  /** For a BLOCKED run: Monid's reason and the controls that blocked it. */
  reason?: string;
  controls?: Array<{ controlId?: string; controlType?: string }>;
  /** Delay before POST answers, in ms. */
  delayMs?: number;
}

export interface Seen {
  method: string;
  path: string;
  authorization: string | undefined;
  body: unknown;
}

export interface FakeMonid {
  url: string;
  seen: Seen[];
  next: FakeRun;
  close: () => Promise<void>;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text === '' ? undefined : JSON.parse(text);
}

export async function startFakeMonid(): Promise<FakeMonid> {
  const runs = new Map<string, { plan: FakeRun; step: number }>();
  let counter = 0;
  const fake = { seen: [] as Seen[], next: {} as FakeRun } as FakeMonid;

  const runBody = (id: string) => {
    const entry = runs.get(id)!;
    const statuses = entry.plan.statuses ?? ['COMPLETED'];
    const status = statuses[Math.min(entry.step, statuses.length - 1)]!;
    const done = status === 'COMPLETED';
    return {
      runId: id,
      status,
      cost: done ? { value: entry.plan.cost ?? 0.00015, currency: 'USD' } : null,
      providerResponse: done ? { httpStatus: entry.plan.providerStatus ?? 200, data: entry.plan.data, error: entry.plan.error } : null,
      ...(status === 'BLOCKED' ? { reason: entry.plan.reason, controls: entry.plan.controls } : {}),
    };
  };

  const server: Server = createServer(async (req, res) => {
    const body = await readBody(req);
    fake.seen.push({ method: req.method!, path: req.url!, authorization: req.headers.authorization, body });
    const reply = (status: number, value: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (req.method === 'POST' && req.url === '/v1/run') {
      const plan = fake.next;
      if (plan.delayMs) await new Promise((r) => setTimeout(r, plan.delayMs));
      if (plan.httpStatus !== undefined) return reply(plan.httpStatus, plan.body ?? { error: { message: 'refused' } });
      const id = `run_${++counter}`;
      runs.set(id, { plan, step: 0 });
      return reply(200, runBody(id));
    }
    const match = /^\/v1\/runs\/([^/]+)$/.exec(req.url ?? '');
    if (req.method === 'GET' && match && runs.has(match[1]!)) {
      runs.get(match[1]!)!.step += 1;
      return reply(200, runBody(match[1]!));
    }
    reply(404, { error: { message: 'not found' } });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  fake.url = `http://127.0.0.1:${address.port}`;
  fake.close = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return fake;
}
