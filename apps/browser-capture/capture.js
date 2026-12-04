const HOST = "dev.gather.browser_capture";
const actions = {
  "gather-link": { title: "Save page to Gather", contexts: ["page"] },
  "gather-text": { title: "Save selection to Gather", contexts: ["selection"] },
  "gather-image": { title: "Save image to Gather", contexts: ["image"] },
};
const feedback = {
  saved: ["✓", "Saved to Gather. Indexing may still be in progress."],
  busy: ["!", "Gather is busy. Try again when the current action finishes."],
  sign_in_required: ["!", "Open Gather for Windows and sign in, then try again."],
  invalid: ["!", "Choose a web page, a public HTTPS image, or up to 64 KiB of text."],
  image_unavailable: ["!", "Gather couldn’t fetch this image. Save a local PNG or JPEG and add it in Gather."],
  save_unconfirmed: ["!", "Save unconfirmed. Check your Gather library before trying again."],
  not_saved: ["!", "Gather couldn’t save this item. Check your library and storage limits."],
  unavailable: ["!", "Gather couldn’t connect. Check browser setup in the extension options."],
};

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const [id, action] of Object.entries(actions)) {
      chrome.contextMenus.create({
        id,
        ...action,
        documentUrlPatterns: ["https://*/*", "http://*/*"],
      });
    }
  });
});

const pendingTabs = new Set();

async function setStatus(tabId, badge, label) {
  try {
    await Promise.all([
      chrome.action.setBadgeText({ tabId, text: badge }),
      chrome.action.setBadgeBackgroundColor({ tabId, color: badge === "✓" ? "#2b654f" : "#64412e" }),
      chrome.action.setTitle({ tabId, title: label }),
    ]);
  } catch {
    // The tab may have closed while Gather was saving.
  }
}

function address(value, protocols) {
  if (typeof value !== "string" || value.length > 4096 || /[\s\\]/u.test(value)) return null;
  try {
    const url = new URL(value);
    return protocols.includes(url.protocol) && !url.username && !url.password && url.href.length <= 4096
      ? url.href : null;
  } catch {
    return null;
  }
}

function makeContent(kind, details, tab) {
  if (kind === "image") {
    const imageUrl = address(details.srcUrl, ["https:"]);
    return imageUrl ? { kind, image_url: imageUrl } : null;
  }
  const url = address(details.frameUrl ?? details.pageUrl ?? tab.url, ["https:", "http:"]);
  if (!url) return null;
  if (kind === "link") return { kind, url };
  const text = details.selectionText;
  return text?.trim() && text.length <= 65536 && new TextEncoder().encode(text).byteLength <= 65536
    ? { kind, url, text } : null;
}

async function capture(kind, details, tab) {
  const tabId = tab?.id;
  if (tabId === undefined || tab.incognito || pendingTabs.has(tabId)) return;
  pendingTabs.add(tabId);
  try {
    const { enabled } = await chrome.storage.local.get("enabled");
    if (!enabled) {
      await chrome.runtime.openOptionsPage();
      return;
    }
    const content = makeContent(kind, details, tab);
    if (!content) return await setStatus(tabId, ...feedback.invalid);
    const title = Array.from((tab.title ?? "").replace(/[\x00-\x1f\x7f-\x9f]/gu, " ").trim())
      .slice(0, 480).join("");
    await setStatus(tabId, "…", "Saving to Gather…");
    const reply = await chrome.runtime.sendNativeMessage(HOST, {
      request_id: crypto.randomUUID(),
      title,
      content,
    });
    await setStatus(tabId, ...(feedback[reply?.status] ?? feedback.unavailable));
  } catch (error) {
    // A host disconnect after dispatch can leave the save outcome unknown.
    const missingHost = /host not found|not registered|access.*forbidden/i.test(error?.message ?? "");
    await setStatus(tabId, ...feedback[missingHost ? "unavailable" : "save_unconfirmed"]);
  } finally {
    pendingTabs.delete(tabId);
  }
}

chrome.action.onClicked.addListener((tab) => capture("link", {}, tab));
chrome.contextMenus.onClicked.addListener((details, tab) => {
  const kind = { "gather-link": "link", "gather-text": "text", "gather-image": "image" }[details.menuItemId];
  if (kind) return capture(kind, details, tab);
});
