const setting = document.querySelector("#enabled");
const status = document.querySelector("#status");

async function loadSetting() {
  try {
    const { enabled } = await chrome.storage.local.get("enabled");
    setting.checked = enabled === true;
    setting.disabled = false;
  } catch {
    status.textContent = "Couldn’t load this setting. Reopen the extension options.";
  }
}

setting.addEventListener("change", async () => {
  const enabled = setting.checked;
  setting.disabled = true;
  try {
    await chrome.storage.local.set({ enabled });
    status.textContent = enabled ? "Browser capture enabled." : "Browser capture disabled.";
  } catch {
    setting.checked = !enabled;
    status.textContent = "Couldn’t update this setting. Try again.";
  } finally {
    setting.disabled = false;
  }
});

void loadSetting();
