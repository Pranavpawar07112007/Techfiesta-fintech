import { createClient } from '@/lib/supabase/client';
import { getFastApiBaseUrl } from '@/lib/supabase/types';

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(message: string, status: number, detail?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

async function getAccessToken(): Promise<string> {
  const supabase = createClient();
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();

  if (error || !session?.access_token) {
    throw new ApiError('Your session has expired. Please sign in again.', 401);
  }

  return session.access_token;
}

function buildUrl(path: string): string {
  const baseUrl = getFastApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${baseUrl}${normalizedPath}`;
}

async function parseErrorMessage(response: Response): Promise<{ message: string; detail: unknown }> {
  const fallback = `Request failed with status ${response.status}`;
  try {
    const body = (await response.json()) as Record<string, unknown>;
    if (typeof body.detail === 'string') {
      return { message: body.detail, detail: body };
    }
    if (Array.isArray(body.detail) && body.detail.length > 0) {
      const formatted = body.detail
        .map((item) => {
          if (item && typeof item === 'object') {
            const entry = item as { loc?: unknown[]; msg?: string };
            const field = Array.isArray(entry.loc)
              ? entry.loc.filter((p) => p !== 'body').join('.')
              : '';
            const msg = typeof entry.msg === 'string' ? entry.msg : JSON.stringify(item);
            return field ? `${field}: ${msg}` : msg;
          }
          return String(item);
        })
        .join('; ');
      return { message: formatted || fallback, detail: body };
    }
    if (typeof body.message === 'string') {
      return { message: body.message, detail: body };
    }
    return { message: fallback, detail: body };
  } catch {
    return { message: fallback, detail: null };
  }
}

async function request<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  isFormData = false
): Promise<T> {
  const token = await getAccessToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };

  let payload: BodyInit | undefined;
  if (body !== undefined) {
    if (isFormData && body instanceof FormData) {
      payload = body;
    } else {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
  }

  const response = await fetch(buildUrl(path), {
    method,
    headers,
    body: payload,
  });

  if (!response.ok) {
    const { message, detail } = await parseErrorMessage(response);
    throw new ApiError(message, response.status, detail);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export function apiGet<T>(path: string): Promise<T> {
  return request<T>('GET', path);
}

export function apiPost<T>(path: string, body?: unknown): Promise<T> {
  return request<T>('POST', path, body);
}

export function apiPatch<T>(path: string, body?: unknown): Promise<T> {
  return request<T>('PATCH', path, body);
}

export function apiDelete<T>(path: string): Promise<T> {
  return request<T>('DELETE', path);
}

export function apiUpload<T>(path: string, formData: FormData): Promise<T> {
  return request<T>('POST', path, formData, true);
}
