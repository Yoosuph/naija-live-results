import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import HomePage from "../page";

describe("home page", () => {
  it("is a Jigawa landing with the two ways in, not a national results dashboard", () => {
    render(<HomePage />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Jigawa/);
    expect(screen.queryByText(/president/i)).toBeNull();
    expect(screen.getByRole("link", { name: /open the agent app/i }).getAttribute("href")).toBe("/agent");
    expect(screen.getByRole("link", { name: /open the desk/i }).getAttribute("href")).toBe("/admin");
  });
});
