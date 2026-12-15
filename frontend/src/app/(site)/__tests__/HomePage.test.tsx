import { describe, expect, it, vi } from "vitest";

const redirect = vi.fn((to: string) => {
  throw new Error(`NEXT_REDIRECT ${to}`);
});
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirect(to) }));

import HomePage from "../page";

describe("home page", () => {
  it("opens the situation room", () => {
    expect(() => HomePage()).toThrow("NEXT_REDIRECT /room");
    expect(redirect).toHaveBeenCalledWith("/room");
  });
});
