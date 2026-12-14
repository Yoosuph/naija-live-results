import "fake-indexeddb/auto";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { closeOutboxDb, listOutbox, outboxIdle } from "../../outbox";
import type { RaceBallot } from "../../types";
import { CollationForm } from "../CollationForm";
import { MediaCapture } from "../MediaCapture";
import { ReportForm } from "../ReportForm";
import { ResultForm } from "../ResultForm";

vi.mock("../../image", async (original) => ({
  ...(await original<typeof import("../../image")>()),
  compressImage: vi.fn(async () => new Blob(["small"], { type: "image/jpeg" })),
}));

const GOV: RaceBallot = {
  id: 5,
  office: "governorship",
  name: "Jigawa Governorship",
  candidates: [
    { id: 1, party: "APC", name: "B" },
    { id: 2, party: "PDP", name: "A" },
    { id: 3, party: "NNPP", name: "C" },
  ],
};

beforeEach(async () => {
  await outboxIdle();
  closeOutboxDb();
  globalThis.indexedDB = new IDBFactory();
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: undefined });
});

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function answerAll() {
  for (const q of [
    "Result announced at the unit?",
    "Result posted (EC60E)?",
    "Did you sign the sheet?",
    "Did you see the IReV upload?",
  ]) {
    fireEvent.click(within(screen.getByRole("radiogroup", { name: q })).getByRole("radio", { name: "Yes" }));
  }
}

function attachPhoto() {
  const photo = new File(["sheet-bytes"], "ec8a.jpg", { type: "image/jpeg", lastModified: Date.UTC(2027, 2, 6, 15, 30) });
  fireEvent.change(screen.getByLabelText("Photo of the result sheet (EC8A)"), {
    target: { files: [photo] },
  });
}

describe("ResultForm", () => {
  it("needs the sheet photo, warns about over-voting but still sends, and queues both photo sizes", async () => {
    const onDone = vi.fn();
    render(
      <ReportForm type="result" onDone={onDone} flushNow={async () => {}}>
        {(submit, busy) => <ResultForm races={[GOV]} previous={{}} onSubmit={submit} busy={busy} />}
      </ReportForm>
    );
    // PDP first, then ballot order.
    const partyLabels = screen.getAllByTestId("party-row").map((row) => row.textContent);
    expect(partyLabels).toEqual(["PDP", "APC", "NNPP"]);
    // Logos help agents match the rows to the EC8A sheet.
    const firstRow = screen.getAllByTestId("party-row")[0]!;
    expect(firstRow.querySelector("img")?.getAttribute("src")).toBe("/parties/pdp.png");

    fill("Registered voters", "500");
    fill("Accredited voters", "300");
    fill("Rejected ballots", "5");
    fill("Total valid votes", "300");
    fill("Total ballots used", "305");
    fill("PDP votes", "160");
    fill("APC votes", "140");
    answerAll();

    expect(
      screen.getByText("More votes used than voters accredited — check the sheet")
    ).toBeInTheDocument();
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();

    attachPhoto();
    expect(send).toBeEnabled();
    fireEvent.click(send);
    await waitFor(() => expect(onDone).toHaveBeenCalled());

    const { reports, evidence } = await listOutbox();
    expect(reports).toHaveLength(1);
    const body = reports[0]!.body;
    expect(body.race_id).toBe(5);
    expect(body.supersedes_uuid).toBeNull();
    expect(body.payload).toEqual({
      registered: 500,
      accredited: 300,
      rejected: 5,
      total_valid: 300,
      total_used: 305,
      votes: { PDP: 160, APC: 140, NNPP: 0 },
      announced: true,
      posted_ec60e: true,
      agent_signed: true,
      irev_upload_witnessed: true,
    });
    expect(evidence.map((e) => e.meta.variant).sort()).toEqual(["original", "preview"]);
    for (const e of evidence) {
      expect(e.meta).toMatchObject({
        reportUuid: body.uuid,
        kind: "photo",
        contentType: "image/jpeg",
        captureTime: "2027-03-06T15:30:00.000Z",
      });
    }
    expect(evidence.find((e) => e.meta.variant === "original")!.size).toBe(11);
  });

  it("a race already sent opens as a correction", async () => {
    const onDone = vi.fn();
    render(
      <ReportForm type="result" onDone={onDone} flushNow={async () => {}}>
        {(submit, busy) => (
          <ResultForm races={[GOV]} previous={{ 5: "old-uuid" }} onSubmit={submit} busy={busy} />
        )}
      </ReportForm>
    );
    expect(screen.getByText("Send a correction")).toBeInTheDocument();
    answerAll();
    attachPhoto();
    fireEvent.click(screen.getByRole("button", { name: "Send correction" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect((await listOutbox()).reports[0]!.body.supersedes_uuid).toBe("old-uuid");
  });

  it("asks which race when there are several, marking those already sent", () => {
    const senate: RaceBallot = { ...GOV, id: 6, office: "senate", name: "Jigawa North-East Senate" };
    const onSubmit = vi.fn();
    render(<ResultForm races={[GOV, senate]} previous={{ 6: "x" }} onSubmit={onSubmit} busy={false} />);
    const picker = screen.getByRole("radiogroup", { name: "Which election is this sheet for?" });
    expect(within(picker).getByRole("radio", { name: "✓ Jigawa North-East Senate" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Registered voters")).not.toBeInTheDocument();
    fireEvent.click(within(picker).getByRole("radio", { name: "Jigawa Governorship" }));
    expect(screen.getByLabelText("Registered voters")).toBeInTheDocument();
  });
});

describe("CollationForm", () => {
  it("sends the collation keys for a ward (EC8B)", async () => {
    const onSubmit = vi.fn();
    render(
      <CollationForm level="ward" races={[GOV]} previous={{}} onSubmit={onSubmit} busy={false} />
    );
    for (const q of ["Result announced at the centre?", "Did you sign the sheet?"]) {
      fireEvent.click(within(screen.getByRole("radiogroup", { name: q })).getByRole("radio", { name: "No" }));
    }
    const photo = new File(["x"], "ec8b.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Photo of the collation sheet (EC8B)"), {
      target: { files: [photo] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [payload, opts] = onSubmit.mock.calls[0]!;
    expect(Object.keys(payload).sort()).toEqual(
      ["accredited", "agent_signed", "announced", "registered", "rejected", "total_used", "total_valid", "votes"].sort()
    );
    expect(opts.raceId).toBe(5);
  });
});

describe("MediaCapture", () => {
  it("refuses files that are too large or of an unsupported type", () => {
    const onChange = vi.fn();
    render(<MediaCapture kind="video" onChange={onChange} maxBytes={10} />);
    const input = screen.getByLabelText("Record a video");
    fireEvent.change(input, {
      target: { files: [new File(["x".repeat(20)], "v.mp4", { type: "video/mp4" })] },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("too large");
    fireEvent.change(input, {
      target: { files: [new File(["x"], "v.mov", { type: "video/quicktime" })] },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("cannot be sent");
    expect(onChange).not.toHaveBeenCalledWith(expect.arrayContaining([expect.anything()]));

    fireEvent.change(input, {
      target: { files: [new File(["ok"], "v.mp4", { type: "video/mp4" })] },
    });
    expect(onChange).toHaveBeenLastCalledWith([expect.any(File)]);
  });
});
