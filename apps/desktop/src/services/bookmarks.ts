import { invoke, isTauri } from "@tauri-apps/api/core";

export type Bookmark = {
  url: string;
  notes: string;
  snapshot?: { final_url: string; captured_at: string };
  social?: { platform: "Instagram" | "YouTube"; caption: string; creator: string; tags: string[] };
  insights?: { summary: string; suggested_tags: string[] };
};

export function videoPlatform(value: string): "Instagram" | "YouTube" | null {
  const { hostname, pathname } = bookmarkAddress(value);
  if (["instagram.com", "www.instagram.com"].includes(hostname) && /^\/reels?\//.test(pathname))
    return "Instagram";
  if (hostname === "youtu.be" ||
      (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(hostname) &&
        (pathname === "/watch" || pathname.startsWith("/shorts/"))))
    return "YouTube";
  return null;
}

export type CapturedPage = {
  final_url: string;
  content_type: string;
  content_base64: string;
};

export function supportsBookmarkCapture(): boolean {
  return isTauri() && /Windows/i.test(navigator.userAgent);
}

export function captureBookmarkPage(address: string): Promise<CapturedPage> {
  return invoke("capture_bookmark_page", { address });
}

export function bookmarkAddress(value: string): URL {
  const address = new URL(value);
  if (
    value.length > 4096 ||
    /[\s\\]/.test(value) ||
    !["https:", "http:"].includes(address.protocol) ||
    address.username ||
    address.password ||
    (address.port && !["80", "443"].includes(address.port))
  ) {
    throw new TypeError("Invalid bookmark URL");
  }
  return address;
}

export async function openBookmark(value: string): Promise<void> {
  const address = bookmarkAddress(value).href;
  if (isTauri()) await invoke("open_saved_bookmark", { address });
  else window.open(address, "_blank", "noopener,noreferrer");
}

export function matchesBookmark(
  bookmark: Bookmark,
  title: string,
  phrase: string,
  indexedTerms: string[] = [],
): boolean {
  const words = `${title} ${bookmark.url} ${bookmark.notes}`.toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms = phrase.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return terms.length > 0 && terms.every((term) =>
    words.some((word) => word.startsWith(term)) ||
      indexedTerms.some((word) => word.startsWith(term)),
  );
}
