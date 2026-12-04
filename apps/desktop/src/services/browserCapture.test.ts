import { invoke } from "@tauri-apps/api/core";
import { describe, expect, it, vi } from "vitest";
import { saveBrowserCapture } from "./browserCapture";
import { LibraryClient } from "./libraryClient";
import { LibraryWorkspace } from "./libraryWorkspace";
import image from "../test-fixtures/image-ocr/synthetic-note.png?inline";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const id = "00000000-0000-4000-8000-000000000001";
const url = "https://capture.example.invalid/note";
const accepted = {
  source_id: id,
  job_id: id,
  version_id: id,
  automatic_processing: true,
};
const reply = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

async function setup() {
  const send = vi.fn<typeof fetch>();
  const workspace = new LibraryWorkspace(
    new LibraryClient("https://library.example.invalid", { fetch: send }),
  );
  workspace.setSession("synthetic");
  send.mockImplementation(async (route) => {
    switch (new URL(String(route)).pathname) {
      case "/v1/list":
        return reply({
          items: [],
          next_cursor: null,
          bookmarks_enabled: true,
          bookmark_indexing_enabled: true,
          image_enabled: true,
        });
      case "/v1/bookmark":
        return reply({ source_id: id });
      case "/v1/bookmark-index":
      case "/v1/import":
        return reply(accepted, 202);
      default:
        throw new Error("Unexpected request");
    }
  });
  await workspace.loadSources();
  send.mockClear();
  return { workspace, send };
}

describe("browser capture", () => {
  it("acknowledges an accepted bookmark before starting its snapshot", async () => {
    const { workspace, send } = await setup();
    const page = {
      final_url: url,
      content_type: "text/plain",
      content_base64: btoa("Fixture page"),
    };
    vi.mocked(invoke).mockReset().mockResolvedValueOnce(page);
    const acknowledge = vi.fn(async () => {
      expect(send).toHaveBeenCalledTimes(1);
      expect(invoke).not.toHaveBeenCalled();
    });
    await saveBrowserCapture(
      workspace,
      {
        request_id: id,
        title: "Fixture",
        content: { kind: "link", url },
      },
      new AbortController().signal,
      () => true,
      acknowledge,
    );
    expect(acknowledge).toHaveBeenCalledExactlyOnceWith("saved");
    expect(
      send.mock.calls.map(([route]) => new URL(String(route)).pathname),
    ).toEqual(["/v1/bookmark", "/v1/list", "/v1/bookmark-index", "/v1/list"]);
  });

  it("imports selected text with the browser's request ID", async () => {
    const { workspace, send } = await setup();
    const acknowledge = vi.fn(async () => {});
    const text = "Saved only my selection.\nSecond line.";
    await saveBrowserCapture(
      workspace,
      {
        request_id: id,
        title: "Fixture / title",
        content: { kind: "text", url, text },
      },
      new AbortController().signal,
      () => true,
      acknowledge,
    );
    const payload = JSON.parse(String(send.mock.calls[0][1]?.body));
    expect(payload).toMatchObject({
      request_id: id,
      media: "text/plain",
      content_base64: btoa(text),
      confirm_cloud_storage: true,
    });
    expect(payload.title).toMatch(/\.txt$/);
    expect(payload.title).not.toContain("/");
    expect(acknowledge).toHaveBeenCalledExactlyOnceWith("saved");
  });

  it("checks image bytes and stops a download from following an account switch", async () => {
    const { workspace, send } = await setup();
    const acknowledge = vi.fn(async () => {});
    const capture = {
      request_id: id,
      title: "Fixture",
      content: { kind: "image" as const, image_url: url },
    };
    const page = {
      final_url: url,
      content_type: "image/png",
      content_base64: image.split(",")[1],
    };
    vi.mocked(invoke)
      .mockReset()
      .mockResolvedValueOnce({ ...page, content_base64: btoa("plain text") });
    await saveBrowserCapture(
      workspace,
      capture,
      new AbortController().signal,
      () => true,
      acknowledge,
    );
    expect(acknowledge).toHaveBeenLastCalledWith("image_unavailable");
    expect(send).not.toHaveBeenCalled();

    vi.mocked(invoke).mockImplementationOnce(async () => {
      workspace.setSession("other-account");
      return page;
    });
    await saveBrowserCapture(
      workspace,
      capture,
      new AbortController().signal,
      () => workspace.getSnapshot().libraryStatus === "ready",
      acknowledge,
    );
    expect(acknowledge).toHaveBeenLastCalledWith("sign_in_required");
    expect(send).not.toHaveBeenCalled();

    await workspace.loadSources();
    vi.mocked(invoke).mockResolvedValueOnce(page);
    await saveBrowserCapture(
      workspace,
      capture,
      new AbortController().signal,
      () => true,
      acknowledge,
    );
    expect(acknowledge).toHaveBeenLastCalledWith("saved");
    expect(JSON.parse(String(send.mock.calls[1][1]?.body))).toMatchObject({
      media: "image/png",
      request_id: id,
      content_base64: page.content_base64,
    });
  });
});
