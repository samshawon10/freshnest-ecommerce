import type { Result } from "@freshnest/shared";
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
) {
  const response = await fetch("/api/v1/" + path, {
    method,
    credentials: "same-origin",
    signal,
    headers:
      method === "GET"
        ? {}
        : { "Content-Type": "application/json", "X-FreshNest": "1" },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
  });
  if (response.status === 204) return { data: undefined as T };
  const result: Result<T> = await response.json();
  if ("error" in result)
    throw Object.assign(new Error(result.error.message), {
      code: result.error.code,
      status: response.status,
      fields: result.error.fields,
    });
  return result;
}
