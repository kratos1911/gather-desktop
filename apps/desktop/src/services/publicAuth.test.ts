// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkTrialAccess,
  requestPasswordReset,
  signInPublic,
  signUpPublic,
} from "./publicAuth";
const key = "sb_publishable_synthetic";
const signal = () => new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());
describe("public confirmation flow", () => {
  it("requests recovery using only the normalized email and gives the same result for throttling", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("{}", {
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    vi.stubGlobal("fetch", send);
    await expect(
      requestPasswordReset(" Test@Example.invalid ", key, signal()),
    ).resolves.toBeUndefined();
    await expect(
      requestPasswordReset("test@example.invalid", key, signal()),
    ).resolves.toBeUndefined();
    const [url, request] = send.mock.calls[0];
    expect(url).toMatch(/\/auth\/v1\/recover$/);
    expect(JSON.parse(request.body)).toEqual({ email: "test@example.invalid" });
    expect(request.headers.Authorization).toBeUndefined();
  });
  it("uses the server clock for the trial and requests extensions for the signed-in account", async () => {
    const reply = (value: object) =>
      new Response(JSON.stringify(value), {
        headers: { "Content-Type": "application/json" },
      });
    const send = vi
      .fn()
      .mockResolvedValueOnce(
        reply({
          state: "active",
          expires_at: "2026-11-29T12:00:00Z",
          server_at: "2026-11-28T12:00:00Z",
        }),
      )
      .mockResolvedValueOnce(reply({ state: "pending" }));
    vi.stubGlobal("fetch", send);
    await expect(
      checkTrialAccess("test-token", key, signal()),
    ).resolves.toEqual({
      state: "active",
      expiresAt: Date.parse("2026-11-29T12:00:00Z"),
      remainingMs: 86400000,
    });
    await expect(
      checkTrialAccess("test-token", key, signal(), true),
    ).resolves.toEqual({ state: "pending" });
    const [url, request] = send.mock.calls[1];
    expect(url).toContain("/rest/v1/rpc/gather_trial_access");
    expect(request.headers.Authorization).toBe("Bearer test-token");
    expect(JSON.parse(request.body)).toEqual({ p_request_extension: true });
  });
  it("requires minimum age before sending a request", async () => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    const young = new Date();
    young.setUTCFullYear(young.getUTCFullYear() - 17);
    await expect(
      signUpPublic(
        "test@example.invalid",
        "test-password-123",
        young.toISOString().slice(0, 10),
        key,
        signal(),
      ),
    ).rejects.toMatchObject({ code: "signup_age" });
    expect(send).not.toHaveBeenCalled();
  });
  it("requests confirmation without adopting a signup session", async () => {
    const send = vi.fn().mockResolvedValue(
      new Response('{"id":"synthetic"}', {
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", send);
    await signUpPublic(
      "Test@Example.invalid",
      "test-password-123",
      "2000-01-01",
      key,
      signal(),
    );
    expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({
      email: "test@example.invalid",
      password: "test-password-123",
      data: { date_of_birth: "2000-01-01" },
    });
    expect(send.mock.calls[0][0]).toContain("/auth/v1/signup");
  });
  it("rejects an unconfirmed user even if a session is returned", async () => {
    const user = {
      id: "00000000-0000-0000-0000-000000000801",
      email: "test@example.invalid",
    };
    const send = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ user, access_token: "synthetic-token" }),
          { headers: { "Content-Type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", send);
    await expect(
      signInPublic(user.email, "synthetic-password", key, signal()),
    ).rejects.toMatchObject({ code: "pilot_signin_failed" });
  });
});
