import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { TextFileImport } from "./TextFileImport";

afterEach(cleanup);
describe("private file selection", () => {
  it("uses one save action and preserves bytes without rendering a preview", async () => {
    const save = vi.fn().mockResolvedValue(true);
    const { container } = render(
      <TextFileImport disabled={false} onSave={save} />,
    );
    const body = "# File\r\n<script>untrusted</script>";
    fireEvent.change(screen.getByLabelText("Choose a TXT or Markdown file"), {
      target: { files: [new File([body], "note.md")] },
    });
    const button = await screen.findByRole("button", {
      name: "Save selected file",
    }) as HTMLButtonElement;
    expect(screen.queryByText(body)).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0].media).toBe("text/markdown");
    expect(new TextDecoder().decode(save.mock.calls[0][0].bytes)).toBe(body);
    await waitFor(() => expect(button.disabled).toBe(true));
  });
  it("disables save for an invalid replacement selection", async () => {
    const save = vi.fn();
    render(<TextFileImport disabled={false} onSave={save} />);
    const input = screen.getByLabelText("Choose a TXT or Markdown file");
    fireEvent.change(input, {
      target: { files: [new File(["First"], "first.txt")] },
    });
    await screen.findByRole("button", { name: "Save selected file" });
    fireEvent.change(input, {
      target: { files: [new File(["Second"], "second.md")] },
    });
    await screen.findByRole("button", { name: "Save selected file" });
    expect(screen.queryByText("First")).toBeNull();
    fireEvent.change(input, {
      target: { files: [new File(["\u0000"], "bad.txt")] },
    });
    await screen.findByRole("alert");
    expect(
      (screen.getByRole("button", { name: "Save selected file" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });
  it("discards a selection that finishes after unmount", async () => {
    const save = vi.fn();
    const view = render(<TextFileImport disabled={false} onSave={save} />);
    fireEvent.change(screen.getByLabelText("Choose a TXT or Markdown file"), {
      target: { files: [new File(["Delayed"], "delayed.txt")] },
    });
    view.unmount();
    await Promise.resolve();
    expect(save).not.toHaveBeenCalled();
  });
});
