import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LoadingBlock, Skeleton } from "../Skeleton";

describe("Skeleton", () => {
  it("is a decorative shimmering block", () => {
    const { container } = render(<Skeleton className="h-5 w-40" />);
    const block = container.firstElementChild as HTMLElement;
    expect(block.getAttribute("aria-hidden")).toBe("true");
    expect(block.className).toContain("skeleton");
    expect(block.className).toContain("h-5 w-40");
  });

  it("LoadingBlock announces one busy status for its placeholders", () => {
    render(
      <LoadingBlock label="Loading agents">
        <Skeleton className="h-5" />
        <Skeleton className="h-5" />
      </LoadingBlock>
    );
    const status = screen.getByRole("status", { name: "Loading agents" });
    expect(status.getAttribute("aria-busy")).toBe("true");
  });
});
