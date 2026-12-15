import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCachedMe, getToken } from "../../session";
import { LoginView } from "../LoginView";
import { makeMe } from "./fixtures";

function respond(status: number, data: unknown, headers: Record<string, string> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json", ...headers },
      })
    )
  );
}

function signIn() {
  fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "08030000001" } });
  fireEvent.change(screen.getByLabelText("6-digit PIN"), { target: { value: "482916" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("LoginView", () => {
  it("stores the token and profile on success", async () => {
    const me = makeMe();
    respond(200, { access_token: "tok", token_type: "bearer", expires_in: 60, me });
    const onLoggedIn = vi.fn();
    render(<LoginView onLoggedIn={onLoggedIn} />);
    signIn();
    await waitFor(() => expect(onLoggedIn).toHaveBeenCalledWith(me));
    expect(getToken()).toBe("tok");
    expect(getCachedMe()).toEqual(me);
  });

  it("shows minutes left when locked", async () => {
    respond(423, { detail: "Account locked" }, { "Retry-After": "900" });
    render(<LoginView onLoggedIn={() => {}} />);
    signIn();
    expect(
      await screen.findByText(
        "Too many wrong tries. Try again in 15 minutes or call your coordinator."
      )
    ).toBeInTheDocument();
  });

  it("shows the server message for another phone", async () => {
    const detail = "This account is linked to another phone. Ask your coordinator to release it.";
    respond(403, { detail });
    render(<LoginView onLoggedIn={() => {}} />);
    signIn();
    expect(await screen.findByText(detail)).toBeInTheDocument();
  });

  it("explains a wrong PIN", async () => {
    respond(401, { detail: "Invalid credentials" });
    render(<LoginView onLoggedIn={() => {}} />);
    signIn();
    expect(await screen.findByText("Wrong phone number or PIN.")).toBeInTheDocument();
  });
});
