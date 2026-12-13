import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import App from "../App";
import Library from "./Library";
import { signInPilot } from "../services/pilotAuth";
import { openSavedOriginal } from "../services/openSavedOriginal";
vi.mock("../services/openSavedOriginal", () => ({
  openSavedOriginal: vi.fn(),
}));
vi.mock("../services/pilotAuth", async (original) => ({
  ...(await original<object>()),
  signInPilot: vi.fn(),
}));
vi.mock("../services/pilotConfiguration", () => ({
  pilotAvailable: true,
  connectedPilot: true,
  libraryEndpoint: () => ({
    url: "https://library.example.test",
    allowLoopback: false,
  }),
}));
const ID = "00000000-0000-0000-0000-000000000001";
const OTHER = "00000000-0000-0000-0000-000000000002";
const body =
  "# Notes\nThe Orchard team keeps backups for fourteen days.\n<b>Plain text</b>";
const source = {
  source_id: ID,
  title: "notes.md",
  kind: "file",
  created_at: "2026-10-31T01:00:00.000001Z",
  published_version_id: ID,
  processing_version_id: ID,
  job_id: ID,
  state: "ready",
  attempts: 1,
  error_code: null,
};
const reply = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const page = (items: unknown[] = [source]) =>
  reply({ items, next_cursor: null, cleanup_source_ids: [] });
const results = () =>
  reply({
    version: "source-neighbors-v1",
    windows: [
      {
        source_id: ID,
        version_id: ID,
        source_sha256: "0".repeat(64),
        title: source.title,
        text: body,
        start: 0,
        end: Array.from(body).length,
        offset_unit: "unicode_code_point",
        passage_ids: ["p1"],
        seed_rank: 1,
        similarity: 0.9,
      },
    ],
    utf8_bytes: new TextEncoder().encode(body).length,
    omitted_sources: [],
  });
const opened = () =>
  reply([
    {
      ...source,
      version_id: ID,
      source_sha256: "0".repeat(64),
      body,
      model_id: "model",
      model_revision: "revision",
      dimensions: 2,
      passages: [{ id: "p1", start: 0, end: Array.from(body).length }],
    },
  ]);
beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value() {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value() {
      this.open = false;
    },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
function setup(send: ReturnType<typeof vi.fn<typeof fetch>>) {
  vi.stubEnv("VITE_GATHER_PILOT_PUBLIC_KEY", "sb_publishable_test");
  vi.mocked(signInPilot).mockResolvedValue("test-session");
  vi.stubGlobal("fetch", send);
}
async function login() {
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "synthetic" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByRole("list", { name: "Saved files" });
  await waitFor(() =>
    expect(
      (
        screen.getByRole("button", {
          name: "Refresh library",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
}

describe("unified authenticated library (synthetic HTTP fixtures)", () => {
  it("finds an item by its summary or newly saved note without sending a search request", async () => {
    const summary = "The lunar observatory schedules calibration during spring.";
    const note = "Passport renewal\nCabinet folder";
    const send = vi.fn<typeof fetch>().mockImplementation(async (input, options) => {
      switch (new URL(String(input)).pathname) {
        case "/v1/list":
          return reply({ items: [{ ...source, notes: "", summary: { text: summary, origin: "document" } }],
            next_cursor: null, item_annotations_enabled: true });
        case "/v1/item-notes":
          expect(JSON.parse(options?.body as string)).toEqual({
            source_id: ID, notes: note, expected: "",
          });
          return reply({ notes: note, saved: true });
        default:
          throw new Error("Unnecessary hosted search");
      }
    });
    setup(send);
    render(<Library />);
    await login();
    expect(screen.queryByText(summary)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Preview notes.md" }));
    const details = within(screen.getByRole("dialog", { name: "notes.md" }));
    expect(details.getByRole("heading", { name: "Summary" })).toBeTruthy();
    expect(details.getByText(summary)).toBeTruthy();
    fireEvent.change(details.getByLabelText("Notes"), { target: { value: note } });
    fireEvent.click(details.getByRole("button", { name: "Save note" }));
    await details.findByText("Note saved");
    fireEvent.click(details.getByRole("button", { name: "Close notes.md" }));
    const search = screen.getByLabelText("Search your library");
    for (const value of ["lunar cal", "passp renew"]) {
      fireEvent.change(search, { target: { value } });
      expect(within(screen.getByRole("list", { name: "Matching items" }))
        .getByRole("button", { name: "Preview notes.md" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Search saved files" }));
      expect(within(screen.getByRole("list", { name: "Search results" }))
        .getByRole("button", { name: "Preview notes.md" })).toBeTruthy();
    }
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("shows a reel caption and creator, then saves a custom tag beside its hashtags", async () => {
    const send = vi.fn<typeof fetch>().mockImplementation(async (input, options) => {
      const route = new URL(String(input)).pathname;
      if (route === "/v1/list") return reply({
        items: [{
          ...source, kind: "bookmark", title: "Audio edit", tags: [],
          bookmark: { url: "https://www.instagram.com/reel/Fixture/", notes: "",
            social: { platform: "Instagram", caption: "Keep the bass balanced.",
              creator: "Audio Studio", tags: ["#SoundDesign"] } },
        }], next_cursor: null, bookmarks_enabled: true, source_tags_enabled: true,
      });
      if (route === "/v1/tag") {
        const change = JSON.parse(options?.body as string);
        expect(change).toMatchObject({ source_id: ID, label: "Editing ideas" });
        return reply({ tags: change.add ? ["Editing ideas"] : [] });
      }
      throw new Error("Unexpected network request");
    });
    setup(send);
    render(<Library />);
    await login();
    fireEvent.click(screen.getByRole("button", { name: "Preview Audio edit" }));
    const detail = within(screen.getByRole("dialog", { name: "Audio edit" }));
    expect(detail.getByText("Audio Studio")).toBeTruthy();
    expect(detail.getByText("Keep the bass balanced.")).toBeTruthy();
    expect(detail.getByText("#SoundDesign")).toBeTruthy();
    fireEvent.change(detail.getByLabelText("Add a tag"), { target: { value: "Editing ideas" } });
    fireEvent.click(detail.getByRole("button", { name: "Add" }));
    const remove = await detail.findByRole("button", { name: "Remove tag Editing ideas" });
    fireEvent.click(remove);
    await waitFor(() => expect(detail.queryByRole("button", { name: "Remove tag Editing ideas" })).toBeNull());
    expect(detail.getByText("#SoundDesign")).toBeTruthy();
  });

  it("uses indexed webpage terms for local suggestions from a saved snapshot", async () => {
    const send = vi.fn<typeof fetch>().mockImplementation(async () => reply({
      items: [{
        ...source, title: "Page link", kind: "bookmark",
        bookmark: {
          url: "https://example.org/public", notes: "Check this later", terms: ["orchid"],
          snapshot: { final_url: "https://example.org/public", captured_at: source.created_at },
        },
      }], next_cursor: null, bookmarks_enabled: true, bookmark_indexing_enabled: true,
    }));
    setup(send);
    render(<Library />);
    await login();
    fireEvent.change(screen.getByLabelText("Search your library"), {
      target: { value: "orch" },
    });
    expect(within(screen.getByRole("list", { name: "Matching items" }))
      .getByRole("button", { name: "Preview Page link" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Preview Page link" }));
    expect(screen.getByText(/Page snapshot saved/)).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("shows a short public caption and reads the saved snapshot only on request", async () => {
    const caption = "Mix the bass before moving on to the rest of the track. ".repeat(8) +
      "This last detail belongs only in the saved snapshot.";
    const snapshot = caption + "\nAudio Studio\n#SoundDesign";
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(reply({
      items: [{
        ...source, kind: "bookmark", title: "Audio edit",
        bookmark: {
          url: "https://www.instagram.com/reel/Fixture/", notes: "",
          snapshot: { final_url: "https://www.instagram.com/reel/Fixture/", captured_at: source.created_at },
          social: { platform: "Instagram", caption, creator: "Audio Studio", tags: ["#SoundDesign"] },
        },
      }], next_cursor: null, bookmarks_enabled: true,
    })).mockResolvedValueOnce(reply([{
      ...source, title: "Audio edit", version_id: ID, source_sha256: "0".repeat(64),
      body: snapshot, model_id: "test-model", model_revision: "fixture", dimensions: 512,
      passages: [{ id: "p1", start: 0, end: snapshot.length }],
    }]));
    setup(send);
    render(<Library />);
    await login();
    const gallery = within(screen.getByRole("list", { name: "Saved files" }));
    expect(gallery.queryByText(/^Mix the bass/)).toBeNull();
    expect(gallery.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(gallery.getByRole("button", { name: "Preview Audio edit" }));
    const detail = within(screen.getByRole("dialog", { name: "Audio edit" }));
    expect(detail.queryByText(/This last detail/)).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.click(detail.getByRole("button", { name: "Read snapshot" }));
    expect((await screen.findByLabelText("Saved document text")).textContent).toBe(snapshot);
    expect(JSON.parse(send.mock.calls[1][1]?.body as string)).toEqual({
      source_id: ID, version_id: ID,
    });
  });

  it("shows a version-bound link summary and reuses owned tag labels", async () => {
    let tags: string[] = [];
    const summary = "Orchids grow best with indirect light.";
    const send = vi.fn<typeof fetch>().mockImplementation(async (input, options) => {
      const route = new URL(String(input)).pathname;
      if (route === "/v1/list") return reply({
        items: [{
          ...source, title: "Orchid care", kind: "bookmark", tags,
          bookmark: {
            url: "https://example.org/orchids", notes: "",
            snapshot: { final_url: "https://example.org/orchids", captured_at: source.created_at },
            insights: { summary, suggested_tags: ["orchids", "lighting"] },
          },
        }, {
          ...source, source_id: OTHER, published_version_id: OTHER,
          processing_version_id: OTHER, job_id: OTHER, tags: ["Plant Care", "Orchids"],
        }],
        next_cursor: null, bookmarks_enabled: true, source_tags_enabled: true,
      });
      if (route === "/v1/tag") {
        const change = JSON.parse(options?.body as string);
        expect(change).toMatchObject({ source_id: ID, add: true });
        tags = [...tags, change.label];
        return reply({ tags });
      }
      throw new Error("Unexpected network request");
    });
    setup(send);
    render(<Library />);
    await login();
    fireEvent.click(screen.getByRole("button", { name: "Preview Orchid care" }));
    const detail = within(screen.getByRole("dialog", { name: "Orchid care" }));
    expect(detail.getByRole("heading", { name: "Summary of saved page" })).toBeTruthy();
    expect(detail.getByText(summary)).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.click(detail.getByRole("button", { name: "Add suggested tag orchids" }));
    await detail.findByRole("button", { name: "Remove tag Orchids" });
    const input = detail.getByLabelText("Add a tag");
    fireEvent.change(input, { target: { value: "pla" } });
    expect((input as HTMLInputElement).list?.options[0]?.value).toBe("Plant Care");
    fireEvent.change(input, { target: { value: "plant care" } });
    fireEvent.click(detail.getByRole("button", { name: "Add" }));
    await detail.findByRole("button", { name: "Remove tag Plant Care" });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("saves, finds, opens and deletes a link without a model request", async () => {
    const url = "https://example.org/guide?chapter=2";
    const link = {
      ...source,
      title: "Project guide",
      kind: "bookmark",
      published_version_id: null,
      processing_version_id: null,
      job_id: null,
      state: null,
      attempts: null,
      bookmark: { url, notes: "Orchard retention policy" },
    };
    let saved = false;
    const send = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      switch (new URL(String(input)).pathname) {
        case "/v1/list":
          return reply({ items: saved ? [link] : [], next_cursor: null,
            cleanup_source_ids: [], bookmarks_enabled: true });
        case "/v1/bookmark":
          saved = true;
          return reply({ source_id: ID });
        case "/v1/delete":
          saved = false;
          return reply(true);
        case "/v1/cleanup":
          return reply(true);
        default:
          throw new Error("Unexpected network request");
      }
    });
    setup(send);
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    try {
      render(<Library />);
      await login();
      fireEvent.click(screen.getByRole("button", { name: "Save link" }));
      const dialog = within(screen.getByRole("dialog", { name: "Save a link" }));
      fireEvent.change(dialog.getByLabelText("Web address"), { target: { value: url } });
      fireEvent.change(dialog.getByLabelText("Title (optional)"), { target: { value: link.title } });
      fireEvent.change(dialog.getByLabelText("Notes (optional)"), { target: { value: link.bookmark.notes } });
      fireEvent.click(dialog.getByRole("button", { name: "Save link" }));
      await screen.findByRole("button", { name: `Preview ${link.title}` });
      const submission = send.mock.calls.find(([input]) => String(input).endsWith("/v1/bookmark"));
      expect(JSON.parse(submission?.[1]?.body as string)).toEqual({
        request_id: expect.any(String), title: link.title, url, notes: link.bookmark.notes,
      });
      fireEvent.click(screen.getByRole("button", { name: "Links" }));
      fireEvent.change(screen.getByLabelText("Search your library"), { target: { value: "orch reten" } });
      const matches = within(screen.getByRole("list", { name: "Matching items" }));
      expect(matches.getByRole("button", { name: `Preview ${link.title}` })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Search saved files" }));
      const tile = matches.getByRole("button", { name: `Preview ${link.title}` });
      expect(matches.getAllByRole("button")).toHaveLength(1);
      fireEvent.click(tile);
      const details = within(screen.getByRole("dialog", { name: link.title }));
      fireEvent.click(details.getByRole("button", { name: "Open link" }));
      expect(open).toHaveBeenCalledWith(url, "_blank", "noopener,noreferrer");
      fireEvent.click(details.getByRole("button", { name: "Delete Project guide" }));
      fireEvent.click(screen.getByRole("button", { name: "Delete link permanently" }));
      await waitFor(() => expect(screen.queryByRole("button", { name: `Preview ${link.title}` })).toBeNull());
      expect(send.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
        "/v1/list", "/v1/bookmark", "/v1/list", "/v1/delete", "/v1/cleanup",
      ]);
    } finally {
      open.mockRestore();
    }
  });

  it("finds indexed PDF, Word, TXT and Markdown entries as you type", async () => {
    const files = [
      ["Bill.pdf", "electricity"],
      ["Agreement.docx", "contract"],
      ["Notes.txt", "maintenance"],
      ["Runbook.md", "deployment"],
    ];
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(
      page(
        files.map(([title, term], i) => {
          const id = `00000000-0000-0000-0000-00000000010${i}`;
          return {
            ...source,
            title,
            source_id: id,
            published_version_id: id,
            processing_version_id: id,
            job_id: id,
            preview: "Cover page",
            document_terms: [term],
          };
        }),
      ),
    );
    setup(send);
    render(<Library />);
    await login();
    const query = screen.getByLabelText("Search your library");
    for (const [title, term] of files) {
      fireEvent.change(query, { target: { value: term.slice(0, 4) } });
      const matches = screen.getByRole("list", {
        name: "Matching items",
      });
      expect(
        within(matches).getByRole("button", { name: `Preview ${title}` }),
      ).toBeTruthy();
      expect(within(matches).getAllByRole("button")).toHaveLength(1);
    }
    fireEvent.change(query, { target: { value: "missing term" } });
    expect(within(screen.getByRole("list", { name: "Matching items" }))
      .queryByRole("listitem")).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("shows owned thumbnails as you type and clears them on sign-out", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(
      page([
        {
          ...source,
          title: "IMG_0421.jpg",
          photo: {
            labels: ["red car"],
            thumbnail_base64: "/9j/AA==",
            has_text: false,
          },
        },
      ]),
    );
    setup(send);
    render(<Library />);
    await login();
    const card = within(screen.getByRole("list", { name: "Saved files" }))
      .getByRole("button", { name: "Preview IMG_0421.jpg" });
    const thumbnail = card.querySelector("img");
    expect(thumbnail?.getAttribute("src")).toBe("data:image/jpeg;base64,/9j/AA==");
    expect(thumbnail?.getAttribute("loading")).toBe("lazy");
    fireEvent.change(screen.getByLabelText("Search your library"), {
      target: { value: "red c" },
    });
    const matches = screen.getByRole("list", { name: "Matching items" });
    expect(
      within(matches).getByRole("button", { name: "Preview IMG_0421.jpg" }),
    ).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("Search your library"), {
      target: { value: "blue" },
    });
    expect(within(screen.getByRole("list", { name: "Matching items" }))
      .queryByRole("listitem")).toBeNull();
    fireEvent.change(screen.getByLabelText("Search your library"), {
      target: { value: "red c" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Connection & account" }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Sign out",
      }),
    );
    expect(
      screen.queryByRole("list", { name: "Matching items" }),
    ).toBeNull();
  });
  it("shows a tagged photo from the first letter, alongside other unique matches", async () => {
    const photo = {
      ...source,
      title: "Portrait.jpg",
      tags: ["Glasses"],
      notes: "Reading glasses",
      photo: { labels: ["person"], description: "A person wearing glasses.",
        thumbnail_base64: "/9j/AA==", has_text: false },
    };
    const document = {
      ...source, title: "Optics.pdf", source_id: OTHER, published_version_id: OTHER,
      processing_version_id: OTHER, job_id: OTHER, document_terms: ["glasses"],
    };
    const linkId = "00000000-0000-0000-0000-000000000003";
    const link = {
      ...source, source_id: linkId, title: "Gather home", kind: "bookmark",
      published_version_id: null, processing_version_id: null, job_id: null,
      state: null, attempts: null, bookmark: { url: "https://example.org/", notes: "" },
    };
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(reply({
      items: [photo, document, link], next_cursor: null, item_annotations_enabled: true,
      bookmarks_enabled: true,
    }));
    setup(send);
    render(<Library />);
    await login();
    const input = screen.getByLabelText("Search your library");
    fireEvent.change(input, { target: { value: "g" } });
    expect(screen.getAllByRole("button", { name: "Preview Portrait.jpg" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Preview Gather home" })).toBeTruthy();
    fireEvent.change(input, { target: { value: "gla" } });
    expect(screen.getAllByRole("button", { name: "Preview Portrait.jpg" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Preview Optics.pdf" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Preview Gather home" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Saved files" })).toBeNull();
    fireEvent.change(input, { target: { value: "glasses" } });
    expect(screen.getAllByRole("button", { name: "Preview Portrait.jpg" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Preview Optics.pdf" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Back to everything" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Search saved files" }));
    expect(within(screen.getByRole("list", { name: "Search results" }))
      .getAllByRole("listitem")).toHaveLength(2);
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { value: "" } });
    expect(within(screen.getByRole("list", { name: "Saved files" }))
      .getAllByRole("listitem")).toHaveLength(3);
  });

  it("looks up indexed keyword matches after typing without an explicit search or model call", async () => {
    const indexed = { ...(await results().json()), version: "search-previews-v1" };
    const local = { ...source, source_id: OTHER, title: "Weekly archive.pdf",
      job_id: OTHER, published_version_id: OTHER, processing_version_id: OTHER };
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(reply({ items: [source, local], next_cursor: null,
        keyword_search_enabled: true, search_previews_enabled: true }))
      .mockResolvedValueOnce(reply(indexed));
    setup(send);
    render(<Library />);
    await login();
    const input = screen.getByLabelText("Search your library");
    fireEvent.change(input, { target: { value: "weekly archive" } });
    expect(within(screen.getByRole("list", { name: "Matching items" }))
      .getByRole("button", { name: "Preview Weekly archive.pdf" })).toBeTruthy();
    const grid = await screen.findByRole("list", { name: "Search results" });
    expect(within(grid).getByRole("button", { name: "Preview notes.md" })).toBeTruthy();
    expect(within(grid).getByRole("button", { name: "Preview Weekly archive.pdf" })).toBeTruthy();
    expect(send.mock.calls.map(([url]) => new URL(String(url)).pathname))
      .toEqual(["/v1/list", "/v1/search-keywords"]);
    fireEvent.change(input, { target: { value: "" } });
    expect(screen.getByRole("list", { name: "Saved files" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Search results" })).toBeNull();
  });

  it("restores the gallery immediately when a pending search is cleared and ignores its late reply", async () => {
    const indexed = { ...(await results().json()), version: "search-previews-v1" };
    let resolve!: (response: Response) => void;
    const pending = new Promise<Response>((done) => { resolve = done; });
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(reply({ items: [source], next_cursor: null,
        keyword_search_enabled: true, search_previews_enabled: true }))
      .mockImplementationOnce(() => pending);
    setup(send);
    render(<Library />);
    await login();
    const input = screen.getByLabelText("Search your library") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "weekly archive" } });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(input.disabled).toBe(false);
    fireEvent.change(input, { target: { value: "" } });
    expect(screen.getByRole("list", { name: "Saved files" })).toBeTruthy();
    expect(send.mock.calls[1][1]?.signal?.aborted).toBe(true);
    resolve(reply(indexed));
    await waitFor(() => expect(
      (screen.getByRole("button", { name: "Refresh library" }) as HTMLButtonElement).disabled,
    ).toBe(false));
    expect(screen.queryByRole("list", { name: "Search results" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("finds an indexed pair by its natural phrase without calling the text model", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(page([
      { ...source, title: "pair.jpg", photo: {
        labels: ["two people"], thumbnail_base64: "/9j/AA==", has_text: false,
      } },
      { ...source, title: "solo.jpg", source_id: OTHER, job_id: OTHER,
        processing_version_id: OTHER, published_version_id: OTHER, photo: {
          labels: ["person"], thumbnail_base64: "/9j/AA==", has_text: false,
        } },
    ]));
    setup(send);
    render(<Library />);
    await login();
    fireEvent.change(screen.getByLabelText("Search your library"), { target: { value: "2 men" } });
    const matches = within(screen.getByRole("list", { name: "Matching items" }));
    expect(matches.getByRole("button", { name: "Preview pair.jpg" })).toBeTruthy();
    expect(matches.queryByRole("button", { name: "Preview solo.jpg" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Search saved files" }));
    expect(screen.queryByText("Nothing found this time.")).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it.each([ID, OTHER])("keeps search photo previews scoped to version %s", async (hitVersion) => {
    const caption = "Two people sitting in a room.";
    const send = vi.fn<typeof fetch>().mockImplementation(async (input, options) => {
      const route = new URL(String(input)).pathname;
      if (route === "/v1/list") return reply({
        items: [{ ...source, title: "pair.jpg", photo: {
          labels: [], thumbnail_base64: "/9j/AA==", has_text: false, description: caption,
        } }],
        next_cursor: null, photo_search_enabled: true, photo_descriptions_enabled: true,
        search_previews_enabled: true, original_open_enabled: true,
      });
      if (route === "/v1/search-previews") {
        expect(JSON.parse(options?.body as string).photo_descriptions).toBe(true);
        return reply({ version: "search-previews-v1", windows: [{
          source_id: ID, version_id: hitVersion, source_sha256: "0".repeat(64), title: "pair.jpg",
          text: caption, start: 0, end: caption.length, offset_unit: "unicode_code_point",
          passage_ids: ["photo-description"], seed_rank: 1, similarity: 0.7, photo_description: true,
        }], utf8_bytes: caption.length, omitted_sources: [] });
      }
      throw new Error("Unexpected request");
    });
    setup(send);
    render(<Library />);
    await login();
    fireEvent.change(screen.getByLabelText("Search your library"), { target: { value: "friends indoors" } });
    fireEvent.click(screen.getByRole("button", { name: "Search saved files" }));
    const resultsList = await screen.findByRole("list", { name: "Search results" });
    const result = within(resultsList).getByRole("button", { name: "Preview pair.jpg" });
    expect(Boolean(result.querySelector("img"))).toBe(hitVersion === ID);
    fireEvent.click(result);
    const dialog = screen.getByRole("dialog", { name: "pair.jpg" });
    const detail = within(dialog);
    expect(Boolean(dialog.querySelector("img"))).toBe(hitVersion === ID);
    expect(detail.getByText(caption)).toBeTruthy();
    expect(detail.getByText("Generated photo description")).toBeTruthy();
    expect(detail.getByRole("button", { name: "Open original" })).toBeTruthy();
    expect(detail.queryByRole("button", { name: "Read saved text" })).toBeNull();
    expect(send).toHaveBeenCalledTimes(2);
  });
  it.each([false, true])(
    "renders the same Orchard hit with keyword support %s",
    async (keywords) => {
      const send = vi.fn<typeof fetch>();
      let releaseModel!: (response: Response) => void;
      const model = new Promise<Response>((resolve) => {
        releaseModel = resolve;
      });
      const result = {
        ...(await results().json()),
        version: "search-previews-v1",
      };
      send.mockImplementation(async (url) => {
        const route = new URL(String(url)).pathname;
        if (route === "/v1/list")
          return reply({
            items: [source],
            next_cursor: null,
            search_previews_enabled: true,
            keyword_search_enabled: keywords,
          });
        if (route === "/v1/search-keywords") return reply(result);
        if (route === "/v1/search-previews") return model;
        throw new Error("Unexpected fixture request");
      });
      setup(send);
      render(<Library />);
      await login();
      fireEvent.change(screen.getByLabelText("Search your library"), {
        target: { value: "Orchard" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Search saved files" }),
      );
      if (keywords) {
        await screen.findByRole("list", { name: "Search results" });
        expect(
          send.mock.calls.some(([url]) =>
            String(url).endsWith("/search-previews"),
          ),
        ).toBe(false);
      } else {
        expect(
          screen.queryByRole("list", { name: "Search results" }),
        ).toBeNull();
        releaseModel(reply(result));
        await screen.findByRole("list", { name: "Search results" });
      }
      expect(
        within(screen.getByRole("list", { name: "Search results" })).getByText(
          "notes.md",
        ),
      ).toBeTruthy();
    },
  );
  it("shows only sign-in and branding before authentication without library requests", () => {
    const send = vi.fn<typeof fetch>();
    setup(send);
    render(<Library />);
    expect(
      screen.getByRole("heading", { name: "Sign in to Gather" }),
    ).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(screen.queryByLabelText("Search your library")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Search saved files" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Add file" })).toBeNull();
    expect(screen.queryByRole("group", { name: "File types" })).toBeNull();
    expect(
      screen.queryByRole("navigation", { name: "Library navigation" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Connection & account" }),
    ).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
  it("routes the app to one real library and one explicit semantic search, with exact text and confirmed deletion", async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page())
      .mockResolvedValueOnce(results())
      .mockResolvedValueOnce(opened())
      .mockResolvedValueOnce(reply(true))
      .mockResolvedValueOnce(reply(true));
    setup(send);
    const measure = vi.fn();
    vi.stubGlobal("performance", {
      now: performance.now.bind(performance),
      clearMeasures: vi.fn(),
      measure,
    });
    render(<App />);
    await screen.findByLabelText("Password");
    await login();
    expect(screen.getByRole("button", { name: "Add file" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "File types" })).toBeTruthy();
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.queryByText("Operator pilot")).toBeNull();
    expect(screen.queryByText("The art of remembering")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Preview notes.md" }),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search your library"), {
      target: { value: "How long are backups kept?" },
    });
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Search saved files" }));
    await screen.findByRole("list", { name: "Search results" });
    expect(measure).toHaveBeenCalledWith("gather-search-render", {
      start: expect.any(Number),
      end: expect.any(Number),
    });
    expect(JSON.parse(send.mock.calls[1][1]?.body as string).query).toBe(
      "How long are backups kept?",
    );
    expect(screen.queryByText(/Characters 0–/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Preview notes.md" }));
    expect(within(screen.getByRole("dialog", { name: "notes.md" })).getByText(/Characters 0–/)).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Read saved text" }));
    const reader = await screen.findByRole("dialog", { name: "notes.md" });
    expect(
      within(reader).getByLabelText("Saved document text").textContent,
    ).toBe(body);
    expect(reader.querySelector("b")).toBeNull();
    expect(JSON.parse(send.mock.calls[2][1]?.body as string)).toEqual({
      source_id: ID,
      version_id: ID,
    });
    fireEvent.click(
      within(reader).getByRole("button", { name: "Close notes.md" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview notes.md" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "notes.md" }))
      .getByRole("button", { name: "Delete notes.md" }));
    expect(send).toHaveBeenCalledTimes(3);
    fireEvent.click(
      screen.getByRole("button", { name: "Delete file permanently" }),
    );
    await screen.findByText(/Deletion complete/);
    expect(
      screen.queryByRole("button", { name: "Preview notes.md" }),
    ).toBeNull();
    expect(
      send.mock.calls.map(([url]) => new URL(String(url)).pathname),
    ).toEqual([
      "/v1/list",
      "/v1/search",
      "/v1/open",
      "/v1/delete",
      "/v1/cleanup",
    ]);
  });
  it("shows a listing excerpt locally and opens verified original bytes only on request", async () => {
    const raw = new TextEncoder().encode("\ufeffExact saved text.\r\n");
    const digest = vi
      .fn()
      .mockResolvedValue(new Uint8Array(32).fill(0x27).buffer);
    const excerpt = "Exact saved text.";
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        reply({
          items: [{ ...source, preview: excerpt }],
          next_cursor: null,
          original_open_enabled: true,
        }),
      )
      .mockResolvedValueOnce(
        reply({
          source_id: ID,
          version_id: ID,
          title: source.title,
          media_type: "text/markdown",
          source_sha256: "27".repeat(32),
          content_base64: btoa(String.fromCharCode(...raw)),
        }),
      );
    setup(send);
    vi.stubGlobal("crypto", { subtle: { digest } });
    vi.mocked(openSavedOriginal).mockResolvedValue(undefined);
    render(<Library />);
    await login();
    const card = screen.getByRole("button", { name: "Preview notes.md" });
    expect(within(card).queryByText(excerpt)).toBeNull();
    fireEvent.click(card);
    const preview = screen.getByRole("dialog", { name: "notes.md" });
    expect(within(preview).getByText(excerpt)).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
    expect(openSavedOriginal).not.toHaveBeenCalled();
    fireEvent.click(
      within(preview).getByRole("button", { name: "Open original" }),
    );
    await waitFor(() =>
      expect(openSavedOriginal).toHaveBeenCalledWith({
        title: source.title,
        media: "text/markdown",
        bytes: Uint8Array.from(raw),
      }),
    );
    expect(digest).toHaveBeenCalledTimes(1);
    expect(digest.mock.calls[0][0]).toBe("SHA-256");
    expect(Array.from(digest.mock.calls[0][1] as Uint8Array)).toEqual(
      Array.from(raw),
    );
    expect(
      send.mock.calls.map(([url]) => new URL(String(url)).pathname),
    ).toEqual(["/v1/list", "/v1/open-original"]);
  });
  it("distinguishes a scheduled retry from an expired worker and an exhausted job", async () => {
    const states = [
      {
        title: "active.txt",
        state: "processing",
        attempts: 1,
        processing_health: "active",
      },
      {
        title: "retry.txt",
        state: "queued",
        attempts: 1,
        processing_health: "scheduled",
      },
      {
        title: "interrupted.txt",
        state: "processing",
        attempts: 2,
        processing_health: "interrupted",
      },
      {
        title: "exhausted.txt",
        state: "failed",
        attempts: 3,
        processing_health: null,
      },
    ];
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(
      page(
        states.map((state, index) => ({
          ...source,
          ...state,
          source_id: `00000000-0000-0000-0000-00000000000${index + 1}`,
          published_version_id: null,
          can_resume: false,
        })),
      ),
    );
    setup(send);
    render(<Library />);
    await login();
    expect(screen.getByText("Processing")).toBeTruthy();
    expect(screen.getByText("Automatic retry scheduled")).toBeTruthy();
    expect(
      screen.getByText("Processing interrupted · recovery unavailable"),
    ).toBeTruthy();
    expect(
      screen.getByText("Processing failed · attempt limit reached"),
    ).toBeTruthy();
    expect(screen.queryByText("Processing · no retry needed")).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("adds reviewed files to the same grid and updates them after automatic processing, without inference on typing", async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(
        reply(
          {
            source_id: ID,
            version_id: ID,
            job_id: ID,
            automatic_processing: true,
          },
          202,
        ),
      )
      .mockResolvedValueOnce(
        page([
          {
            ...source,
            published_version_id: null,
            state: "queued",
            attempts: 0,
          },
        ]),
      )
      .mockResolvedValueOnce(
        reply([
          {
            job_id: ID,
            version_id: ID,
            state: "ready",
            attempts: 1,
            error_code: null,
          },
        ]),
      )
      .mockResolvedValueOnce(page());
    setup(send);
    render(<Library />);
    await login();
    expect(
      (
        screen.getByRole("button", {
          name: "Search saved files",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Add file" }));
    fireEvent.change(screen.getByLabelText("Choose a TXT or Markdown file"), {
      target: { files: [new File([body], "notes.md")] },
    });
    await screen.findByRole("button", { name: "Save selected file" });
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Save selected file" }));
    await screen.findByText("Queued for processing");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Preview notes.md" })).toBeTruthy();
      expect(screen.queryByText("Queued for processing")).toBeNull();
    }, { timeout: 2500 });
    expect(screen.queryByRole("button", { name: "Check status" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      atob(JSON.parse(send.mock.calls[1][1]?.body as string).content_base64),
    ).toBe(body);
    expect(
      send.mock.calls.map(([url]) => new URL(String(url)).pathname),
    ).toEqual(["/v1/list", "/v1/import", "/v1/list", "/v1/status", "/v1/list"]);
  });
  it("shows unpublished details without a reader and restores replacement status after reauthentication", async () => {
    const items = [
      {
        ...source,
        source_id: OTHER,
        published_version_id: null,
        title: "waiting.txt",
        state: "failed",
        error_code: "timeout",
        attempts: 3,
      },
      {
        ...source,
        processing_version_id: OTHER,
        state: "failed",
        error_code: "timeout",
      },
    ];
    const send = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => page(items));
    setup(send);
    const view = render(<Library />);
    await login();
    fireEvent.click(screen.getByRole("button", { name: "Preview waiting.txt" }));
    const details = within(screen.getByRole("dialog", { name: "waiting.txt" }));
    expect(details.queryByRole("button", { name: "Read saved text" })).toBeNull();
    expect(details.getByText(/Last attempt: timeout/)).toBeTruthy();
    fireEvent.click(details.getByRole("button", { name: "Close waiting.txt" }));
    expect(
      screen.getByText("Saved version available · replacement failed"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    expect(
      screen.queryByRole("button", { name: "Preview waiting.txt" }),
    ).toBeNull();
    view.unmount();
    render(<Library />);
    expect(screen.queryByText("notes.md")).toBeNull();
    await login();
    expect(
      screen.getByRole("button", { name: "Preview notes.md" }),
    ).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("discards late search data on sign-out and exposes readiness only under account settings", async () => {
    let resolve!: (response: Response) => void;
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page())
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
    setup(send);
    render(<Library />);
    await login();
    expect(
      screen.queryByRole("button", { name: "Check model connection" }),
    ).toBeNull();
    fireEvent.change(screen.getByLabelText("Search your library"), {
      target: { value: "backups" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search saved files" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Connection & account" }),
    );
    expect(
      screen.getByText("Private testing · two existing accounts"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    resolve(results());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy(),
    );
    expect(screen.queryByText(body)).toBeNull();
    expect(screen.queryByRole("list", { name: "Search results" })).toBeNull();
    expect(screen.queryByLabelText("Search your library")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add file" })).toBeNull();
  });
  it("keeps failed listing retry explicit and does not claim readiness or issue automatic model checks", async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(page([]));
    setup(send);
    render(<Library />);
    await login();
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh library" }));
    await screen.findByText("Make room for your first find.");
    expect(send).toHaveBeenCalledTimes(2);
    expect(
      send.mock.calls.every(([url]) => String(url).endsWith("/v1/list")),
    ).toBe(true);
  });
});
