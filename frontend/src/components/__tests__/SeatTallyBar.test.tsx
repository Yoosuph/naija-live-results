import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SeatTallyBar } from "../SeatTallyBar";

describe("SeatTallyBar", () => {
  it("renders majority threshold, party seat counts, and assembly notes", () => {
    render(
      <SeatTallyBar
        title="House of Representatives"
        tally={{
          total_seats: 360,
          majority_threshold: 181,
          won_total: 240,
          leading_total: 80,
          uncalled_total: 40,
          majority_party: null,
          parties: [
            {
              party: "APC",
              party_name: "All Progressives Congress",
              party_color: "#2F6EA6",
              party_tint: "#D6E3F0",
              text_color: "#FFFFFF",
              won: 140,
              leading: 35,
              total: 175,
            },
            {
              party: "PDP",
              party_name: "Peoples Democratic Party",
              party_color: "#3E8A55",
              party_tint: "#D9EBDD",
              text_color: "#FFFFFF",
              won: 100,
              leading: 45,
              total: 145,
            },
          ],
        }}
        notes={["Statutory note test"]}
      />
    );

    expect(screen.getByText("House of Representatives")).toBeInTheDocument();
    expect(screen.getByText("175")).toBeInTheDocument();
    expect(screen.getByText("145")).toBeInTheDocument();
    expect(screen.getByText(/181 of 360 seats needed for majority/i)).toBeInTheDocument();
    expect(screen.getByText("Statutory note test")).toBeInTheDocument();
  });
});
