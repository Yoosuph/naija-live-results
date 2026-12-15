import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OpeningForm } from "../OpeningForm";

function answer(question: string, choice: "Yes" | "No") {
  const group = screen.getByRole("radiogroup", { name: question });
  fireEvent.click(within(group).getByRole("radio", { name: choice }));
}

describe("OpeningForm", () => {
  it("sends exactly the backend opening payload", () => {
    const onSubmit = vi.fn();
    render(<OpeningForm parties={["PDP", "APC", "NNPP"]} onSubmit={onSubmit} busy={false} />);

    fireEvent.change(screen.getByLabelText("Officials arrived at"), {
      target: { value: "07:45" },
    });
    fireEvent.change(screen.getByLabelText("Accreditation started at"), {
      target: { value: "08:30" },
    });
    answer("BVAS machine present?", "Yes");
    answer("BVAS machine working?", "No");
    answer("Security officers present?", "Yes");
    answer("Result sheets (EC8A) present?", "Yes");
    fireEvent.click(screen.getByRole("checkbox", { name: "APC" }));

    expect(screen.queryByRole("checkbox", { name: "PDP" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(onSubmit).toHaveBeenCalledWith({
      officials_arrived_at: "07:45",
      materials_arrived_at: null,
      bvas_present: true,
      bvas_working: false,
      accreditation_started_at: "08:30",
      security_present: true,
      ec8a_forms_present: true,
      other_agents_present: ["APC"],
      notes: null,
    });
  });

  it("will not send until every yes/no question is answered", () => {
    const onSubmit = vi.fn();
    render(<OpeningForm parties={["PDP", "APC"]} onSubmit={onSubmit} busy={false} />);
    answer("BVAS machine present?", "Yes");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("Answer every yes/no question.")).toBeInTheDocument();
  });
});
