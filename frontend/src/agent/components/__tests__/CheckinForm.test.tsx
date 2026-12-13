import "fake-indexeddb/auto";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { closeOutboxDb, listOutbox, outboxIdle } from "../../outbox";
import { CheckinForm } from "../CheckinForm";
import { ReportForm } from "../ReportForm";
import { ReportScreen } from "../ReportScreen";
import { makeMe } from "./fixtures";

beforeEach(async () => {
  await outboxIdle();
  closeOutboxDb();
  globalThis.indexedDB = new IDBFactory();
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) =>
        fail({ code: 1, message: "denied" } as GeolocationPositionError),
    },
  });
});

describe("CheckinForm", () => {
  it("queues a check-in with null location when GPS fails", async () => {
    const onDone = vi.fn();
    const flushNow = vi.fn(async () => {});
    render(
      <ReportForm type="checkin" onDone={onDone} flushNow={flushNow}>
        {(submit, busy) => <CheckinForm unitName="Dagwaje Pri. School" onSubmit={submit} busy={busy} />}
      </ReportForm>
    );
    fireEvent.click(screen.getByRole("button", { name: "I am at the polling unit" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());

    const { reports } = await listOutbox();
    expect(reports).toHaveLength(1);
    const body = reports[0]!.body;
    expect(body).toMatchObject({ type: "checkin", lat: null, lon: null, payload: {} });
    expect(body.uuid).toMatch(/^[0-9a-f-]{36}$/);
    expect(Number.isNaN(Date.parse(body.device_time))).toBe(false);
    expect(flushNow).toHaveBeenCalled();
  });

  it("stamps the report with the election day and mode the phone saw", async () => {
    const me = makeMe();
    me.election_day = { ...me.election_day!, status: "rehearsal" };
    const onDone = vi.fn();
    render(<ReportScreen ballot={me} type="checkin" onDone={onDone} flushNow={async () => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "I am at the polling unit" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());

    const body = (await listOutbox()).reports[0]!.body;
    expect(body).toMatchObject({ election_day: "gov-2027", rehearsal: true });
  });
});

