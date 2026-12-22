/**
 * 繰り返しタスクの日付に対するプロパティベーステスト（fast-check）。
 * 別途の検証で確かめた性質を、実装そのものに対して守る。
 *
 * 1. 毎月のタスクは、元のタスクの日（31 日などは月末に寄せる）にだけ作る。1 か月に 1 回まで。
 *    週の表示（月曜〜日曜）を毎週くり返しても、毎週月曜に作られることはない
 * 2. 元のタスクの日より前には作らない（毎日・毎週・毎月とも）
 */
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { RecurrenceEngine } from '../../src/models/RecurrenceEngine';
import type { Task } from '../../src/types';
import { TaskPriority, TaskCategory } from '../../src/types';

// ---- モデル（Date を使わず、通し日数と暦の計算だけで書く）----

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const monthLen = (y: number, m: number) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!;

interface Ymd {
  y: number;
  m: number;
  d: number;
}
const pad = (n: number, w: number) => String(n).padStart(w, '0');
const fmt = (x: Ymd) => `${pad(x.y, 4)}-${pad(x.m, 2)}-${pad(x.d, 2)}`;

/** 1970-01-01 からの通し日数 <-> 年月日 */
const EPOCH = Date.UTC(1970, 0, 1);
const toDays = (x: Ymd) => Math.round((Date.UTC(x.y, x.m - 1, x.d) - EPOCH) / 86400000);
const fromDays = (n: number): Ymd => {
  const u = new Date(EPOCH + n * 86400000);
  return { y: u.getUTCFullYear(), m: u.getUTCMonth() + 1, d: u.getUTCDate() };
};
/** 曜日（0 = 日曜）。1970-01-01 は木曜 */
const weekday = (n: number) => (((n + 4) % 7) + 7) % 7;

const toDate = (x: Ymd) => new Date(x.y, x.m - 1, x.d);

/** 範囲 [from, to]（通し日数）の日を全部並べる */
const rangeDays = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

const modelDaily = (orig: number, from: number, to: number) => rangeDays(from, to).filter((n) => n >= orig);
const modelWeekly = (orig: number, from: number, to: number) =>
  rangeDays(from, to).filter((n) => n >= orig && weekday(n) === weekday(orig));
const modelMonthly = (orig: number, from: number, to: number) => {
  const anchor = fromDays(orig).d;
  return rangeDays(from, to).filter((n) => {
    const x = fromDays(n);
    return n >= orig && x.d === Math.min(anchor, monthLen(x.y, x.m));
  });
};

// ---- 実装の呼び出し ----

const engine = new RecurrenceEngine();

function makeTask(orig: Ymd, pattern: 'daily' | 'weekly' | 'monthly', via: 'assigned_date' | 'date' = 'assigned_date'): Task {
  return {
    id: 'r1',
    name: '繰り返し',
    estimated_time: 1,
    actual_time: 0,
    completed: false,
    priority: TaskPriority.MEDIUM,
    category: TaskCategory.TASK,
    date: fmt(orig),
    assigned_date: via === 'assigned_date' ? fmt(orig) : null,
    due_date: null,
    details: '',
    is_recurring: true,
    recurrence_pattern: pattern,
    recurrence_end_date: null,
  } as Task;
}

type Gen = (t: Task, s: Date, e: Date) => Task[];
const generators: Record<'daily' | 'weekly' | 'monthly', Gen> = {
  daily: (t, s, e) => engine.generateDailyTasks(t, s, e),
  weekly: (t, s, e) => engine.generateWeeklyTasks(t, s, e),
  monthly: (t, s, e) => engine.generateMonthlyTasks(t, s, e),
};
const models = { daily: modelDaily, weekly: modelWeekly, monthly: modelMonthly };

const run = (pattern: 'daily' | 'weekly' | 'monthly', orig: number, from: number, to: number, via?: 'assigned_date' | 'date') =>
  generators[pattern](makeTask(fromDays(orig), pattern, via), toDate(fromDays(from)), toDate(fromDays(to)))
    .map((t) => t.assigned_date);

// ---- 生成器 ----

const DAY0 = toDays({ y: 2024, m: 1, d: 1 });
const DAY1 = toDays({ y: 2029, m: 12, d: 31 });
const anyDay = fc.integer({ min: DAY0, max: DAY1 });

/** 月末に寄る日（29〜31 日）、月初、うるう日、年末年始を厚めに混ぜた元の日 */
const origArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 3, arbitrary: fc.tuple(fc.integer({ min: 2024, max: 2029 }), fc.integer({ min: 1, max: 12 }), fc.constantFrom(28, 29, 30, 31))
      .map(([y, m, d]) => toDays({ y, m, d: Math.min(d, monthLen(y, m)) })) },
  { weight: 1, arbitrary: fc.constantFrom(
      toDays({ y: 2024, m: 1, d: 31 }), toDays({ y: 2024, m: 2, d: 29 }), toDays({ y: 2026, m: 1, d: 31 }),
      toDays({ y: 2026, m: 12, d: 15 }), toDays({ y: 2026, m: 12, d: 31 }), toDays({ y: 2027, m: 1, d: 1 })) },
  { weight: 2, arbitrary: anyDay },
);

