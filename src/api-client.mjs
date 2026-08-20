const DEFAULT_TIMEOUT_MS = 10_000;

export class ApiRequestError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'ApiRequestError';
    Object.assign(this, details);
  }
}

function buildUrl(endpoint, query = {}) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new ApiRequestError(`올바르지 않은 API URL입니다: ${endpoint}`);
  }

  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      value.forEach((item) => url.searchParams.append(key, String(item)));
    } else {
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

function parseResponseBody(rawBody, contentType) {
  if (!rawBody) return null;
  if (contentType.includes('application/json') || contentType.includes('+json')) {
    try {
      return JSON.parse(rawBody);
    } catch {
      return rawBody;
    }
  }
  return rawBody;
}

function readPath(value, path) {
  return path.split('.').reduce((current, key) => current?.[key], value);
}

function validateRequired({ headers, query, body, required, multipart }) {
  if (!required) return [];
  const missing = [];
  const normalizedHeaders = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  for (const name of required.headers ?? []) if (!String(normalizedHeaders[name.toLowerCase()] ?? '').trim()) missing.push(`Header: ${name}`);
  for (const name of required.query ?? []) if (!String(query[name] ?? '').trim()) missing.push(`Query: ${name}`);
  for (const path of required.bodyPaths ?? []) {
    const value = readPath(body, path);
    if (value === undefined || value === null || value === '') missing.push(`Body: ${path}`);
  }
  const multipartFields = new Map((multipart?.fields ?? []).map((item) => [item.name, item.value]));
  const multipartFiles = new Map((multipart?.files ?? []).map((item) => [item.name, item.base64]));
  for (const name of required.formFields ?? []) if (!String(multipartFields.get(name) ?? '').trim()) missing.push(`Form: ${name}`);
  for (const name of required.files ?? []) if (!multipartFiles.get(name)) missing.push(`File: ${name}`);
  return missing;
}

function createMultipartBody(multipart, requestHeaders) {
  const form = new FormData();
  for (const item of multipart.fields ?? []) form.append(item.name, String(item.value ?? ''));
  for (const item of multipart.files ?? []) {
    if (!item.base64) continue;
    const bytes = Buffer.from(item.base64, 'base64');
    form.append(item.name, new Blob([bytes], { type: item.contentType || 'application/octet-stream' }), item.filename || 'upload.bin');
  }
  requestHeaders.delete('content-type');
  return form;
}

/**
 * API 엔드포인트를 호출하고 직렬화 가능한 응답 정보를 반환한다.
 */
export async function callApi({
  endpoint,
  method = 'GET',
  headers = {},
  query = {},
  body,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  rejectOnHttpError = true,
  required,
  multipart,
} = {}) {
  if (!endpoint) throw new ApiRequestError('endpoint는 필수입니다.');
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new ApiRequestError('timeoutMs는 0보다 큰 숫자여야 합니다.');
  }
  const validationWarnings = validateRequired({ headers, query, body, required, multipart });

  const url = buildUrl(endpoint, query);
  const requestHeaders = new Headers(headers);
  let requestBody = body;

  if (multipart) requestBody = createMultipartBody(multipart, requestHeaders);

  if (!multipart && body !== undefined && body !== null && typeof body === 'object' && !(body instanceof FormData)) {
    requestBody = JSON.stringify(body);
    if (!requestHeaders.has('content-type')) {
      requestHeaders.set('content-type', 'application/json; charset=utf-8');
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();

  try {
    const response = await fetch(url, {
      method: method.toUpperCase(),
      headers: requestHeaders,
      body: ['GET', 'HEAD'].includes(method.toUpperCase()) ? undefined : requestBody,
      signal: controller.signal,
    });
    const rawBody = await response.text();
    const result = {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      url: response.url,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
      headers: Object.fromEntries(response.headers.entries()),
      data: parseResponseBody(rawBody, response.headers.get('content-type') ?? ''),
      validationWarnings,
    };

    if (!response.ok && rejectOnHttpError) {
      throw new ApiRequestError(`API 호출 실패: HTTP ${response.status} ${response.statusText}`, {
        response: result,
      });
    }
    return result;
  } catch (error) {
    if (error instanceof ApiRequestError) throw error;
    if (error?.name === 'AbortError') {
      throw new ApiRequestError(`API 호출 시간 초과 (${timeoutMs}ms)`, { cause: error });
    }
    throw new ApiRequestError(`API 호출 중 네트워크 오류가 발생했습니다: ${error.message}`, {
      cause: error,
    });
  } finally {
    clearTimeout(timeout);
  }
}
