/**
 * インポートの検証に対するプロパティベーステスト（fast-check）。
 * 別途の検証で確かめた性質を、実装そのものに対して守る。
 *
 * 1. 検証を通ったタスクの category は、6 つのカテゴリのどれか（"constructor" などは task になる）
 * 2. 検証を通ったタスクの見積もり時間は 0 以上。したがって、タスクを足しても日別合計は減らず、
 *    過負荷の警告は消えない
 */
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { parseImportData } from '../../src/features/ExportImport';
import { validateCategory } from '../../src/utils/validation';
import { TaskCategory } from '../../src/types';
import type { Task } from '../../src/types';

const CATEGORIES: string[] = ['task', 'meeting', 'review', 'bugfix', 'document', 'research'];

/** Object.prototype のキー。TASK_CATEGORIES[k] が真になってしまう値 */
const PROTO_KEYS = [
  'constructor',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  '__proto__',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
];

const categoryArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(...PROTO_KEYS) },
  { weight: 3, arbitrary: fc.constantFrom(...CATEGORIES) },
  { weight: 1, arbitrary: fc.constantFrom('', 'Task', 'TASK', ' task', 'task ', 'unknown') },
  { weight: 2, arbitrary: fc.string() },
);

/** 負・0・小数・大きな値を混ぜた見積もり時間（JSON で表せる数だけ） */
const estimateArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(-5, -1, -0.5, -0.01, 0, 0.5, 1, 9, 24) },
  { weight: 2, arbitrary: fc.integer({ min: -100, max: 100 }) },
  { weight: 2, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e6, max: 1e6 }) },
);

function rawTask(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 't1',
    name: 'タスク',
    estimated_time: 1,
    actual_time: 0,
    completed: false,
    priority: 'medium',
    category: 'task',
    date: '2026-12-15',
    assigned_date: '2026-12-15',
    due_date: null,
    details: '',
    is_recurring: false,
    recurrence_pattern: null,
    recurrence_end_date: null,
    ...overrides,
  };
}

function importTasks(raws: Record<string, unknown>[], key: 'tasks' | 'archive' = 'tasks') {
  // __proto__ をキーに持つ値も JSON 経由でそのまま渡す
  return parseImportData(JSON.stringify({ [key]: raws }));
}

describe('インポートの検証（プロパティ）', () => {
  it('validateCategory は、どんな文字列でも 6 つのカテゴリのどれかを返す', () => {
    fc.assert(
      fc.property(fc.oneof(categoryArb, fc.constant(undefined)), (c) => {
        const result = validateCategory(c);
        expect(CATEGORIES).toContain(result);
        // 6 つのどれかならそのまま、それ以外は task
        if (c !== undefined && CATEGORIES.includes(c)) expect(result).toBe(c);
        else expect(result).toBe(TaskCategory.TASK);
      }),
      { numRuns: 500 },
    );
  });

  it('インポートを通ったタスク（tasks・archive）の category は、6 つのカテゴリのどれか', () => {
    fc.assert(
      fc.property(
        fc.array(categoryArb, { minLength: 1, maxLength: 8 }),
        fc.constantFrom<'tasks' | 'archive'>('tasks', 'archive'),
        (cats, key) => {
          const raws = cats.map((category, i) => rawTask({ id: `t${i}`, category }));
          const result = importTasks(raws, key);
          expect(result.ok).toBe(true);
          if (!result.ok) return;
          const list = result.data[key] as Task[];
          expect(list).toHaveLength(cats.length);
          list.forEach((t, i) => {
            expect(CATEGORIES).toContain(t.category);
            const c = cats[i]!;
            expect(t.category).toBe(CATEGORIES.includes(c) ? c : 'task');
          });
        },
      ),
      { numRuns: 300 },
    );
  });

  it('category が無い・null・数値のタスクも、6 つのカテゴリのどれかになる', () => {
    fc.assert(
      fc.property(fc.oneof(fc.constant(undefined), fc.constant(null), fc.integer(), fc.boolean()), (category) => {
        const raw = rawTask({});
        if (category === undefined) delete raw.category;
        else raw.category = category;
        const result = importTasks([raw]);
        if (!result.ok) return; // 型が違うものを弾くのは自由
        expect(CATEGORIES).toContain(result.data.tasks![0]!.category);
      }),
      { numRuns: 200 },
    );
  });

  it('負の見積もり時間・実績時間は弾かれ、通ったものは 0 以上', () => {
    fc.assert(
      fc.property(estimateArb, estimateArb, (estimated_time, actual_time) => {
        const result = importTasks([rawTask({ estimated_time, actual_time })]);
        expect(result.ok).toBe(estimated_time >= 0 && actual_time >= 0);
        if (result.ok) {
          const t = result.data.tasks![0]!;
          expect(t.estimated_time).toBeGreaterThanOrEqual(0);
          expect(t.actual_time).toBeGreaterThanOrEqual(0);
        }
      }),
      { numRuns: 500 },
    );
  });

  it('文字列・null・真偽値などの見積もり時間は通らない（Infinity・NaN は JSON で null になる）', () => {
    const bad = fc.oneof(
      fc.constantFrom<unknown>('5', '-5', '', null, true, false, [], {}, [1]),
      fc.string(),
    );
    fc.assert(
      fc.property(bad, (estimated_time) => {
        expect(importTasks([rawTask({ estimated_time })]).ok).toBe(false);
      }),
      { numRuns: 100 },
    );
    // 無限大・NaN
    const text = '{"tasks":[{"id":"a","name":"b","estimated_time":1e999}]}';
    expect(parseImportData(text).ok).toBe(false);
  });

  /** RenderWeek の日別合計（分）= 見積もり（時間）× 60 の和、理想を超えたら過負荷 */
  const dayTotal = (xs: number[]) => xs.reduce((s, x) => s + x * 60, 0);
  const overload = (ideal: number, xs: number[]) => dayTotal(xs) > ideal;

  it('インポートを通ったタスクを足しても、日別合計は減らず、過負荷の警告は消えない', () => {
    fc.assert(
      fc.property(
        fc.array(estimateArb, { maxLength: 6 }),
        estimateArb,
        fc.oneof(fc.constant(480), fc.constant(0), fc.integer({ min: 0, max: 1440 })),
        (existing, added, ideal) => {
          // 既存の（通った）タスクの見積もりだけを集める
          const passed = (xs: number[]) => {
            const r = importTasks(xs.map((estimated_time, i) => rawTask({ id: `e${i}`, estimated_time })));
            return r.ok ? r.data.tasks!.map((t) => t.estimated_time) : null;
          };
          // 1 件ずつ検証を通して、通ったものだけを集める
          const base = existing.flatMap((x) => passed([x]) ?? []);
          const one = passed([added]);
          if (one === null) {
            expect(added).toBeLessThan(0); // 弾かれるのは負のときだけ
            return;
          }
          const after = [...one, ...base];
          expect(dayTotal(after)).toBeGreaterThanOrEqual(dayTotal(base));
          if (overload(ideal, base)) expect(overload(ideal, after)).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('具体例: 理想 480 分の日に 9 時間のタスクがあるとき、見積もり -5 時間のタスクはインポートできない', () => {
    expect(overload(480, [9])).toBe(true);
    expect(importTasks([rawTask({ estimated_time: -5 })]).ok).toBe(false);
  });
});