/** 週の表示（月曜〜日曜）、任意の短い範囲、長い範囲 */
const rangeArb = (origDay: number): fc.Arbitrary<[number, number]> =>
  fc.oneof(
    { weight: 4, arbitrary: fc.integer({ min: -60, max: 120 }).map((off): [number, number] => {
        const around = origDay + off * 1; // 元の日の前後の週
        const monday = around - ((weekday(around) + 6) % 7);
        return [monday, monday + 6];
      }) },
    { weight: 2, arbitrary: anyDay.map((a): [number, number] => {
        const monday = a - ((weekday(a) + 6) % 7);
        return [monday, monday + 6];
      }) },
    { weight: 2, arbitrary: fc.tuple(fc.integer({ min: -40, max: 40 }), fc.integer({ min: 0, max: 100 }))
        .map(([off, len]): [number, number] => [origDay + off, origDay + off + len]) },
    { weight: 1, arbitrary: fc.tuple(anyDay, fc.integer({ min: 0, max: 800 })).map(([a, len]): [number, number] => [a, a + len]) },
  );

const caseArb = origArb.chain((orig) => rangeArb(orig).map(([from, to]) => ({ orig, from, to })));
const patternArb = fc.constantFrom<'daily' | 'weekly' | 'monthly'>('daily', 'weekly', 'monthly');

describe('繰り返しタスクの日付（プロパティ）', () => {
  it('毎日・毎週・毎月とも、作る日はモデル（暦の素朴な計算）と一致する', () => {
    fc.assert(
      fc.property(patternArb, caseArb, fc.constantFrom<'assigned_date' | 'date'>('assigned_date', 'date'), (pattern, { orig, from, to }, via) => {
        const got = run(pattern, orig, from, to, via);
        expect(got).toEqual(models[pattern](orig, from, to).map((n) => fmt(fromDays(n))));
      }),
      { numRuns: 1000 },
    );
  });

  it('元のタスクの日より前には作らない（毎日・毎週・毎月）', () => {
    fc.assert(
      fc.property(patternArb, caseArb, (pattern, { orig, from, to }) => {
        const origStr = fmt(fromDays(orig));
        for (const d of run(pattern, orig, from, to)) expect(d! >= origStr).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });

  it('毎月: 作る日は元の日、または月末に寄せた日だけ。同じ月に 2 回は作らない', () => {
    fc.assert(
      fc.property(caseArb, ({ orig, from, to }) => {
        const anchor = fromDays(orig).d;
        const days = run('monthly', orig, from, to) as string[];
        const months = new Set<string>();
        for (const s of days) {
          const [y, m, d] = s.split('-').map(Number) as [number, number, number];
          expect(d).toBe(Math.min(anchor, monthLen(y, m)));
          expect(months.has(`${y}-${m}`)).toBe(false);
          months.add(`${y}-${m}`);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it('毎月: 範囲にある元の日（または月末）は、元の日以降ならもれなく作る', () => {
    fc.assert(
      fc.property(caseArb, ({ orig, from, to }) => {
        const anchor = fromDays(orig).d;
        const got = new Set(run('monthly', orig, from, to));
        for (const n of rangeDays(from, to)) {
          const x = fromDays(n);
          if (n >= orig && x.d === Math.min(anchor, monthLen(x.y, x.m))) expect(got.has(fmt(x))).toBe(true);
        }
      }),
      { numRuns: 500 },
    );
  });

  it('毎月: 週の表示（月曜〜日曜）を 1 年分くり返しても、1 か月に 1 回までで、月曜に寄らない', () => {
    fc.assert(
      fc.property(origArb, fc.integer({ min: -30, max: 60 }), (orig, startOff) => {
        const anchor = fromDays(orig).d;
        const first = orig + startOff * 7;
        const monday0 = first - ((weekday(first) + 6) % 7);
        const perMonth = new Map<string, number>();
        for (let w = 0; w < 53; w++) {
          const monday = monday0 + w * 7;
          for (const s of run('monthly', orig, monday, monday + 6) as string[]) {
            perMonth.set(s.slice(0, 7), (perMonth.get(s.slice(0, 7)) ?? 0) + 1);
            const [y, m, d] = s.split('-').map(Number) as [number, number, number];
            expect(d).toBe(Math.min(anchor, monthLen(y, m)));
          }
        }
        for (const count of perMonth.values()) expect(count).toBe(1);
      }),
      { numRuns: 300 },
    );
  });

  it('具体例: 毎月 15 日のタスクは、2026 年 12 月の 4 週（7・14・21・28 日の月曜始まり）のうち 14 日を含む週にだけ作られる', () => {
    const orig = toDays({ y: 2026, m: 12, d: 15 });
    const made = [7, 14, 21, 28].flatMap((d) => {
      const monday = toDays({ y: 2026, m: 12, d });
      return run('monthly', orig, monday, monday + 6);
    });
    expect(made).toEqual(['2026-12-15']);
  });

  it('具体例: 1/31 の毎月タスクは 2 月は月末（平年 28 日、うるう年 29 日）、3 月は 31 日', () => {
    expect(run('monthly', toDays({ y: 2026, m: 1, d: 31 }), toDays({ y: 2026, m: 2, d: 1 }), toDays({ y: 2026, m: 3, d: 31 })))
      .toEqual(['2026-02-28', '2026-03-31']);
    expect(run('monthly', toDays({ y: 2028, m: 1, d: 31 }), toDays({ y: 2028, m: 2, d: 1 }), toDays({ y: 2028, m: 2, d: 29 })))
      .toEqual(['2028-02-29']);
  });

  it('具体例: 12/10 の毎日タスクは、前の週（12/1〜12/7）を表示しても作られない', () => {
    expect(run('daily', toDays({ y: 2026, m: 12, d: 10 }), toDays({ y: 2026, m: 12, d: 1 }), toDays({ y: 2026, m: 12, d: 7 }))).toEqual([]);
  });
});
