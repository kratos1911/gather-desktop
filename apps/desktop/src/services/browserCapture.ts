import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { bookmarkAddress, type CapturedPage } from "./bookmarks";
import type { LibraryWorkspace } from "./libraryWorkspace";
import { MAX_TEXT_FILE_BYTES, readTextFile } from "./textFile";

type Capture = {
  request_id: string;
  title: string;
  content:
    | { kind: "link"; url: string }
    | { kind: "text"; url: string; text: string }
    | { kind: "image"; image_url: string };
};
type Delivery = { bridge_id: string; capture: Capture };
type Status =
  | "saved"
  | "busy"
  | "sign_in_required"
  | "invalid"
  | "image_unavailable"
  | "save_unconfirmed"
  | "not_saved";

function fileName(title: string, extension: string): string {
  const stem = title.replace(/[<>:"/\\|?*\p{Cc}]/gu, " ").trim();
  return `${Array.from(stem || "Browser capture")
    .slice(0, 180)
    .join("")}.${extension}`;
}

function failedSave(workspace: LibraryWorkspace): Status {
  const { pendingImport, error } = workspace.getSnapshot();
  if (
    pendingImport ||
    [
      "timeout",
      "network_unavailable",
      "cancelled",
      "service_unavailable",
    ].includes(error ?? "")
  )
    return "save_unconfirmed";
  if (error === "session_required" || error === "session_changed")
    return "sign_in_required";
  return "not_saved";
}

export async function saveBrowserCapture(
  workspace: LibraryWorkspace,
  capture: Capture,
  signal: AbortSignal,
  current: () => boolean,
  acknowledge: (status: Status) => Promise<void>,
): Promise<void> {
  if (!current()) return acknowledge("sign_in_required");
  const state = workspace.getSnapshot();
  if (state.busy || state.pendingImport || state.libraryStatus === "loading")
    return acknowledge("busy");

  const { content, request_id, title } = capture;
  if (content.kind === "link") {
    if (!state.bookmarksEnabled) return acknowledge("not_saved");
    let address;
    try {
      address = bookmarkAddress(content.url);
    } catch {
      return acknowledge("invalid");
    }
    const sourceId = await workspace.saveBookmark(
      request_id,
      title.trim() || address.hostname,
      address.href,
      "",
    );
    if (!current()) return acknowledge("save_unconfirmed");
    if (!sourceId) return acknowledge(failedSave(workspace));
    await acknowledge("saved");
    if (!current()) return;
    await workspace.loadSources();
    if (
      current() &&
      workspace.getSnapshot().bookmarkIndexingEnabled &&
      address.protocol === "https:" &&
      (await workspace.indexBookmark(sourceId, address.href)) &&
      current()
    ) {
      await workspace.loadSources();
    }
    return;
  }

  let file;
  if (content.kind === "text") {
    const bytes = new TextEncoder().encode(content.text);
    if (!content.text.trim() || bytes.byteLength > MAX_TEXT_FILE_BYTES)
      return acknowledge("invalid");
    file = {
      title: fileName(title, "txt"),
      media: "text/plain" as const,
      bytes,
    };
  } else {
    if (!state.imageEnabled) return acknowledge("image_unavailable");
    try {
      const image = await invoke<CapturedPage>("capture_browser_image", {
        address: content.image_url,
      });
      if (!current()) return acknowledge("sign_in_required");
      const bytes = Uint8Array.from(atob(image.content_base64), (byte) =>
        byte.charCodeAt(0),
      );
      const name = fileName(
        title,
        image.content_type === "image/png" ? "png" : "jpg",
      );
      file = await readTextFile(
        new File([bytes], name),
        signal,
        false,
        false,
        true,
      );
    } catch {
      return acknowledge("image_unavailable");
    }
  }
  if (!current()) return acknowledge("sign_in_required");
  if (workspace.getSnapshot().busy || workspace.getSnapshot().pendingImport)
    return acknowledge("busy");
  const previousReceipt = workspace.getSnapshot().imported;
  await workspace.importText(
    file.title,
    file.bytes,
    file.media,
    true,
    request_id,
  );
  if (!current()) return acknowledge("save_unconfirmed");
  const receipt = workspace.getSnapshot().imported;
  const saved = receipt !== null && receipt !== previousReceipt;
  await acknowledge(saved ? "saved" : failedSave(workspace));
  if (saved && current()) await workspace.loadSources();
}

export function connectBrowserCapture(
  workspace: LibraryWorkspace,
  sameSession: () => boolean,
): () => void {
  const controller = new AbortController();
  const bridgeId = crypto.randomUUID();
  let unlisten: (() => void) | undefined;
  const current = () =>
    !controller.signal.aborted &&
    sameSession() &&
    workspace.getSnapshot().signedIn;
  const stop = () =>
    invoke("stop_browser_capture", { bridgeId }).catch(() => {});
  void (async () => {
    unlisten = await listen<Delivery>(
      "gather-browser-capture",
      ({ payload }) => {
        if (!current() || payload.bridge_id !== bridgeId) return;
        const { capture } = payload;
        let answered = false;
        const acknowledge = async (status: Status) => {
          if (answered) return;
          answered = true;
          await invoke("finish_browser_capture", {
            bridgeId: payload.bridge_id,
            requestId: capture.request_id,
            status,
          }).catch(() => {});
        };
        void saveBrowserCapture(
          workspace,
          capture,
          controller.signal,
          current,
          acknowledge,
        ).catch(() => acknowledge(failedSave(workspace)));
      },
    );
    if (!current()) {
      unlisten();
      return;
    }
    await invoke("start_browser_capture", { bridgeId });
    if (!current()) await stop();
  })().catch(() => {});
  return () => {
    controller.abort();
    unlisten?.();
    void stop();
  };
}
