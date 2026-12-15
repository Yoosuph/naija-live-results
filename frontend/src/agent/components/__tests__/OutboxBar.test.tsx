import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OutboxBar } from "../OutboxBar";

describe("OutboxBar", () => {
  it("shows how many are waiting and sends on tap", () => {
    const onRetry = vi.fn();
    render(<OutboxBar pending={3} failed={0} onRetry={onRetry} />);
    expect(screen.getByText("3 waiting to send")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send now" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("says all sent when nothing is queued", () => {
    render(<OutboxBar pending={0} failed={0} onRetry={() => {}} />);
    expect(screen.getByText("All sent")).toBeInTheDocument();
  });

  it("points to failed items", () => {
    render(<OutboxBar pending={0} failed={1} onRetry={() => {}} />);
    const link = screen.getByRole("link", { name: "1 could not be sent — tap to see why" });
    expect(link).toHaveAttribute("href", "#/reports");
  });
});
