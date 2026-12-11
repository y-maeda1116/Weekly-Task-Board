/**
 * RecurrenceEngine Unit Tests
 * Focus: monthly recurrence must advance by calendar month (anchor day),
 * consistent with generateMonthlyTasks — not by a fixed 30-day interval.
 */

import { describe, it, expect } from "vitest";
import { RecurrenceEngine } from "../../src/models/RecurrenceEngine";
import type { Task } from "../../src/types";
import { TaskPriority, TaskCategory } from "../../src/types";

const makeTask = (id: string, name: string, overrides: Partial<Task> = {}): Task => ({
  id,
  name,
  estimated_time: 30,
  actual_time: 0,
  completed: false,
  priority: TaskPriority.MEDIUM,
  category: TaskCategory.TASK,
  date: "2027-01-31",
  assigned_date: "2027-01-31",
  due_date: null,
  details: "",
  is_recurring: true,
  recurrence_pattern: "monthly",
  recurrence_end_date: null,
  ...overrides,
});

const atMidnight = (y: number, m: number, d: number): Date => new Date(y, m - 1, d);

describe("RecurrenceEngine", () => {
  describe("getNextOccurrence", () => {
    it("advances monthly recurrence to the same day in the next calendar month", () => {
      const engine = new RecurrenceEngine();
      const task = makeTask("t1", "monthly task");
      const next = engine.getNextOccurrence(task, atMidnight(2027, 1, 31));
      expect(next).not.toBeNull();
      expect(next!.getTime()).toBe(atMidnight(2027, 2, 28).getTime());
    });

    it("keeps the anchor day after a clamped short month (Jan 31 -> Feb 28 -> Mar 31)", () => {
      const engine = new RecurrenceEngine();
      const task = makeTask("t1", "monthly task");
      const next = engine.getNextOccurrence(task, atMidnight(2027, 2, 28));
      expect(next!.getTime()).toBe(atMidnight(2027, 3, 31).getTime());
    });

    it("advances daily recurrence by one day (unchanged behavior)", () => {
      const engine = new RecurrenceEngine();
      const task = makeTask("t1", "daily task", { recurrence_pattern: "daily" });
      const next = engine.getNextOccurrence(task, atMidnight(2027, 1, 31));
      expect(next!.getTime()).toBe(atMidnight(2027, 2, 1).getTime());
    });

    it("advances weekly recurrence by seven days (unchanged behavior)", () => {
      const engine = new RecurrenceEngine();
      const task = makeTask("t1", "weekly task", { recurrence_pattern: "weekly" });
      const next = engine.getNextOccurrence(task, atMidnight(2027, 1, 31));
      expect(next!.getTime()).toBe(atMidnight(2027, 2, 7).getTime());
    });

    it("parses the anchor day from the date string without timezone shifts", () => {
      const engine = new RecurrenceEngine();
      const task = makeTask("t1", "monthly task");
      const next = engine.getNextOccurrence(task, atMidnight(2027, 2, 28));
      // Anchor "2027-01-31" must yield day 31 even if this string is parsed
      // as UTC midnight (i.e. when the test runs in a UTC− timezone)
      expect(next!.getTime()).toBe(atMidnight(2027, 3, 31).getTime());
    });

    it("returns null for non-recurring tasks", () => {
      const engine = new RecurrenceEngine();
      const task = makeTask("t1", "one-off", { is_recurring: false, recurrence_pattern: null });
      expect(engine.getNextOccurrence(task, atMidnight(2027, 1, 31))).toBeNull();
    });
  });

  describe("getOccurrencesInRange", () => {
    it("returns calendar-monthly occurrences for a day-31 anchor", () => {
      const engine = new RecurrenceEngine();
      const task = makeTask("t1", "monthly task");
      const occurrences = engine.getOccurrencesInRange(
        task,
        atMidnight(2027, 1, 31),
        atMidnight(2027, 4, 30)
      );
      const expected = [
        atMidnight(2027, 1, 31),
        atMidnight(2027, 2, 28),
        atMidnight(2027, 3, 31),
        atMidnight(2027, 4, 30),
      ].map((d) => d.getTime());
      expect(occurrences.map((d) => d.getTime())).toEqual(expected);
    });
  });
});

// 週の表示（RenderWeek）は、表示している週の月曜〜日曜で generateAllRecurringTasks を呼ぶ
describe("generateAllRecurringTasks over a displayed week", () => {
  const engine = new RecurrenceEngine();
  const week = (y: number, m: number, d: number): [Date, Date] => [atMidnight(y, m, d), atMidnight(y, m, d + 6)];
  const datesOf = (tasks: Task[]) => tasks.map((t) => t.assigned_date);

  it("monthly: creates the task only on the anchor day, not on every Monday", () => {
    const task = makeTask("m15", "毎月15日", { date: "2026-12-15", assigned_date: "2026-12-15" });
    // 2026-12-07, 12-14, 12-21, 12-28 are Mondays
    const all = [week(2026, 12, 7), week(2026, 12, 14), week(2026, 12, 21), week(2026, 12, 28), week(2027, 1, 11)]
      .flatMap(([s, e]) => datesOf(engine.generateAllRecurringTasks([task], s, e)));
    expect(all).toEqual(["2026-12-15", "2027-01-15"]);
  });

  it("monthly: clamps a day-31 anchor to the end of a short month", () => {
    const task = makeTask("m31", "毎月31日", { date: "2027-01-31", assigned_date: "2027-01-31" });
    const [s, e] = week(2027, 2, 22); // 2/22 - 2/28
    expect(datesOf(engine.generateAllRecurringTasks([task], s, e))).toEqual(["2027-02-28"]);
  });

  it("monthly and daily: create nothing before the original task date", () => {
    const monthly = makeTask("m", "毎月", { date: "2026-12-15", assigned_date: "2026-12-15" });
    const daily = makeTask("d", "毎日", {
      date: "2026-12-10",
      assigned_date: "2026-12-10",
      recurrence_pattern: "daily",
    });
    const [s, e] = week(2026, 11, 9); // 11/9 - 11/15 (before both)
    expect(engine.generateAllRecurringTasks([monthly, daily], s, e)).toEqual([]);
    const [s2, e2] = week(2026, 12, 7); // 12/7 - 12/13
    expect(datesOf(engine.generateAllRecurringTasks([daily], s2, e2))).toEqual([
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
    ]);
  });

  it("stops on the end date, inclusive", () => {
    const task = makeTask("d2", "毎日", {
      date: "2026-12-07",
      assigned_date: "2026-12-07",
      recurrence_pattern: "daily",
      recurrence_end_date: "2026-12-09",
    });
    const [s, e] = week(2026, 12, 7);
    expect(datesOf(engine.generateDailyTasks(task, s, e))).toEqual(["2026-12-07", "2026-12-08", "2026-12-09"]);
  });
});
