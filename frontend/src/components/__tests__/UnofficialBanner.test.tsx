import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { UnofficialBanner } from "../UnofficialBanner";

describe("UnofficialBanner", () => {
  it("labels agent figures as unofficial by default", () => {
    render(<UnofficialBanner />);
    expect(screen.getByText("PDP agent reports — unofficial")).toBeInTheDocument();
    expect(screen.queryByText("REHEARSAL — simulated data")).not.toBeInTheDocument();
  });

  it("shows the rehearsal label during rehearsal", () => {
    render(<UnofficialBanner rehearsal />);
    expect(screen.getByText("REHEARSAL — simulated data")).toBeInTheDocument();
  });
});
