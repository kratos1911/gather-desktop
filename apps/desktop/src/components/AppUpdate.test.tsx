import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { check } from "@tauri-apps/plugin-updater";
import AppUpdate from "./AppUpdate";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
vi.mock("../services/trialConfiguration", () => ({ publicTrial: true }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("offers the newer version and installs only after the user clicks", async () => {
  const install = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn().mockResolvedValue(undefined);
  const update = {
    version: "0.1.2",
    download: vi.fn().mockResolvedValue(undefined),
    install,
    close,
  };
  vi.mocked(check).mockResolvedValue(
    update as unknown as NonNullable<Awaited<ReturnType<typeof check>>>,
  );
  const { rerender } = render(<AppUpdate disabled />);
  await screen.findByText("Update available · Gather 0.1.2");
  const button = screen.getByRole("button", {
    name: "Update now",
  }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(install).not.toHaveBeenCalled();
  rerender(<AppUpdate disabled={false} />);
  fireEvent.click(button);
  await waitFor(() => expect(install).toHaveBeenCalledTimes(1));
  expect(check).toHaveBeenCalledTimes(2);
});

it("allows a failed install to be retried using a fresh release check", async () => {
  const update = {
    version: "0.1.2",
    close: vi.fn().mockResolvedValue(undefined),
    download: vi.fn().mockResolvedValue(undefined),
    install: vi
      .fn()
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce(undefined),
  };
  vi.mocked(check).mockResolvedValue(
    update as unknown as NonNullable<Awaited<ReturnType<typeof check>>>,
  );
  render(<AppUpdate disabled={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "Update now" }));
  fireEvent.click(await screen.findByRole("button", { name: "Retry update" }));
  await waitFor(() => expect(update.install).toHaveBeenCalledTimes(2));
  expect(check).toHaveBeenCalledTimes(3);
});
