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
let cached: { account: string; page: string } | null;
beforeEach(() => {
  stored = null;
  cached = null;
  vi.stubEnv("VITE_GATHER_PILOT_PUBLIC_KEY", "sb_publishable_test");
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Windows NT 10.0");
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "read_remembered_session") return stored;
    if (command === "library_cache") {
      const { account, expected, operation } = args as {
        account: string; expected: string; operation: { action: string; page: string };
      };
      if (expected !== stored) throw new Error("Stale session");
      if (operation.action === "read") return cached?.account === account ? cached.page : null;
      cached = operation.action === "write" ? { account, page: operation.page } : null;
      return null;
    }
    if (command !== "write_remembered_session") throw new Error(command);
    const { expected, token } = args as {
      expected: string | null;
      token: string | null;
    };
    if (expected !== null && stored !== expected) return false;
    if (!expected || !token) cached = null;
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
  expect(cached).toBeNull();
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

it("loads the first page during the trial check and reveals it only after approval", async () => {
  stored = "renewal-0";
  let allowTrial!: (response: Response) => void;
  const trial = new Promise<Response>((resolve) => { allowTrial = resolve; });
  const send = vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/auth/v1/token") return reply(session(1));
    if (url.pathname.endsWith("/gather_trial_access")) return trial;
    if (url.pathname === "/v1/list") return reply({ items: [], next_cursor: null });
    throw new Error(url.pathname);
  });
  vi.stubGlobal("fetch", send);
  render(<Library />);
  await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  expect(send.mock.calls.map(([input]) => new URL(String(input)).pathname).sort()).toEqual([
    "/auth/v1/token", "/rest/v1/rpc/gather_trial_access", "/v1/list",
  ]);
  expect(screen.queryByText("Your saved collection")).toBeNull();
  allowTrial(reply({ state: "pilot" }));
  await screen.findByText("Your saved collection");
  expect(send).toHaveBeenCalledTimes(3);
});

it.each([200, 403])("shows an authorized preview, then uses the current library response (%s)", async (status) => {
  stored = "renewal-0";
  const sourceId = "00000000-0000-0000-0000-000000000802";
  const revision = "a".repeat(64);
  cached = { account: user.id, page: JSON.stringify({ next_cursor: null,
    sync_keys: [{ source_id: sourceId, revision }], items: [{
    source_id: sourceId,
    title: "Cached illustration.png", kind: "file", created_at: "2026-12-17T00:00:00.000000Z",
    published_version_id: "00000000-0000-0000-0000-000000000803",
    photo: { thumbnail_base64: "/9j/AA==", labels: [], has_text: false }, tags: ["Cartoon"],
    processing_version_id: null, job_id: null, state: null, attempts: null, error_code: null,
  }] }) };
  let approve!: (response: Response) => void;
  let finishList!: (response: Response) => void;
  const trial = new Promise<Response>((resolve) => { approve = resolve; });
  const list = new Promise<Response>((resolve) => { finishList = resolve; });
  const send = vi.fn<typeof fetch>().mockImplementation(async (input, options) => {
    const route = new URL(String(input)).pathname;
    if (route === "/auth/v1/token") return reply(session(1));
    if (route.endsWith("/gather_trial_access")) return trial;
    if (route === "/v1/list") {
      expect(JSON.parse(String(options?.body)).known_items).toEqual({ [sourceId]: revision });
      return list;
    }
    throw new Error(route);
  });
  vi.stubGlobal("fetch", send);
  render(<Library />);
  await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  expect(screen.queryByRole("button", { name: "Preview Cached illustration.png" })).toBeNull();
  approve(reply({ state: "pilot" }));
  const preview = await screen.findByRole("button", { name: "Preview Cached illustration.png" });
  expect((preview as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("Saved preview")).toBeTruthy();
  const search = screen.getByLabelText("Search your library");
  fireEvent.change(search, { target: { value: "cartoon" } });
  expect(screen.getByRole("button", { name: "Preview Cached illustration.png" })).toBeTruthy();
  expect(send).toHaveBeenCalledTimes(3);
  finishList(status === 200
    ? reply({ items: [], sync_keys: [], next_cursor: null })
    : reply({ error: "trial_access_denied" }, 403));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Preview Cached illustration.png" })).toBeNull());
  await waitFor(() => expect(cached ? JSON.parse(cached.page).items : null).toEqual(status === 200 ? [] : null));
});

it("keeps the library hidden when restoration finds an expired trial", async () => {
  stored = "renewal-0";
  cached = { account: user.id, page: '{"items":[],"next_cursor":null}' };
  network("expired");
  render(<Library />);
  await screen.findByRole("heading", { name: "Your trial has ended" });
  expect(screen.queryByText("Your saved collection")).toBeNull();
  expect(screen.queryByLabelText("Search your library")).toBeNull();
  expect(stored).toBe("renewal-1");
  await waitFor(() => expect(cached).toBeNull());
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
