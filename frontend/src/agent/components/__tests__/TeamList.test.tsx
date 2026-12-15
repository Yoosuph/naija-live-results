import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { TeamMember } from "../../types";
import { TeamList } from "../TeamList";

const members: TeamMember[] = [
  {
    id: 12,
    full_name: "Musa Garba",
    phone: "+2348030000002",
    role: "pu",
    assignment_code: "17/06/01/001",
    unit_name: "Abaya Pri. Sch",
    is_reserve: false,
    last_report_type: "close",
    last_report_at: "2027-03-06T13:05:00Z",
    has_result: false,
  },
  {
    id: 13,
    full_name: "Hauwa Idris",
    phone: "+2348030000003",
    role: "pu",
    assignment_code: "17/06/01/003",
    unit_name: "Dagwaje Pri. School",
    is_reserve: true,
    last_report_type: "result",
    last_report_at: "2027-03-06T15:40:00Z",
    has_result: true,
  },
];

describe("TeamList", () => {
  it("shows a call link, last report and missing results", () => {
    render(<TeamList members={members} />);
    const items = screen.getAllByRole("listitem", { name: /Musa Garba|Hauwa Idris/ });
    const musa = items[0]!;
    expect(within(musa).getByRole("link", { name: "Call Musa Garba" })).toHaveAttribute(
      "href",
      "tel:+2348030000002"
    );
    expect(within(musa).getByText("No result yet")).toBeInTheDocument();
    expect(within(musa).getByText(/Voting closed · 14:05/)).toBeInTheDocument();
    expect(within(musa).getByRole("link", { name: "Result sheet (EC8A)" })).toHaveAttribute(
      "href",
      "#/report/result?proxy=12"
    );
    const hauwa = items[1]!;
    expect(within(hauwa).queryByText("No result yet")).not.toBeInTheDocument();
    expect(within(hauwa).getByText("Reserve agent")).toBeInTheDocument();
  });

  it("says when the team is empty", () => {
    render(<TeamList members={[]} />);
    expect(screen.getByText("No agents in your team yet.")).toBeInTheDocument();
  });
});
