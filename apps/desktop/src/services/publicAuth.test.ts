// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { signInPublic, signUpPublic } from "./publicAuth";
const key = "sb_publishable_synthetic";
const signal = () => new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());
describe("public confirmation flow", () => {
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
