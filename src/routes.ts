/**
 * The routes this API sells, and how each one's query is checked and turned
 * into a Monid run. Inputs match `monid inspect -p litescrape -e <endpoint>`
 * (read 2026-12-16): same names, same patterns, same limits.
 */

export const PROVIDER = 'litescrape';

/** Seconds Litescrape may spend before giving up. A call it gives up on is not billed. Below the server's own deadline. */
export const PROVIDER_TIMEOUT_SECONDS = 14;

export type Parsed = { ok: true; params: Record<string, string | number> } | { ok: false; error: string };

export interface Route {
  path: string;
  endpoint: string;
  summary: string;
  /** Checks the query and returns Monid's queryParams, or a message for a 400. */
  parse: (query: URLSearchParams) => Parsed;
  /** Says whether a 2xx answer actually holds what was asked for. */
  hasData: (data: unknown) => boolean;
}

const HANDLE = /^@?[A-Za-z0-9_.]{1,24}$/;
const NUMERIC_ID = /^[0-9]{1,25}$/;
const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const MAX_URL = 2048;
const TIKTOK_HOST = /(^|\.)tiktok\.com$/i;

const fail = (error: string) => ({ ok: false as const, error });

function onlyKeys(query: URLSearchParams, allowed: string[]): string | undefined {
  for (const key of new Set(query.keys())) {
    if (!allowed.includes(key)) return `unknown parameter "${key.slice(0, 40)}"; this route takes ${allowed.join(', ')}`;
    if (query.getAll(key).length > 1) return `"${key}" is given more than once`;
  }
  return undefined;
}

/** A TikTok post given by url or video_id, exactly one of them. */
function postParams(query: URLSearchParams): { ok: true; params: Record<string, string> } | { ok: false; error: string } {
  const url = query.get('url');
  const videoId = query.get('video_id');
  if ((url === null) === (videoId === null)) return fail('give exactly one of url or video_id');
  if (videoId !== null) {
    if (!NUMERIC_ID.test(videoId)) return fail('video_id is a number of up to 25 digits');
    return { ok: true, params: { video_id: videoId } };
  }
  if (url!.length > MAX_URL) return fail(`url is longer than ${MAX_URL} characters`);
  let parsed: URL;
  try {
    parsed = new URL(url!);
  } catch {
    return fail('url is not a URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return fail('url must be an http(s) TikTok link');
  if (!TIKTOK_HOST.test(parsed.hostname)) return fail('url must be a tiktok.com link (a video, photo post, or vm/vt short link)');
  return { ok: true, params: { url: parsed.href } };
}

const nonEmptyObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length > 0;

export const ROUTES: Route[] = [
  {
    path: '/v1/tiktok/profile',
    endpoint: '/tiktok/profile',
    summary: 'A public TikTok profile and its statistics, by handle or numeric user_id.',
    parse(query): Parsed {
      const extra = onlyKeys(query, ['handle', 'user_id']);
      if (extra) return fail(extra);
      const handle = query.get('handle');
      const userId = query.get('user_id');
      if ((handle === null) === (userId === null)) return fail('give exactly one of handle or user_id');
      if (handle !== null) {
        if (!HANDLE.test(handle)) return fail('handle is 1 to 24 letters, digits, _ or ., with or without a leading @');
        return { ok: true, params: { handle: handle.replace(/^@/, '') } };
      }
      if (!NUMERIC_ID.test(userId!)) return fail('user_id is a number of up to 25 digits');
      return { ok: true, params: { user_id: userId! } };
    },
    hasData: (data) => nonEmptyObject(data) && nonEmptyObject((data as Record<string, unknown>).user ?? data),
  },
  {
    path: '/v1/tiktok/video',
    endpoint: '/tiktok/video',
    summary: 'One TikTok video or photo post with its media and metrics, by url or video_id.',
    parse(query): Parsed {
      const extra = onlyKeys(query, ['url', 'video_id']);
      return extra ? fail(extra) : postParams(query);
    },
    hasData: (data) => nonEmptyObject(data) && nonEmptyObject((data as Record<string, unknown>).item ?? data),
  },
  {
    path: '/v1/tiktok/transcript',
    endpoint: '/tiktok/transcript',
    summary: "A TikTok post's captions with timed segments, by url or video_id, optionally in a language such as eng-US.",
    parse(query): Parsed {
      const extra = onlyKeys(query, ['url', 'video_id', 'language']);
      if (extra) return fail(extra);
      const post = postParams(query);
      if (!post.ok) return post;
      const language = query.get('language');
      if (language !== null) {
        if (!LANGUAGE.test(language)) return fail('language is a code such as eng-US');
        return { ok: true, params: { ...post.params, language } };
      }
      return post;
    },
    hasData: (data) => {
      if (!nonEmptyObject(data)) return false;
      const d = data as Record<string, unknown>;
      return (typeof d.text === 'string' && d.text.trim() !== '') || (Array.isArray(d.segments) && d.segments.length > 0);
    },
  },
  {
    path: '/v1/tiktok/trending',
    endpoint: '/tiktok/trending-feed',
    summary: "A page of posts from TikTok's trending feed (a rotating sample, not dated or regional); count 1 to 35, default 10.",
    parse(query): Parsed {
      const extra = onlyKeys(query, ['count']);
      if (extra) return fail(extra);
      const raw = query.get('count');
      if (raw === null) return { ok: true, params: { count: 10 } };
      if (!/^[0-9]{1,2}$/.test(raw) || Number(raw) < 1 || Number(raw) > 35) return fail('count is a whole number from 1 to 35');
      return { ok: true, params: { count: Number(raw) } };
    },
    hasData: (data) => nonEmptyObject(data) && Array.isArray((data as Record<string, unknown>).items) && ((data as { items: unknown[] }).items.length > 0),
  },
];
