/**
 * NichePop 页面调用接口用的客户端：走模板的 apiRequest（lib/api.ts），
 * 带上当前登录的 token，地址来自 NEXT_PUBLIC_API_BASE_URL；401 时清掉登录状态。
 * 用相对路径引用，lib/api/* 才能在 tests/ 里直接测。
 */

import { ApiError, apiRequest, type ApiEnvelope } from '../api';
import { clearSessionIfToken, readSession } from '../auth';
import { apiUrl } from '../env';

function withQuery(endpoint: string, params?: object): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null) query.set(key, String(value));
  }
  const search = query.toString();
  return search ? `${endpoint}?${search}` : endpoint;
}

export class ApiClient {
  private request<T>(endpoint: string, method: string, data?: unknown, signal?: AbortSignal): Promise<T> {
    return apiRequest<T>(endpoint, { method, authToken: readSession()?.token, json: data, ...(signal ? { signal } : {}) });
  }

  /** `signal`: aborting it drops the request. */
  get<T>(endpoint: string, params?: object, options: { signal?: AbortSignal } = {}): Promise<T> {
    return this.request<T>(withQuery(endpoint, params), 'GET', undefined, options.signal);
  }

  /** `signal`: aborting it drops the request (the server sees the connection close). */
  post<T>(endpoint: string, data?: unknown, options: { signal?: AbortSignal } = {}): Promise<T> {
    return this.request<T>(endpoint, 'POST', data, options.signal);
  }

  put<T>(endpoint: string, data?: unknown): Promise<T> {
    return this.request<T>(endpoint, 'PUT', data);
  }

  patch<T>(endpoint: string, data?: unknown): Promise<T> {
    return this.request<T>(endpoint, 'PATCH', data);
  }

  delete<T>(endpoint: string): Promise<T> {
    return this.request<T>(endpoint, 'DELETE');
  }

  /**
   * For the Agent endpoints that answer 201/202 with the bare object instead of the
   * envelope (creating a conversation, sending a message, starting a report). Errors
   * still come in the envelope and become an ApiError, as with apiRequest.
   */
  async postBare<T>(endpoint: string, data?: unknown): Promise<T> {
    const token = readSession()?.token;
    const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(apiUrl(endpoint), { method: 'POST', headers, body: JSON.stringify(data ?? {}), cache: 'no-store' });
    const body = (response.headers.get('content-type') || '').includes('application/json') ? await response.json() : null;
    if (response.ok) return body as T;
    throw refusal(response, body, token);
  }

  /**
   * For the Agent's server-sent events: the open response, its body still to be read
   * (lib/api/run-stream.ts). A refusal (402, 409, …) comes in the envelope and becomes an ApiError.
   */
  async stream(endpoint: string, init: { method?: 'GET' | 'POST'; data?: unknown; signal?: AbortSignal } = {}): Promise<Response> {
    const token = readSession()?.token;
    const headers: Record<string, string> = { Accept: 'text/event-stream' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (init.data !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(apiUrl(endpoint), {
      method: init.method ?? 'GET',
      headers,
      body: init.data === undefined ? undefined : JSON.stringify(init.data),
      cache: 'no-store',
      signal: init.signal,
    });
    if (response.ok) return response;
    const body = (response.headers.get('content-type') || '').includes('application/json') ? await response.json().catch(() => null) : null;
    throw refusal(response, body, token);
  }
}

function refusal(response: Response, body: unknown, token: string | undefined): ApiError {
  const envelope = body as ApiEnvelope<unknown> | null;
  if (response.status === 401 && token) clearSessionIfToken(token);
  return new ApiError(envelope?.msg?.trim() || `http ${response.status}`, response.status, envelope?.code ?? response.status, envelope?.data, response.headers.get('x-request-id') || '');
}

export const apiClient = new ApiClient();

/** One path segment, escaped. */
export const segment = (value: string) => encodeURIComponent(value);

/**
 * The API refused the request as signed out (401): the session expired, or the request went without
 * one because it had just expired here (lib/auth.ts). The page has already gone to its signed-out
 * state and says "登录已过期，请重新登录" (components/auth/session-expired-dialog.tsx).
 */
export function isSignedOut(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.code === 401);
}

/** NichePop's reason for a refusal, from `data.code`: e.g. PLAN_LIMIT_REACHED, DUPLICATE, BUSY, INSUFFICIENT_CREDITS; "" otherwise. */
/** The request never reached the backend: offline, or the connection dropped (fetch throws a TypeError). */
export function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof ApiError && error.status === 0);
}

/**
 * A delete refused because what it deletes is still being written: an older backend answers 409
 * (`BUSY` for a conversation, `REPORT_GENERATING` for a report); since backend #156/#190 it stops the
 * run and deletes instead.
 */
export function refusedWhileGenerating(error: unknown): boolean {
  const code = errorCode(error);
  return code === 'BUSY' || code === 'REPORT_GENERATING' || (error instanceof ApiError && error.status === 409 && !code);
}

/**
 * A 404 that is the router's own: an older backend without the address. No JSON envelope came back, so
 * `refusal` below made up the message `http 404` and there is no data. One the backend wrote has an
 * envelope (its own message, maybe `data.code: NOT_FOUND`): that is "no such thing", not "no such address".
 */
export function isRouteMissing(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404 && error.message === 'http 404' && error.data == null && !errorCode(error);
}

export function errorCode(error: unknown): string {
  const code = error instanceof ApiError ? (error.data as { code?: unknown } | null | undefined)?.code : undefined;
  return typeof code === 'string' ? code : '';
}
