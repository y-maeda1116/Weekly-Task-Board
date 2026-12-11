import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  buildExportData,
  parseImportData,
  applyImportData,
  getRollbackFailedKeys,
  importData,
  EXPORT_FORMAT_VERSION,
} from '../../src/features/ExportImport';
import { DEFAULT_SETTINGS } from '../../src/types/storage';
import type { Settings } from '../../src/types/storage';
import type { Task } from '../../src/types';

const K = {
  tasks: 'weekly-task-board.tasks',
  settings: 'weekly-task-board.settings',
  archive: 'weekly-task-board.archive',
  templates: 'weekly-task-board.templates',
  migration: 'weekly-task-board.migration-history',
  journals: 'weekly-task-board.journals',
  morningPages: 'weekly-task-board.morning-pages',
  theme: 'theme',
};

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    name: 'タスク1',
    estimated_time: 30,
    actual_time: 0,
    completed: false,
    priority: 'medium',
    category: 'task',
    date: '2026-01-05',
    assigned_date: '2026-01-05',
    due_date: null,
    details: '',
    is_recurring: false,
    recurrence_pattern: null,
    recurrence_end_date: null,
    ...overrides,
  } as Task;
}

const settings: Settings = { ...DEFAULT_SETTINGS, ideal_daily_minutes: 360, morningPageEnabled: true };

const journals = [
  {
    date: '2026-01-05',
    entries: [
      {
        id: 'j1',
        taskId: 'task-1',
        taskName: 'タスク1',
        startedAt: '2026-01-05T09:00:00',
        completedAt: '2026-01-05T09:30:00',
        journal: '集中できた',
        nextStep: '明日続ける',
      },
    ],
  },
];

const morningPages = [
  {
    id: 'mp-1',
    date: '2026-01-05',
    content: '朝の書き出し',
    createdAt: '2026-01-05T07:00:00.000Z',
    updatedAt: '2026-01-05T07:10:00.000Z',
  },
];

const templates = [{ id: 'tpl-1', name: 'テンプレ', estimated_time: 15 }];
const migrationHistory = {
  version: '1.1',
  lastMigrationDate: '2026-01-01T00:00:00.000Z',
  migrations: [{ version: '1.1', date: '2026-01-01T00:00:00.000Z', description: 'x' }],
};

function seedAll(): void {
  localStorage.setItem(K.tasks, JSON.stringify([makeTask()]));
  localStorage.setItem(K.settings, JSON.stringify(settings));
  localStorage.setItem(K.archive, JSON.stringify([makeTask({ id: 'old-1', name: '完了済み', completed: true })]));
  localStorage.setItem(K.templates, JSON.stringify(templates));
  localStorage.setItem(K.migration, JSON.stringify(migrationHistory));
  localStorage.setItem(K.journals, JSON.stringify(journals));
  localStorage.setItem(K.morningPages, JSON.stringify(morningPages));
  localStorage.setItem(K.theme, 'dark');
}

function snapshot(): Record<string, string | null> {
  return Object.fromEntries(Object.values(K).map((k) => [k, localStorage.getItem(k)]));
}

beforeEach(() => {
  localStorage.clear();
});

