import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Library from "./Library";

vi.mock("../services/trialConfiguration", async (original) => ({
  ...(await original<object>()),
  publicTrial: true,
}));
vi.mock("../services/pilotConfiguration", () => ({
  pilotAvailable: true,
  connectedPilot: true,
  libraryEndpoint: () => ({
    url: "https://library.example.test",
    allowLoopback: false,
  }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("shows the email verification toast above sign-in after account creation", async () => {
  vi.stubEnv("VITE_GATHER_PILOT_PUBLIC_KEY", "sb_publishable_test");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response("{}", {
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  render(<Library />);
  fireEvent.click(screen.getByRole("button", { name: "Create an account" }));
  fireEvent.change(screen.getByLabelText("Account"), {
    target: { value: "person@example.test" },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "Fixture-secret-123" },
  });
  fireEvent.change(screen.getByLabelText("Date of birth"), {
    target: { value: "1990-03-24" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  const toast = await screen.findByRole("status");
  expect(toast.textContent).toContain(
    "Check your email for the verification link",
  );
  expect(toast.textContent).toContain("sign in with your password");
  const signIn = screen.getByRole("button", { name: "Sign in" });
  expect(
    toast.compareDocumentPosition(signIn) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(
    screen.queryByText(/Check your email for the verification link/),
  ).toBeNull();
});
