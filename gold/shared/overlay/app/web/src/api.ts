export class ApiError extends Error {
  status: number;
  code: string;
  details: Record<string, unknown> | undefined;
  replay: boolean;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>, replay?: boolean) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.replay = !!replay;
  }
}

export interface ApiOptions {
  method?: string;
  body?: unknown;
  token?: string;
  idempotencyKey?: string;
}

export async function apiRequest<T>(path: string, opts: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers['X-Yanan-Session'] = opts.token;
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  let res: Response;
  try {
    res = await fetch(path, { method: opts.method || 'GET', headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, cache: 'no-store' });
  } catch (err) {
    throw new ApiError(0, 'NETWORK_ERROR', '网络不可用');
  }
  let data: any = null;
  try { const text = await res.text(); data = text ? JSON.parse(text) : null; } catch (err) { data = null; }
  if (!res.ok) {
    const error = data && data.error ? data.error : {};
    throw new ApiError(res.status, error.code || ('HTTP_' + res.status), error.message || '请求失败', error.details, res.headers.get('x-idempotent-replay') === 'true');
  }
  return data as T;
}
