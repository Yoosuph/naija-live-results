import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveDemo, MAX_RUN_MS } from "../LiveDemo";

let replies: (() => Response)[] = [];
let posts: { url: string; body: { count: number }; auth: string | null }[] = [];

function reply(body: unknown, status = 200) {
  return () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
}

beforeEach(() => {
  vi.useFakeTimers();
  posts = [];
  replies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      posts.push({
        url,
        body: JSON.parse(String(init.body)),
        auth: new Headers(init.headers).get("Authorization"),
      });
      return (replies.shift() ?? reply({ sent: 2, remaining: 50 }))();
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function start(onSent = vi.fn()) {
  render(<LiveDemo daySlug="gov-2027" token="tok" onSent={onSent} />);
  fireEvent.click(screen.getByRole("button", { name: "Start live demo" }));
  return onSent;
}

describe("LiveDemo", () => {
  it("sends the first reports at once, then at random gaps, and refreshes the room", async () => {
    const onSent = start();
    await wait(0);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.url).toMatch(
      /\/api\/admin\/election-days\/gov-2027\/demo-tick$/,
    );
    expect(posts[0]!.auth).toBe("Bearer tok");
    expect(posts[0]!.body.count).toBeGreaterThanOrEqual(1);
    expect(posts[0]!.body.count).toBeLessThanOrEqual(4);
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Live demo running · 2 reports sent",
    );

    await wait(2_900);
    expect(posts).toHaveLength(1); // never sooner than 3 s
    await wait(5_200);
    expect(posts).toHaveLength(2); // never later than 8 s
    expect(screen.getByRole("status")).toHaveTextContent("4 reports sent");
  });

  it("stops when asked", async () => {
    start();
    await wait(0);
    fireEvent.click(screen.getByRole("button", { name: "Stop live demo" }));
    await wait(60_000);
    expect(posts).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Start live demo" }),
    ).toBeInTheDocument();
  });

  it("stops by itself when every demo agent has finished", async () => {
    replies = [reply({ sent: 3, remaining: 0 })];
    start();
    await wait(60_000);
    expect(posts).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Every demo agent has finished their day",
    );
  });

  it("stops and says why when the server refuses", async () => {
    replies = [
      reply(
        {
          detail:
            "The live demo only runs while the election day is in rehearsal",
        },
        409,
      ),
    ];
    start();
    await wait(60_000);
    expect(posts).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent(
      "only runs while the election day is in rehearsal",
    );
  });

  it("switches itself off after 30 minutes", async () => {
    start();
    await wait(MAX_RUN_MS + 10_000);
    const sent = posts.length;
    await wait(60_000);
    expect(posts.length).toBe(sent);
    expect(screen.getByRole("status")).toHaveTextContent(
      "stopped after 30 minutes",
    );
  });
});
