import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { check } from "@tauri-apps/plugin-updater";
import { publicTrial } from "../services/trialConfiguration";

export default function AppUpdate({ disabled, starting = false }: {
  disabled: boolean;
  starting?: boolean;
}) {
  const [available, setAvailable] = useState<string | null>(null);
  const [status, setStatus] = useState<
    "idle" | "downloading" | "installing" | "failed" | "paused"
  >("idle");
  const installing = useRef(false);
  const blocked = useRef(disabled);

  useLayoutEffect(() => {
    blocked.current = disabled;
  }, [disabled]);

  useEffect(() => {
    if (starting || !publicTrial || !isTauri()) return;
    let active = true;
    let checking = false;
    async function checkForUpdate() {
      if (checking || installing.current) return;
      checking = true;
      try {
        const update = await check({ timeout: 10000 });
        if (active && !installing.current)
          setAvailable(update?.version ?? null);
        await update?.close();
      } catch {
        // A transient connection failure can use the next scheduled check.
      } finally {
        checking = false;
      }
    }
    void checkForUpdate();
    const timer = window.setInterval(
      () => void checkForUpdate(),
      30 * 60 * 1000,
    );
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [starting]);

  async function install() {
    if (disabled || installing.current) return;
    installing.current = true;
    setStatus("downloading");
    let update;
    try {
      update = await check({ timeout: 10000 });
      if (!update) {
        setAvailable(null);
        setStatus("idle");
        return;
      }
      await update.download();
      if (blocked.current) {
        setStatus("paused");
        return;
      }
      setStatus("installing");
      await update.install();
    } catch {
      setStatus("failed");
    } finally {
      installing.current = false;
      await update?.close().catch(() => {});
    }
  }

  if (!available) return null;
  return (
    <div className="library-notice library-update">
      <span role="status">
        {status === "failed"
          ? "The update could not finish. Try again."
          : status === "installing"
            ? "Installing the Gather update. Gather will restart."
            : status === "downloading"
              ? "Downloading the Gather update…"
              : status === "paused"
                ? "Finish your current task, then update Gather."
                : `Update available · Gather ${available}`}
      </span>
      <button
        className="quiet-button"
        disabled={
          disabled || status === "downloading" || status === "installing"
        }
        onClick={() => void install()}
      >
        {status === "failed" ? "Retry update" : "Update now"}
      </button>
    </div>
  );
}
