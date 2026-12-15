import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IncidentForm } from "../IncidentForm";

describe("IncidentForm", () => {
  it("violence preselects critical; other categories default to high", () => {
    render(<IncidentForm onSubmit={vi.fn()} busy={false} />);
    const category = screen.getByLabelText("What happened?");
    fireEvent.change(category, { target: { value: "violence" } });
    expect(screen.getByRole("radio", { name: "Critical" })).toBeChecked();
    fireEvent.change(category, { target: { value: "vote_buying" } });
    expect(screen.getByRole("radio", { name: "High" })).toBeChecked();
    fireEvent.change(category, { target: { value: "ballot_snatching" } });
    expect(screen.getByRole("radio", { name: "Critical" })).toBeChecked();
  });

  it("lists all sixteen categories", () => {
    render(<IncidentForm onSubmit={vi.fn()} busy={false} />);
    const options = within(screen.getByLabelText("What happened?")).getAllByRole("option");
    expect(options.filter((o) => (o as HTMLOptionElement).value !== "")).toHaveLength(16);
  });

  it("submits exactly the backend incident keys", () => {
    const onSubmit = vi.fn();
    render(<IncidentForm onSubmit={onSubmit} busy={false} />);
    fireEvent.change(screen.getByLabelText("What happened?"), { target: { value: "violence" } });
    fireEvent.change(screen.getByLabelText("Describe what you see"), {
      target: { value: "  Thugs chased voters away  " },
    });
    const ongoing = screen.getByRole("radiogroup", { name: "Is it still happening?" });
    fireEvent.click(within(ongoing).getByRole("radio", { name: "Yes" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [payload, opts] = onSubmit.mock.calls[0]!;
    expect(payload).toEqual({
      category: "violence",
      severity: "critical",
      description: "Thugs chased voters away",
      ongoing: true,
    });
    expect(typeof opts.afterQueued).toBe("function");
  });

  it("requires a category, description and the ongoing answer", () => {
    const onSubmit = vi.fn();
    render(<IncidentForm onSubmit={onSubmit} busy={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Fill in every required box.");
  });
});
