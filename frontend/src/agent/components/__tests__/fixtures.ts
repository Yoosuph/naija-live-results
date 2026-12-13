import type { AgentMe } from "../../types";

export function makeMe(overrides: Partial<AgentMe> = {}): AgentMe {
  return {
    agent: {
      id: 1,
      full_name: "Aisha Bello",
      role: "pu",
      assignment_code: "17/06/01/003",
      is_reserve: false,
    },
    unit: {
      level: "pu",
      code: "17/06/01/003",
      name: "Dagwaje Pri. School",
      lga_slug: "dutse",
      lga_name: "Dutse",
      ward_slug: "abaya",
      ward_name: "Abaya",
      lat: 11.7,
      lon: 9.35,
    },
    election_day: { slug: "gov-2027", name: "Governorship 2027", date: "2027-03-06", status: "live" },
    races: [
      {
        id: 5,
        office: "governorship",
        name: "Jigawa Governorship",
        candidates: [
          { id: 1, party: "PDP", name: "A" },
          { id: 2, party: "APC", name: "B" },
        ],
      },
    ],
    report_types: ["checkin", "opening", "accreditation", "incident", "close", "result"],
    ...overrides,
  };
}
