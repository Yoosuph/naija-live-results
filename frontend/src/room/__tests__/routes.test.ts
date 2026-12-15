import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { ROOM_TABS } from "../RoomShell";

const appDir = path.resolve(__dirname, "../../app/(site)");

describe("room routes", () => {
  it.each(ROOM_TABS.map((t) => [t.label, t.href]))(
    "the %s tab (%s) has a page that git tracks",
    (_label, href) => {
      const page = path.join(appDir, href, "page.tsx");
      expect(fs.existsSync(page), `${page} is missing`).toBe(true);
      // A page git ignores is never committed or deployed (a `coverage/` rule once ate one).
      const ignored = (() => {
        try {
          execFileSync("git", ["check-ignore", "-q", page], { cwd: appDir });
          return true;
        } catch {
          return false;
        }
      })();
      expect(ignored, `${page} is ignored by .gitignore`).toBe(false);
    },
  );
});
