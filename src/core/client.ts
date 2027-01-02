import { CliError, statusToError } from './errors';
import { buildApiPath } from './validate';
import pkg from '../../package.json';

export const API_URL = 'https://api.bitqate.com';

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const MAX_429_RETRIES = 2;
const MAX_NETWORK_RETRIES = 1;
const RETRY_AFTER_CAP_S = 30;

export interface ClientOptions {
  token: string;
  verbose?: boolean;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retry?: boolean;
}

export class DryRunRequest extends Error {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;

  constructor(method: string, url: string, body: unknown) {
    super('dry run');
    this.method = method;
    this.url = url;
    this.body = body;
  }
}

function userAgent(): string {
  return `bitqate-cli/${pkg.version} (${process.platform}; ${process.arch})`;
}

async function readCappedText(resp: Response, limit: number): Promise<string> {
  if (!resp.body) return resp.text();
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) {
        await reader.cancel();
        throw new CliError('server', 'Response body too large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

export class ApiClient {
  private readonly token: string;
  private readonly verbose: boolean;
  private readonly dryRun: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly retry: boolean;

  constructor(opts: ClientOptions) {
    this.token = opts.token;
    this.verbose = !!opts.verbose;
    this.dryRun = !!opts.dryRun;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
    this.retry = opts.retry ?? true;
  }

  async request(
    method: string,
    segments: string[],
    opts: {
      query?: Record<string, string | number | undefined>;
      body?: unknown;
      timeoutMs?: number;
    } = {},
  ): Promise<any> {
    const path = buildApiPath(...segments);
    const url = new URL(API_URL + path);
    if (opts.query) {
      for (const [key, value] of Object.entries(opts.query)) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
    }
    const target = url.toString();

    if (this.dryRun && method !== 'GET') {
      throw new DryRunRequest(method, target, opts.body ?? null);
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/json',
      'User-Agent': userAgent(),
    };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const retryable = this.retry && method === 'GET';
    let retries429 = 0;
    let retriesNet = 0;

    for (;;) {
      const init: RequestInit = {
        method,
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(opts.timeoutMs ?? this.timeoutMs),
      };
      if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
      const started = Date.now();
      let resp: Response;
      try {
        resp = await this.fetchImpl(target, init);
      } catch (err) {
        if (retryable && retriesNet < MAX_NETWORK_RETRIES) {
          retriesNet++;
          continue;
        }
        if (method !== 'GET' && (err as Error)?.name === 'TimeoutError') {
          throw new CliError('network', 'The request timed out', {
            hint: 'It may still be running. Check it with: bitqate status',
          });
        }
        throw new CliError(
          'network',
          `Could not reach the API: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (this.verbose) {
        process.stderr.write(
          `${method} ${target} -> ${resp.status} (${Date.now() - started}ms)\n`,
        );
      }

      if (resp.status >= 300 && resp.status < 400) {
        throw new CliError(
          'server',
          `API returned an unexpected redirect (HTTP ${resp.status})`,
          { status: resp.status },
        );
      }

      if (resp.status === 429 && retryable && retries429 < MAX_429_RETRIES) {
        retries429++;
        const retryAfter = Math.min(
          Number(resp.headers.get('Retry-After')) || 1,
          RETRY_AFTER_CAP_S,
        );
        await new Promise((r) => setTimeout(r, retryAfter * 1000));
        continue;
      }

      return this.parseResponse(resp);
    }
  }

  private async parseResponse(resp: Response): Promise<any> {
    if (resp.status >= 300 && resp.status < 400) {
      throw new CliError(
        'server',
        `API returned an unexpected redirect (HTTP ${resp.status})`,
        { status: resp.status },
      );
    }

    const text = await readCappedText(resp, MAX_BODY_BYTES);
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      if (resp.status === 413) {
        throw new CliError(
          'usage',
          'Upload too large (HTTP 413). The limit is 50 MB compressed.',
        );
      }
      throw new CliError(
        'server',
        `API returned an unreadable response (HTTP ${resp.status})`,
        { status: resp.status },
      );
    }

    if (!resp.ok || (data && data.success === false)) {
      const message =
        data && typeof data.message === 'string'
          ? data.message
          : `Request failed (HTTP ${resp.status})`;
      const retryAfter = resp.headers.get('Retry-After');
      const error = statusToError(
        resp.status,
        message,
        retryAfter ? Number(retryAfter) : undefined,
      );
      if (typeof data?.buildLog === 'string') error.buildLog = data.buildLog;
      throw error;
    }
    return data;
  }

  async upload(
    segments: string[],
    data: Uint8Array,
    opts: {
      query?: Record<string, string | undefined>;
      summary: Record<string, unknown>;
    },
  ): Promise<any> {
    const url = new URL(API_URL + buildApiPath(...segments));
    if (opts.query) {
      for (const [key, value] of Object.entries(opts.query)) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
    }
    const target = url.toString();

    if (this.dryRun) {
      throw new DryRunRequest('POST', target, opts.summary);
    }

    let resp: Response;
    const started = Date.now();
    try {
      resp = await this.fetchImpl(target, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/json',
          'User-Agent': userAgent(),
          'Content-Type': 'application/gzip',
        },
        body: data,
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.max(this.timeoutMs, 600_000)),
      });
    } catch (err) {
      throw new CliError(
        'network',
        `Could not reach the API: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (this.verbose) {
      process.stderr.write(
        `POST ${target} -> ${resp.status} (${Date.now() - started}ms)\n`,
      );
    }
    return this.parseResponse(resp);
  }

  get(segments: string[], query?: Record<string, string | number | undefined>) {
    return this.request('GET', segments, { query });
  }

  post(segments: string[], body?: unknown, timeoutMs?: number) {
    return this.request('POST', segments, { body, timeoutMs });
  }

  put(segments: string[], body?: unknown) {
    return this.request('PUT', segments, { body });
  }

  patch(segments: string[], body?: unknown) {
    return this.request('PATCH', segments, { body });
  }

  delete(segments: string[], timeoutMs?: number) {
    return this.request('DELETE', segments, { timeoutMs });
  }

  // Long-lived GET for NDJSON streams (server logs). No overall timeout:
  // the caller stops it through `signal`. Errors map like request()'s.
  async stream(
    segments: string[],
    query: Record<string, string | number | undefined> = {},
    signal?: AbortSignal,
  ): Promise<Response> {
    const url = new URL(API_URL + buildApiPath(...segments));
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const started = Date.now();
    let resp: Response;
    try {
      resp = await this.fetchImpl(url.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/x-ndjson',
          'User-Agent': userAgent(),
        },
        redirect: 'manual',
        signal,
      });
    } catch (err) {
      throw new CliError(
        'network',
        `Could not reach the API: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (this.verbose) {
      process.stderr.write(
        `GET ${url} -> ${resp.status} (${Date.now() - started}ms)\n`,
      );
    }
    if (!resp.ok || !resp.body) {
      let message = `Request failed (HTTP ${resp.status})`;
      try {
        const data = JSON.parse(await readCappedText(resp, 64 * 1024));
        if (typeof data?.message === 'string') message = data.message;
      } catch {}
      const retryAfter = resp.headers.get('Retry-After');
      throw statusToError(
        resp.status,
        message,
        retryAfter ? Number(retryAfter) : undefined,
      );
    }
    return resp;
  }
}

export async function publicRequest(
  method: 'GET' | 'POST',
  path: string,
  opts: {
    body?: unknown;
    query?: Record<string, string>;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  } = {},
): Promise<any> {
  const url = new URL(API_URL + path);
  for (const [k, v] of Object.entries(opts.query ?? {}))
    url.searchParams.set(k, v);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': userAgent(),
  };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  let resp: Response;
  try {
    resp = await (opts.fetchImpl ?? fetch)(url.toString(), {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(opts.timeoutMs ?? REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new CliError(
      'network',
      `Could not reach BitQate: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const text = await readCappedText(resp, MAX_BODY_BYTES);
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new CliError(
      'server',
      `BitQate returned an unreadable response (HTTP ${resp.status})`,
      { status: resp.status },
    );
  }
  if (!resp.ok || (data && data.success === false)) {
    const retryAfter = resp.headers.get('Retry-After');
    throw statusToError(
      resp.status,
      typeof data?.message === 'string'
        ? data.message
        : `Request failed (HTTP ${resp.status})`,
      retryAfter ? Number(retryAfter) : undefined,
    );
  }
  return data;
}
