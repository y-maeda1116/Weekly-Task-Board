import type { Task, Theme } from '../types';
import type { Settings, MigrationHistory } from '../types/storage';
import { StorageKeys, DEFAULT_SETTINGS } from '../types/storage';
import type { DayJournal } from '../types/journal';
import {
  saveTasksToStorage,
  loadArchivedTasksFromStorage,
  saveArchivedTasksToStorage,
  loadTasksFromStorage,
  loadSettings,
  saveSettings,
  loadTemplates,
  saveTemplates,
  loadJournals,
  saveJournals,
} from '../app/storage';
import { getMigrationHistory } from '../app/migration';
import { validateCategory } from '../utils/validation';
import { formatDate } from '../utils/date';
import { updateThemeButton } from './ThemeManager';
import {
  invalidateTasksCache,
  invalidateArchivedCache,
  invalidateTemplatesCache,
} from './TaskOperations';

/** エクスポートファイルの形式バージョン。2.0 でジャーナル等を追加。1.x のファイルも読み込める */
export const EXPORT_FORMAT_VERSION = '2.0';
const SUPPORTED_MAJOR_VERSION = 2;

const MORNING_PAGES_KEY = 'weekly-task-board.morning-pages';
const THEME_KEY = 'theme';

export interface MorningPageData {
  id: string;
  date: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExportData {
  tasks: Task[];
  settings: Settings;
  archive: Task[];
  journals?: DayJournal[];
  morningPages?: MorningPageData[];
  templates?: unknown[];
  migrationHistory?: MigrationHistory;
  theme?: Theme;
  exportInfo: {
    exportDate: string;
    version: string;
    categoriesIncluded: boolean;
    recurringTasksIncluded: boolean;
    journalsIncluded?: boolean;
    morningPagesIncluded?: boolean;
    templatesIncluded?: boolean;
  };
}

/** 検証・正規化済みのインポートデータ。ファイルに含まれていなかった項目は undefined（既存データを変更しない） */
export interface ParsedImport {
  tasks?: Task[];
  settings?: Settings;
  archive?: Task[];
  journals?: DayJournal[];
  morningPages?: MorningPageData[];
  templates?: unknown[];
  migrationHistory?: MigrationHistory;
  theme?: Theme;
}

export type ParseResult =
  | { ok: true; data: ParsedImport }
  | { ok: false; errors: string[] };

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

function loadMorningPages(): MorningPageData[] {
  try {
    const raw = localStorage.getItem(MORNING_PAGES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function buildExportData(tasks: Task[], settings: Settings): ExportData {
  const theme = localStorage.getItem(THEME_KEY);
  return {
    tasks,
    settings,
    archive: loadArchivedTasksFromStorage(),
    journals: loadJournals() as DayJournal[],
    morningPages: loadMorningPages(),
    templates: loadTemplates(),
    migrationHistory: getMigrationHistory(),
    ...(theme === 'light' || theme === 'dark' ? { theme } : {}),
    exportInfo: {
      exportDate: new Date().toISOString(),
      version: EXPORT_FORMAT_VERSION,
      categoriesIncluded: true,
      recurringTasksIncluded: true,
      journalsIncluded: true,
      morningPagesIncluded: true,
      templatesIncluded: true,
    },
  };
}

function downloadJson(data: ExportData, filename: string): void {
  const dataStr = JSON.stringify(data, null, 2);
  const blob = new Blob([dataStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportData(tasks: Task[], settings: Settings): void {
  downloadJson(buildExportData(tasks, settings), `weekly-task-board-data-${formatDate(new Date())}.json`);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

function isNonNegativeNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

function isStringOrNull(v: unknown): v is string | null {
  return v === null || typeof v === 'string';
}

function normalizeTask(raw: unknown, path: string, errors: string[]): Task | null {
  if (!isObj(raw)) {
    errors.push(`${path}: オブジェクトではありません`);
    return null;
  }
  const before = errors.length;
  if (!isNonEmptyString(raw.id)) errors.push(`${path}.id: 文字列が必要です`);
  if (!isNonEmptyString(raw.name)) errors.push(`${path}.name: 文字列が必要です`);
  // 負の時間を通すと、日別合計が減って過負荷の警告が消えるため、0 以上に限る
  if (raw.estimated_time !== undefined && !isNonNegativeNumber(raw.estimated_time)) {
    errors.push(`${path}.estimated_time: 0 以上の数値が必要です`);
  }
  if (raw.actual_time !== undefined && !isNonNegativeNumber(raw.actual_time)) {
    errors.push(`${path}.actual_time: 0 以上の数値が必要です`);
  }
  if (raw.completed !== undefined && typeof raw.completed !== 'boolean') {
    errors.push(`${path}.completed: 真偽値が必要です`);
  }
  for (const key of ['date', 'assigned_date', 'due_date', 'recurrence_end_date'] as const) {
    if (raw[key] !== undefined && !isStringOrNull(raw[key])) {
      errors.push(`${path}.${key}: 文字列または null が必要です`);
    }
  }
  if (raw.details !== undefined && typeof raw.details !== 'string') {
    errors.push(`${path}.details: 文字列が必要です`);
  }
  if (errors.length > before) return null;

  const isRecurring = raw.is_recurring === true;
  return {
    ...(raw as unknown as Task),
    estimated_time: (raw.estimated_time as number | undefined) ?? 0,
    actual_time: (raw.actual_time as number | undefined) ?? 0,
    completed: raw.completed === true,
    category: validateCategory(raw.category as string | undefined),
    is_recurring: isRecurring,
    recurrence_pattern: isRecurring ? ((raw.recurrence_pattern as Task['recurrence_pattern']) || null) : null,
    recurrence_end_date: isRecurring ? ((raw.recurrence_end_date as string | null | undefined) || null) : null,
  };
}

function normalizeTaskList(raw: unknown, path: string, errors: string[]): Task[] | undefined {
  if (!Array.isArray(raw)) {
    errors.push(`${path}: 配列が必要です`);
    return undefined;
  }
  const result: Task[] = [];
  raw.forEach((item, i) => {
    const task = normalizeTask(item, `${path}[${i}]`, errors);
    if (task) result.push(task);
  });
  return result;
}

function normalizeSettings(raw: unknown, errors: string[]): Settings | undefined {
  if (!isObj(raw)) {
    errors.push('settings: オブジェクトが必要です');
    return undefined;
  }
  const before = errors.length;
  const minutes = raw.ideal_daily_minutes;
  if (!(typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0)) {
    errors.push('settings.ideal_daily_minutes: 正の数値が必要です');
  }
  let visibility = DEFAULT_SETTINGS.weekday_visibility;
  if (raw.weekday_visibility !== undefined) {
    if (!isObj(raw.weekday_visibility)) {
      errors.push('settings.weekday_visibility: オブジェクトが必要です');
    } else {
      const v = raw.weekday_visibility;
      for (const day of Object.keys(DEFAULT_SETTINGS.weekday_visibility)) {
        if (v[day] !== undefined && typeof v[day] !== 'boolean') {
          errors.push(`settings.weekday_visibility.${day}: 真偽値が必要です`);
        }
      }
      visibility = { ...DEFAULT_SETTINGS.weekday_visibility, ...(v as Partial<Settings['weekday_visibility']>) };
    }
  }
  if (raw.morningPageEnabled !== undefined && typeof raw.morningPageEnabled !== 'boolean') {
    errors.push('settings.morningPageEnabled: 真偽値が必要です');
  }
  if (errors.length > before) return undefined;
  return { ...(raw as unknown as Settings), weekday_visibility: visibility };
}

function validateJournals(raw: unknown, errors: string[]): DayJournal[] | undefined {
  if (!Array.isArray(raw)) {
    errors.push('journals: 配列が必要です');
    return undefined;
  }
  const before = errors.length;
  raw.forEach((day, i) => {
    const p = `journals[${i}]`;
    if (!isObj(day) || !isNonEmptyString(day.date) || !Array.isArray(day.entries)) {
      errors.push(`${p}: date（文字列）と entries（配列）が必要です`);
      return;
    }
    day.entries.forEach((entry: unknown, j: number) => {
      const ep = `${p}.entries[${j}]`;
      if (
        !isObj(entry) ||
        !isNonEmptyString(entry.id) ||
        typeof entry.taskId !== 'string' ||
        typeof entry.taskName !== 'string' ||
        !isNonEmptyString(entry.startedAt) ||
        !isStringOrNull(entry.completedAt) ||
        typeof entry.journal !== 'string' ||
        typeof entry.nextStep !== 'string'
      ) {
        errors.push(`${ep}: ジャーナルの形式が不正です`);
      }
    });
  });
  return errors.length > before ? undefined : (raw as DayJournal[]);
}

function validateMorningPages(raw: unknown, errors: string[]): MorningPageData[] | undefined {
  if (!Array.isArray(raw)) {
    errors.push('morningPages: 配列が必要です');
    return undefined;
  }
  const before = errors.length;
  raw.forEach((page, i) => {
    if (
      !isObj(page) ||
      !isNonEmptyString(page.id) ||
      !isNonEmptyString(page.date) ||
      typeof page.content !== 'string' ||
      typeof page.createdAt !== 'string' ||
      typeof page.updatedAt !== 'string'
    ) {
      errors.push(`morningPages[${i}]: モーニングページの形式が不正です`);
    }
  });
  return errors.length > before ? undefined : (raw as MorningPageData[]);
}

function validateTemplates(raw: unknown, errors: string[]): unknown[] | undefined {
  if (!Array.isArray(raw)) {
    errors.push('templates: 配列が必要です');
    return undefined;
  }
  const before = errors.length;
  raw.forEach((t, i) => {
    if (!isObj(t) || !isNonEmptyString(t.id) || !isNonEmptyString(t.name)) {
      errors.push(`templates[${i}]: id と name（文字列）が必要です`);
    }
  });
  return errors.length > before ? undefined : raw;
}

function validateMigrationHistory(raw: unknown, errors: string[]): MigrationHistory | undefined {
  if (
    !isObj(raw) ||
    typeof raw.version !== 'string' ||
    !isStringOrNull(raw.lastMigrationDate ?? null) ||
    !Array.isArray(raw.migrations)
  ) {
    errors.push('migrationHistory: version（文字列）と migrations（配列）が必要です');
    return undefined;
  }
  return raw as unknown as MigrationHistory;
}

/**
 * エクスポート JSON を検証・正規化する。1 件でも不正があれば ok:false とエラー一覧を返し、
 * 呼び出し側は何も書き込まない。1.x 形式（tasks / settings / archive のみ）も受け付ける。
 */
export function parseImportData(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['JSON として読み込めません'] };
  }
  if (!isObj(raw)) {
    return { ok: false, errors: ['ファイルの内容がオブジェクトではありません'] };
  }

  const errors: string[] = [];

  if (raw.exportInfo !== undefined) {
    const version = isObj(raw.exportInfo) ? raw.exportInfo.version : undefined;
    if (typeof version === 'string') {
      // '2abc' のような途中まで数字の文字列を受け付けないよう、全体が数字とドットだけの形式か確認する
      if (!/^\d+(\.\d+)*$/.test(version)) {
        errors.push(`exportInfo.version: 形式が正しくありません（${version}）`);
      } else if (Number(version.split('.')[0]) > SUPPORTED_MAJOR_VERSION) {
        errors.push(`exportInfo.version: 未対応の新しい形式です（${version}）。アプリを更新してください`);
      }
    }
  }

  const data: ParsedImport = {};
  if (raw.tasks !== undefined) data.tasks = normalizeTaskList(raw.tasks, 'tasks', errors);
  if (raw.settings !== undefined) data.settings = normalizeSettings(raw.settings, errors);
  if (raw.archive !== undefined) data.archive = normalizeTaskList(raw.archive, 'archive', errors);
  if (raw.journals !== undefined) data.journals = validateJournals(raw.journals, errors);
  if (raw.morningPages !== undefined) data.morningPages = validateMorningPages(raw.morningPages, errors);
  if (raw.templates !== undefined) data.templates = validateTemplates(raw.templates, errors);
  if (raw.migrationHistory !== undefined) {
    data.migrationHistory = validateMigrationHistory(raw.migrationHistory, errors);
  }
  if (raw.theme !== undefined) {
    if (raw.theme === 'light' || raw.theme === 'dark') data.theme = raw.theme;
    else errors.push('theme: light または dark が必要です');
  }

  if (errors.length > 0) return { ok: false, errors };

  if (Object.values(data).every((v) => v === undefined)) {
    return { ok: false, errors: ['インポートできるデータ（tasks / settings / archive など）が含まれていません'] };
  }
  return { ok: true, data };
}

// ---------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------

const MANAGED_STORAGE_KEYS = [
  StorageKeys.TASKS,
  StorageKeys.SETTINGS,
  StorageKeys.ARCHIVE,
  StorageKeys.TEMPLATES,
  StorageKeys.MIGRATION_HISTORY,
  'weekly-task-board.journals',
  MORNING_PAGES_KEY,
  THEME_KEY,
];

/** ロールバック中に元へ戻せなかったキー（例外オブジェクトごとに記録する） */
const rollbackFailures = new WeakMap<object, string[]>();

/** applyImportData が投げた例外について、ロールバックで元に戻せなかったキーの一覧を返す */
export function getRollbackFailedKeys(error: unknown): string[] {
  return typeof error === 'object' && error !== null ? (rollbackFailures.get(error) ?? []) : [];
}

/**
 * 検証済みデータを localStorage に書き込む。途中で失敗（容量超過など）した場合は
 * 書き込み前の値へ戻してから元の例外を再送出する。ロールバックはキーごとに行い、
 * 1 件の復元に失敗しても残りの復元を続ける（失敗したキーは getRollbackFailedKeys で取得できる）。
 */
export function applyImportData(data: ParsedImport): void {
  const snapshot = new Map<string, string | null>(
    MANAGED_STORAGE_KEYS.map((k) => [k, localStorage.getItem(k)]),
  );
  const setRaw = (key: string, value: unknown): void => {
    localStorage.setItem(key, JSON.stringify(value));
  };
  try {
    if (data.tasks) saveTasksToStorage(data.tasks);
    if (data.settings) saveSettings(data.settings);
    if (data.archive) saveArchivedTasksToStorage(data.archive);
    if (data.journals) saveJournals(data.journals);
    if (data.morningPages) setRaw(MORNING_PAGES_KEY, data.morningPages);
    if (data.templates) saveTemplates(data.templates);
    if (data.migrationHistory) setRaw(StorageKeys.MIGRATION_HISTORY, data.migrationHistory);
    if (data.theme) localStorage.setItem(THEME_KEY, data.theme);
  } catch (error) {
    const failedKeys: string[] = [];
    for (const [key, value] of snapshot) {
      try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      } catch {
        failedKeys.push(key);
      }
    }
    if (failedKeys.length > 0 && typeof error === 'object' && error !== null) {
      rollbackFailures.set(error, failedKeys);
    }
    throw error;
  }
}

function describeImport(data: ParsedImport): string {
  const lines: string[] = [];
  if (data.tasks) lines.push(`・タスク ${data.tasks.length} 件`);
  if (data.archive) lines.push(`・アーカイブ ${data.archive.length} 件`);
  if (data.settings) lines.push('・設定');
  if (data.journals) lines.push(`・ジャーナル ${data.journals.length} 日分`);
  if (data.morningPages) lines.push(`・モーニングページ ${data.morningPages.length} 件`);
  if (data.templates) lines.push(`・テンプレート ${data.templates.length} 件`);
  if (data.migrationHistory) lines.push('・マイグレーション履歴');
  if (data.theme) lines.push('・テーマ');
  return lines.join('\n');
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('ファイルを読み込めませんでした'));
    reader.readAsText(file);
  });
}

/**
 * ファイルをインポートする。検証に失敗したら何も書き込まずにエラーを表示する。
 * 成功時は上書き前に確認ダイアログを出し、現在のデータをバックアップとして自動ダウンロードする。
 * @returns 実際にインポートしたかどうか
 */
export async function importData(
  file: File,
  onTasksUpdate: (tasks: Task[]) => void,
  onSettingsUpdate: (settings: Settings) => void,
  renderWeek: () => void,
): Promise<boolean> {
  let text: string;
  try {
    text = await readFileAsText(file);
  } catch (error) {
    alert('ファイルの読み込みに失敗しました: ' + (error as Error).message);
    return false;
  }

  const result = parseImportData(text);
  if (!result.ok) {
    const shown = result.errors.slice(0, 5).join('\n');
    const more = result.errors.length > 5 ? `\n…ほか ${result.errors.length - 5} 件` : '';
    alert(`インポートできませんでした。既存のデータは変更していません。\n\n${shown}${more}`);
    return false;
  }

  const { data } = result;
  const confirmed = confirm(
    `次の内容で現在のデータを上書きします。\n\n${describeImport(data)}\n\n` +
      '上書き前に、現在のデータをバックアップファイルとしてダウンロードします。続行しますか？',
  );
  if (!confirmed) return false;

  // バックアップのダウンロードに失敗した場合は、データに触れずに中止する
  try {
    const currentSettings = loadSettings();
    downloadJson(
      buildExportData(loadTasksFromStorage(), currentSettings),
      `weekly-task-board-backup-before-import-${formatDate(new Date())}.json`,
    );
  } catch (error) {
    alert(
      'バックアップのダウンロードに失敗したため、インポートを中止しました。既存のデータは変更していません: ' +
        (error as Error).message,
    );
    return false;
  }

  try {
    applyImportData(data);
  } catch (error) {
    // 書き込みの途中で失敗した可能性があるため、メモリ上のキャッシュも破棄して保存内容に合わせる
    invalidateTasksCache();
    invalidateArchivedCache();
    invalidateTemplatesCache();
    const failedKeys = getRollbackFailedKeys(error);
    const state =
      failedKeys.length === 0
        ? '書き込み前の状態に戻しました。'
        : `一部のデータ（${failedKeys.join(', ')}）を元に戻せませんでした。直前にダウンロードしたバックアップファイルから復元してください。`;
    alert(`インポート中にエラーが発生しました。${state}\n詳細: ` + (error as Error).message);
    return false;
  }

  invalidateTasksCache();
  invalidateArchivedCache();
  invalidateTemplatesCache();

  if (data.tasks) onTasksUpdate(data.tasks);
  if (data.settings) {
    onSettingsUpdate(data.settings);
    const input = document.getElementById('ideal-daily-minutes') as HTMLInputElement | null;
    if (input) input.value = String(data.settings.ideal_daily_minutes);
  }
  if (data.theme) {
    document.documentElement.setAttribute('data-theme', data.theme);
    updateThemeButton(data.theme);
  }

  renderWeek();
  alert('データのインポートが完了しました。');
  return true;
}
