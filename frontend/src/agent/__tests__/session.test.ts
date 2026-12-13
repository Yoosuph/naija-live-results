import { beforeEach, describe, expect, it } from "vitest";
import { makeMe } from "../components/__tests__/fixtures";
import {
  clearCachedMe,
  getCachedMe,
  getCachedProxyBallot,
  getCachedTeam,
  getDeviceId,
  setCachedMe,
  setCachedProxyBallot,
  setCachedTeam,
} from "../session";

beforeEach(() => localStorage.clear());

describe("session storage", () => {
  it("keeps one device id", () => {
    const id = getDeviceId();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(getDeviceId()).toBe(id);
  });

  it("sign-out forgets profile, team phone numbers and proxy ballots but not the device", () => {
    const device = getDeviceId();
    const me = makeMe();
    setCachedMe(me);
    setCachedTeam([]);
    setCachedProxyBallot(12, me);
    setCachedProxyBallot(13, me);
    clearCachedMe();
    expect(getCachedMe()).toBeNull();
    expect(getCachedTeam()).toBeNull();
    expect(getCachedProxyBallot(12)).toBeNull();
    expect(getCachedProxyBallot(13)).toBeNull();
    expect(getDeviceId()).toBe(device);
  });
});
