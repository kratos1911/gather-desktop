import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Library from "./Library";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
vi.mock("../services/trialConfiguration", async (original) => ({
  ...(await original<object>()),
  publicTrial: true,
}));
vi.mock("../services/pilotConfiguration", () => ({
  connectedPilot: true,
  libraryEndpoint: () => ({
    url: "https://library.example.test",
    allowLoopback: false,
  }),
}));

const email = "person@example.test";
const user = {
  id: "00000000-0000-0000-0000-000000000801",
  email,
  email_confirmed_at: "2026-10-01",
};
const session = (generation: number) => ({
  user,
  access_token: `access-${generation}`,
  refresh_token: `renewal-${generation}`,
  expires_in: 3600,
});
const reply = (value: object, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });

let stored: string | null;
beforeEach(() => {
  stored = null;
  vi.stubEnv("VITE_GATHER_PILOT_PUBLIC_KEY", "sb_publishable_test");
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Windows NT 10.0");
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "read_remembered_session") return stored;
    if (command !== "write_remembered_session") throw new Error(command);
    const { expected, token } = args as {
      expected: string | null;
      token: string | null;
    };
    if (expected !== null && stored !== expected) return false;
    stored = token;
    return true;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

function network(trial = "pilot") {
  let generation = 0;
  const send = vi
    .fn<typeof fetch>()
    .mockImplementation(async (input, options) => {
      const url = new URL(String(input));
      if (url.pathname === "/auth/v1/token")
        return reply(session(++generation));
      expect((options?.headers as Record<string, string>).Authorization).toBe(
        `Bearer access-${generation}`,
      );
      if (url.pathname === "/rest/v1/rpc/gather_trial_access")
        return reply({ state: trial });
      if (url.pathname === "/v1/list")
        return reply({ items: [], next_cursor: null });
      throw new Error(url.pathname);
    });
  vi.stubGlobal("fetch", send);
  return send;
}

it("restores and rotates a Windows sign-in after relaunch and forgets it on sign-out", async () => {
  const send = network();
  const first = render(<Library />);
  await screen.findByRole("button", { name: "Sign in" });
  const checkbox = screen.getByRole("checkbox", {
    name: /keep me signed in/i,
  }) as HTMLInputElement;
  expect(checkbox.checked).toBe(false);
  fireEvent.click(checkbox);
  fireEvent.change(screen.getByLabelText("Account"), {
    target: { value: email },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "test-password" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByText("Your saved collection");
  expect(stored).toBe("renewal-1");
  expect(invoke).toHaveBeenCalledWith("write_remembered_session", {
    token: "renewal-1",
    expected: null,
  });
  first.unmount();

  const second = render(<Library />);
  await screen.findByText("Your saved collection");
  expect(stored).toBe("renewal-2");
  expect(
    send.mock.calls.filter(([input]) =>
      String(input).includes("grant_type=password"),
    ),
  ).toHaveLength(1);
  const rotation = send.mock.calls.find(([input]) =>
    String(input).includes("grant_type=refresh_token"),
  );
  expect(JSON.parse(rotation?.[1]?.body as string)).toEqual({
    refresh_token: "renewal-1",
  });

  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3_600_000);
  fireEvent.click(
    await screen.findByRole("button", { name: "Refresh library" }),
  );
  await waitFor(() =>
    expect(send.mock.calls.slice(-1)[0]?.[1]?.headers).toMatchObject({
      Authorization: "Bearer access-3",
    }),
  );
  expect(stored).toBe("renewal-3");
  clock.mockRestore();

  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  fireEvent.click(screen.getByRole("button", { name: "Connection & account" }));
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(stored).toBeNull());
  await screen.findByRole("button", { name: "Sign in" });
  second.unmount();
  render(<Library />);
  await screen.findByRole("button", { name: "Sign in" });
  expect(
    send.mock.calls.filter(([input]) =>
      String(input).includes("grant_type=refresh_token"),
    ),
  ).toHaveLength(2);
});

it("rechecks trial access at restoration before showing the library", async () => {
  stored = "renewal-0";
  const send = network("expired");
  render(<Library />);
  await screen.findByRole("heading", { name: "Your trial has ended" });
  expect(
    send.mock.calls.some(([input]) => String(input).endsWith("/v1/list")),
  ).toBe(false);
  expect(stored).toBe("renewal-1");
});

it("preserves the renewal token through an outage and drops a rejected token", async () => {
  stored = "renewal-0";
  const send = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError("Offline"))
    .mockResolvedValueOnce(reply({ code: 400, error_code: "refresh_token_not_found" }, 400));
  vi.stubGlobal("fetch", send);
  render(<Library />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Try saved sign-in again" }),
  );
  expect(stored).toBe("renewal-0");
  await screen.findByText("Your saved sign-in expired. Sign in again.");
  expect(stored).toBeNull();
});
