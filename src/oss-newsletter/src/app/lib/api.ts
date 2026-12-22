/** Typed calls to the admin API. Types come from src/shared/api.ts. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    method: init.method ?? "GET",
    headers: init.body === undefined || isForm ? {} : { "content-type": "application/json" },
    body: init.body === undefined ? undefined : isForm ? (init.body as FormData) : JSON.stringify(init.body),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: response.statusText }));
    throw new ApiRequestError(response.status, body.error);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}
