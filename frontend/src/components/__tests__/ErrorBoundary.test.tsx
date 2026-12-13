import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AppError from "@/app/(site)/error";
import { SectionErrorBoundary } from "../SectionErrorBoundary";

let shouldThrow = true;

function Boom() {
  if (shouldThrow) {
    throw new Error("Map projection crashed");
  }
  return <div>Healthy map canvas</div>;
}

describe("Error boundaries", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("isolates a failing section without blanking sibling content and resets on Retry", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    shouldThrow = true;

    function Wrapper() {
      return (
        <div>
          <p>National candidate summary stays visible</p>
          <SectionErrorBoundary sectionName="results by state map">
            <Boom />
          </SectionErrorBoundary>
        </div>
      );
    }

    render(<Wrapper />);

    expect(screen.getByText("National candidate summary stays visible")).toBeInTheDocument();
    expect(screen.getByText(/Unable to render results by state map/i)).toBeInTheDocument();
    expect(screen.getByText("Map projection crashed")).toBeInTheDocument();

    shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry section" }));
    expect(screen.getByText("Healthy map canvas")).toBeInTheDocument();
  });

  it("renders app/error.tsx fallback and triggers reset callback", () => {
    const reset = vi.fn();
    render(<AppError error={new Error("Backend timeout")} reset={reset} />);

    expect(screen.getByText("Something went wrong loading this page")).toBeInTheDocument();
    expect(screen.getByText("Backend timeout")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