describe('export / import round trip', () => {
  it('exports journals, morning pages, templates, migration history and theme with version 2.0', () => {
    seedAll();
    const data = buildExportData([makeTask()], settings);
    expect(data.exportInfo.version).toBe(EXPORT_FORMAT_VERSION);
    expect(EXPORT_FORMAT_VERSION).toBe('2.0');
    expect(data.journals).toEqual(journals);
    expect(data.morningPages).toEqual(morningPages);
    expect(data.templates).toEqual(templates);
    expect(data.migrationHistory).toEqual(migrationHistory);
    expect(data.theme).toBe('dark');
    expect(data.archive).toHaveLength(1);
  });

  it('restores everything after export -> clear -> import', () => {
    seedAll();
    const before = snapshot();
    const text = JSON.stringify(buildExportData([makeTask()], settings));

    localStorage.clear();
    const result = parseImportData(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    applyImportData(result.data);

    expect(JSON.parse(localStorage.getItem(K.journals)!)).toEqual(journals);
    expect(JSON.parse(localStorage.getItem(K.morningPages)!)).toEqual(morningPages);
    expect(JSON.parse(localStorage.getItem(K.templates)!)).toEqual(templates);
    expect(JSON.parse(localStorage.getItem(K.migration)!)).toEqual(migrationHistory);
    expect(localStorage.getItem(K.theme)).toBe('dark');
    expect(JSON.parse(localStorage.getItem(K.settings)!)).toEqual(JSON.parse(before[K.settings]!));
    expect(JSON.parse(localStorage.getItem(K.tasks)!)).toEqual(JSON.parse(before[K.tasks]!));
    expect(JSON.parse(localStorage.getItem(K.archive)!)).toEqual(JSON.parse(before[K.archive]!));
  });
});

describe('backward compatibility with 1.x files', () => {
  const legacy = {
    tasks: [{ id: 't1', name: '旧タスク', date: '2026-01-01', category: 'unknown-category' }],
    settings: { ideal_daily_minutes: 300, weekday_visibility: { ...DEFAULT_SETTINGS.weekday_visibility } },
    archive: [],
    exportInfo: { exportDate: '2025-01-01T00:00:00.000Z', version: '1.1', categoriesIncluded: true, recurringTasksIncluded: true },
  };

  it('parses a 1.1 file and fills defaults', () => {
    const result = parseImportData(JSON.stringify(legacy));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const task = result.data.tasks![0];
    expect(task.completed).toBe(false);
    expect(task.actual_time).toBe(0);
    expect(task.estimated_time).toBe(0);
    expect(task.category).toBe('task');
    expect(task.is_recurring).toBe(false);
    expect(result.data.journals).toBeUndefined();
  });

  it('does not touch journals / morning pages when the file does not contain them', () => {
    seedAll();
    const result = parseImportData(JSON.stringify(legacy));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    applyImportData(result.data);
    expect(JSON.parse(localStorage.getItem(K.journals)!)).toEqual(journals);
    expect(JSON.parse(localStorage.getItem(K.morningPages)!)).toEqual(morningPages);
    expect(JSON.parse(localStorage.getItem(K.tasks)!)[0].id).toBe('t1');
  });
});

describe('parseImportData rejects invalid input', () => {
  const valid = () => ({
    tasks: [makeTask()],
    settings,
    archive: [],
  });

  const cases: Array<[string, unknown]> = [
    ['tasks is not an array', { ...valid(), tasks: { id: 'x' } }],
    ['task without id', { ...valid(), tasks: [{ name: 'no id' }] }],
    ['task without name', { ...valid(), tasks: [{ id: 'x' }] }],
    ['task with non-numeric estimated_time', { ...valid(), tasks: [makeTask({ estimated_time: 'abc' as unknown as number })] }],
    ['task that is null', { ...valid(), tasks: [null] }],
    ['task with non-string date', { ...valid(), tasks: [makeTask({ date: 123 as unknown as string })] }],
    ['archive is not an array', { ...valid(), archive: 'nope' }],
    ['settings is a string', { ...valid(), settings: 'x' }],
    ['settings.ideal_daily_minutes is a string', { ...valid(), settings: { ...settings, ideal_daily_minutes: '480' } }],
    ['settings.ideal_daily_minutes is negative', { ...valid(), settings: { ...settings, ideal_daily_minutes: -1 } }],
    ['weekday_visibility has non-boolean', { ...valid(), settings: { ...settings, weekday_visibility: { monday: 'yes' } } }],
    ['journals is not an array', { ...valid(), journals: {} }],
    ['journal entry is malformed', { ...valid(), journals: [{ date: '2026-01-05', entries: [{ id: 1 }] }] }],
    ['morningPages entry is malformed', { ...valid(), morningPages: [{ id: 'a' }] }],
    ['templates entry is malformed', { ...valid(), templates: [1] }],
    ['migrationHistory is malformed', { ...valid(), migrationHistory: { version: 1 } }],
    ['theme is unknown', { ...valid(), theme: 'neon' }],
    ['future export version', { ...valid(), exportInfo: { version: '99.0' } }],
    ['malformed export version 2abc', { ...valid(), exportInfo: { version: '2abc' } }],
    ['malformed export version 2.broken', { ...valid(), exportInfo: { version: '2.broken' } }],
    ['empty export version', { ...valid(), exportInfo: { version: '' } }],
    ['no known keys', { foo: 'bar' }],
    ['empty object', {}],
    ['array root', []],
    ['null root', null],
    ['string root', 'hello'],
  ];

  it.each(cases)('%s', (_name, payload) => {
    const result = parseImportData(JSON.stringify(payload));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.length).toBeGreaterThan(0);
  });

  it('rejects negative times (they would hide the overload warning)', () => {
    const file = JSON.stringify({ tasks: [makeTask({ estimated_time: -5 })] });
    const result = parseImportData(file);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join('\n')).toContain('tasks[0].estimated_time');

    const actual = JSON.stringify({ tasks: [makeTask({ actual_time: -1 })] });
    expect(parseImportData(actual).ok).toBe(false);
  });

  it('does not accept Object.prototype keys as a category', () => {
    for (const category of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      const file = JSON.stringify({ tasks: [{ ...makeTask(), category }] });
      const result = parseImportData(file);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.data.tasks?.[0]?.category).toBe('task');
    }
  });

  it('rejects broken JSON', () => {
    const result = parseImportData('{not json');
    expect(result.ok).toBe(false);
  });

  it('reports the offending path', () => {
    const result = parseImportData(JSON.stringify({ tasks: [makeTask(), { name: 'x' }] }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join('\n')).toContain('tasks[1].id');
  });
});

