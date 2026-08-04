export type ErrorPayload = { message?: unknown; error?: unknown; fields?: Record<string, unknown>; video?: unknown; series?: unknown };

export async function readJson<T>(response: Response, fallback: T): Promise<T> {
  return response.json().catch(() => fallback) as Promise<T>;
}

export async function readResponseBody(response: Response): Promise<ErrorPayload> {
  return response.json().catch(() => ({})) as Promise<ErrorPayload>;
}

export function responseError(body: ErrorPayload, fallback: string) {
  if (typeof body.message === "string" && body.message) return body.message;
  if (typeof body.error === "string" && body.error) return body.error;
  return fallback;
}

export function transportError(error: unknown, fallback: string) {
  console.error("Client request failed", error);
  return error instanceof Error && error.message ? `${fallback} Check your connection and try again.` : fallback;
}