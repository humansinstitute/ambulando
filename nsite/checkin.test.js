import { expect, test } from "bun:test";
import { checkin, streak } from "./checkin.js";

test("calendar streaks tolerate today, ignore duplicates and future days, and reset across gaps", () => {
  const days = ["2024-03-01", "2024-02-28", "2024-02-29", "2024-03-01", "2024-03-03"];
  expect(streak(days, "2024-03-02")).toEqual({ current: 3, best: 3 });
  expect(streak(days, "2024-03-05")).toEqual({ current: 0, best: 3 });
  expect(streak(days, "2024-03-03")).toEqual({ current: 1, best: 3 });
});

test("daily logs combine metrics independently of selected date, blanks and timers", () => {
  const doc = {
    measures: [{ id: 1, type: "text" }, { id: 2, type: "number" }, { id: 3, type: "time" }],
    entries: [
      { measure: 1, date: "2025-12-31", value: "ok" },
      { measure: 2, date: "2026-01-01", value: "0" },
      { measure: 1, date: "2026-01-01", value: " " },
      { measure: 3, date: "2026-01-02", value: {} },
    ],
  };
  const result = checkin(doc, "2026-01-01", "2026-01-02");
  expect(result.stats.current).toBe(2);
  expect(result.items.map((item) => item.stats.current)).toEqual([0, 1]);
  expect(result.missing.map((item) => item.m.id)).toEqual([1]);
});
