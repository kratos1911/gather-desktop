import { LibraryClientError } from "./libraryClient";
import { isPilotIdentity } from "./pilotAuth";

const BASE = "https://fatolholcjxpwocnpzws.supabase.co/auth/v1";
const REFRESH_PATH = "/token?grant_type=refresh_token";
const INVALID_REFRESH_CODES = new Set([
  "refresh_token_not_found",
  "refresh_token_already_used",
  "session_not_found",
  "session_expired",
  "user_not_found",
  "user_banned",
]);

async function authRequest(
  path: string,
  body: object,
  key: string,
  signal: AbortSignal,
  bearer?: string,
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
    const response = await fetch(
      (bearer ? BASE.replace("/auth/v1", "/rest/v1") : BASE) + path,
      {
        method: "POST",
        headers: {
          apikey: key,
          "Content-Type": "application/json",
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
      },
    );
    if (path === "/recover" && response.status === 429) return {};
    if (
      (!response.ok && path !== REFRESH_PATH) ||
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
    const result = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    if (!response.ok) {
      if (
        [400, 401, 403].includes(response.status) &&
        INVALID_REFRESH_CODES.has(result?.error_code ?? result?.code)
      )
        throw new LibraryClientError("remembered_session_expired");
      throw new Error();
    }
    return result;
  } catch (error) {
    if (error instanceof LibraryClientError) throw error;
    throw new LibraryClientError(
      signal.aborted
        ? "cancelled"
        : bearer
          ? "trial_status_unavailable"
          : path === "/recover"
            ? "reset_request_failed"
            : path === "/signup"
              ? "signup_failed"
              : path === REFRESH_PATH
                ? "remembered_session_unavailable"
                : "pilot_signin_failed",
    );
  } finally {
    controller.abort();
    void reader?.cancel().catch(() => {});
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

export async function requestPasswordReset(
  email: string,
  key: string,
  signal: AbortSignal,
): Promise<void> {
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 254)
    throw new LibraryClientError("reset_request_failed");
  await authRequest("/recover", { email: normalized }, key, signal);
}

export type TrialAccess =
  | { state: "active"; expiresAt: number; remainingMs: number }
  | { state: "pilot" | "expired" | "pending" | "unavailable" };

export async function checkTrialAccess(
  token: string,
  key: string,
  signal: AbortSignal,
  requestExtension = false,
): Promise<TrialAccess> {
  if (!/^[\x21-\x7e]{1,8192}$/.test(token))
    throw new LibraryClientError("invalid_session");
  const result = await authRequest(
    "/rpc/gather_trial_access",
    { p_request_extension: requestExtension },
    key,
    signal,
    token,
  );
  const state = result?.state;
  if (state === "active") {
    const expiresAt = Date.parse(result.expires_at);
    const remainingMs = expiresAt - Date.parse(result.server_at);
    if (
      Number.isFinite(remainingMs) &&
      remainingMs > 0 &&
      remainingMs <= 86400000
    )
      return { state, expiresAt, remainingMs };
  }
  if (
    state === "pilot" ||
    state === "expired" ||
    state === "pending" ||
    state === "unavailable"
  )
    return { state };
  throw new LibraryClientError("trial_status_unavailable");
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

export type RenewableSession = {
  email: string;
  userId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
};

function renewableSession(
  result: Record<string, unknown>,
  publicTrial: boolean,
  expectedEmail?: string,
): RenewableSession {
  const user = result?.user as Record<string, unknown> | undefined;
  const email = typeof user?.email === "string" ? user.email.toLowerCase() : "";
  const userId = user?.id;
  const { access_token, refresh_token, expires_in } = result ?? {};
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    (expectedEmail !== undefined && email !== expectedEmail) ||
    typeof userId !== "string" ||
    (publicTrial
      ? !user?.email_confirmed_at ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
          userId,
        )
      : !isPilotIdentity(email, userId)) ||
    typeof access_token !== "string" ||
    !/^[\x21-\x7e]{1,8192}$/.test(access_token) ||
    typeof refresh_token !== "string" ||
    !/^[\x21-\x7e]{1,2048}$/.test(refresh_token) ||
    typeof expires_in !== "number" ||
    !Number.isSafeInteger(expires_in) ||
    expires_in < 1 ||
    expires_in > 86400
  )
    throw new LibraryClientError("invalid_session");
  return {
    email,
    userId,
    accessToken: access_token,
    refreshToken: refresh_token,
    expiresAt: Date.now() + expires_in * 1000,
  };
}

export async function signInRenewable(
  email: string,
  password: string,
  key: string,
  signal: AbortSignal,
  publicTrial: boolean,
): Promise<RenewableSession> {
  const normalized = email.trim().toLowerCase();
  const result = await authRequest(
    "/token?grant_type=password",
    { email: normalized, password },
    key,
    signal,
  );
  return renewableSession(result, publicTrial, normalized);
}

export async function refreshRenewable(
  refreshToken: string,
  key: string,
  signal: AbortSignal,
  publicTrial: boolean,
): Promise<RenewableSession> {
  return renewableSession(
    await authRequest(
      REFRESH_PATH,
      { refresh_token: refreshToken },
      key,
      signal,
    ),
    publicTrial,
  );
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