describe('applyImportData', () => {
  it('rolls back all keys when a write fails midway', () => {
    seedAll();
    const before = snapshot();
    const result = parseImportData(
      JSON.stringify({
        tasks: [makeTask({ id: 'new-1', name: '新規' })],
        settings,
        journals: [],
        morningPages: [],
        theme: 'light',
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const original = Storage.prototype.setItem;
    let writes = 0;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      writes++;
      if (writes === 4) throw new Error('QuotaExceededError');
      return original.call(this, k, v);
    });
    try {
      expect(() => applyImportData(result.data)).toThrow('QuotaExceededError');
    } finally {
      spy.mockRestore();
    }
    expect(snapshot()).toEqual(before);
  });
});

describe('applyImportData rollback resilience', () => {
  it('continues restoring remaining keys when one rollback write fails, and rethrows the original error', () => {
    seedAll();
    const before = snapshot();
    const result = parseImportData(
      JSON.stringify({ tasks: [makeTask({ id: 'new-1' })], settings, journals: [], morningPages: [], theme: 'light' }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const original = Storage.prototype.setItem;
    let writes = 0;
    let failedRollbackOnce = false;
    const original_error = new Error('QuotaExceededError');
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      writes++;
      if (writes === 4) throw original_error;
      // ロールバック中の最初の書き込みだけ失敗させる
      if (writes > 4 && !failedRollbackOnce) {
        failedRollbackOnce = true;
        throw new Error('rollback failed');
      }
      return original.call(this, k, v);
    });
    let thrown: unknown;
    try {
      applyImportData(result.data);
    } catch (e) {
      thrown = e;
    } finally {
      spy.mockRestore();
    }
    expect(thrown).toBe(original_error);
    const failed = getRollbackFailedKeys(thrown);
    expect(failed).toHaveLength(1);
    // 失敗した 1 キー以外はすべて元に戻っている
    const after = snapshot();
    for (const [key, value] of Object.entries(before)) {
      if (!failed.includes(key)) expect(after[key]).toEqual(value);
    }
  });
});

describe('importData (file flow)', () => {
  let alertSpy: ReturnType<typeof vi.fn>;
  let confirmSpy: ReturnType<typeof vi.fn>;
  let clickSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    alertSpy = vi.fn();
    confirmSpy = vi.fn(() => true);
    vi.stubGlobal('alert', alertSpy);
    vi.stubGlobal('confirm', confirmSpy);
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clickSpy.mockRestore();
  });

  const file = (content: string) => new File([content], 'data.json', { type: 'application/json' });

  async function run(content: string) {
    const onTasks = vi.fn();
    const onSettings = vi.fn();
    const render = vi.fn();
    const ok = await importData(file(content), onTasks, onSettings, render);
    return { ok, onTasks, onSettings, render };
  }

  it.each([
    ['broken JSON', '{oops'],
    ['tasks not an array', JSON.stringify({ tasks: 'x' })],
    ['task without id', JSON.stringify({ tasks: [{ name: 'a' }] })],
    ['settings with wrong type', JSON.stringify({ tasks: [makeTask()], settings: { ideal_daily_minutes: 'many' } })],
  ])('keeps existing data and shows an error: %s', async (_n, content) => {
    seedAll();
    const before = snapshot();
    const { ok, onTasks, onSettings, render } = await run(content);
    expect(ok).toBe(false);
    expect(snapshot()).toEqual(before);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(String(alertSpy.mock.calls[0][0])).toContain('既存のデータは変更していません');
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onTasks).not.toHaveBeenCalled();
    expect(onSettings).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  });

  it('does nothing when the user cancels the confirmation', async () => {
    seedAll();
    const before = snapshot();
    confirmSpy.mockReturnValue(false);
    const text = JSON.stringify(buildExportData([makeTask({ id: 'other' })], settings));
    const { ok } = await run(text);
    expect(ok).toBe(false);
    expect(snapshot()).toEqual(before);
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it('downloads a backup of the current data, then imports', async () => {
    seedAll();
    const incoming = JSON.stringify(
      buildExportData([makeTask({ id: 'incoming', name: '取り込み' })], { ...settings, ideal_daily_minutes: 240 }),
    );
    const { ok, onTasks, onSettings, render } = await run(incoming);
    expect(ok).toBe(true);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(onTasks).toHaveBeenCalledTimes(1);
    expect(onSettings).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(K.tasks)!)[0].id).toBe('incoming');
    expect(JSON.parse(localStorage.getItem(K.settings)!).ideal_daily_minutes).toBe(240);
  });

  it('aborts without touching data when the backup download fails', async () => {
    seedAll();
    const before = snapshot();
    URL.createObjectURL = vi.fn(() => {
      throw new Error('createObjectURL failed');
    });
    const incoming = JSON.stringify(buildExportData([makeTask({ id: 'incoming' })], settings));
    const { ok, onTasks } = await run(incoming);
    expect(ok).toBe(false);
    expect(snapshot()).toEqual(before);
    expect(onTasks).not.toHaveBeenCalled();
    const message = String(alertSpy.mock.calls[0][0]);
    expect(message).toContain('バックアップのダウンロードに失敗');
    expect(message).toContain('既存のデータは変更していません');
  });

  it('reports a rolled-back state when applying fails but rollback succeeds', async () => {
    seedAll();
    const before = snapshot();
    const original = Storage.prototype.setItem;
    let writes = 0;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      writes++;
      if (writes === 2) throw new Error('QuotaExceededError');
      return original.call(this, k, v);
    });
    const incoming = JSON.stringify(buildExportData([makeTask({ id: 'incoming' })], settings));
    let result: Awaited<ReturnType<typeof run>>;
    try {
      result = await run(incoming);
    } finally {
      spy.mockRestore();
    }
    expect(result.ok).toBe(false);
    expect(snapshot()).toEqual(before);
    const message = String(alertSpy.mock.calls[0][0]);
    expect(message).toContain('書き込み前の状態に戻しました');
    expect(message).not.toContain('既存のデータは変更していません');
    expect(result.onTasks).not.toHaveBeenCalled();
  });

  it('warns that data may be inconsistent when the rollback itself fails', async () => {
    seedAll();
    const original = Storage.prototype.setItem;
    let writes = 0;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      writes++;
      if (writes >= 2) throw new Error('storage broken');
      return original.call(this, k, v);
    });
    const incoming = JSON.stringify(buildExportData([makeTask({ id: 'incoming' })], settings));
    let result: Awaited<ReturnType<typeof run>>;
    try {
      result = await run(incoming);
    } finally {
      spy.mockRestore();
    }
    expect(result.ok).toBe(false);
    const message = String(alertSpy.mock.calls[0][0]);
    expect(message).toContain('元に戻せませんでした');
    expect(message).toContain('バックアップファイルから復元');
  });
});
