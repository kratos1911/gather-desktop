import { LibraryClientError } from "./libraryClient";

const BASE = "https://fatolholcjxpwocnpzws.supabase.co/auth/v1";

async function authRequest(
  path: string,
  body: object,
  key: string,
  signal: AbortSignal,
) {
  if (!key.startsWith("sb_publishable_") || key.length > 8192 || /\s/.test(key))
    throw new LibraryClientError("invalid_configuration");
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) controller.abort();
  const timer = setTimeout(abort, 10000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetch(BASE + path, {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
    });
    if (
      !response.ok ||
      response.headers.get("content-type")?.split(";")[0] !==
        "application/json" ||
      !response.body
    )
      throw new Error();
    reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 65536) throw new Error();
      chunks.push(part.value);
    }
    if (controller.signal.aborted) throw new Error();
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new LibraryClientError(
      signal.aborted
        ? "cancelled"
        : path === "/signup"
          ? "signup_failed"
          : "pilot_signin_failed",
    );
  } finally {
    controller.abort();
    void reader?.cancel().catch(() => {});
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

export async function signInPublic(
  email: string,
  password: string,
  key: string,
  signal: AbortSignal,
): Promise<string> {
  const normalized = email.trim().toLowerCase();
  const result = await authRequest(
    "/token?grant_type=password",
    { email: normalized, password },
    key,
    signal,
  );
  if (
    result?.user?.email?.toLowerCase() !== normalized ||
    !result.user.email_confirmed_at ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      result.user.id,
    ) ||
    typeof result.access_token !== "string" ||
    !/^[\x21-\x7e]{1,8192}$/.test(result.access_token)
  )
    throw new LibraryClientError("pilot_signin_failed");
  return result.access_token;
}

export async function signUpPublic(
  email: string,
  password: string,
  birth: string,
  key: string,
  signal: AbortSignal,
): Promise<void> {
  const date = new Date(birth + "T00:00:00Z");
  const today = new Date();
  let age = today.getUTCFullYear() - date.getUTCFullYear();
  if (
    today.getUTCMonth() < date.getUTCMonth() ||
    (today.getUTCMonth() === date.getUTCMonth() &&
      today.getUTCDate() < date.getUTCDate())
  )
    age--;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(birth) ||
    !Number.isFinite(date.valueOf()) ||
    date.toISOString().slice(0, 10) !== birth ||
    age < 18
  )
    throw new LibraryClientError("signup_age");
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
    password.length < 12 ||
    password.length > 1024
  )
    throw new LibraryClientError("signup_failed");
  const result = await authRequest(
    "/signup",
    {
      email: email.trim().toLowerCase(),
      password,
      data: { date_of_birth: birth },
    },
    key,
    signal,
  );
  if (!result || result.access_token)
    throw new LibraryClientError("signup_failed");
}
