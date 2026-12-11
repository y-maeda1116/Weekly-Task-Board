/**
 * Validation utility functions
 */

import { TaskCategory } from '../types';
import { TASK_CATEGORIES } from '../constants/taskCategories';

const CATEGORY_VALUES: readonly string[] = Object.values(TaskCategory);

/**
 * Validate and normalize category value
 * @param category - The category to validate
 * @returns Valid category key
 */
export function validateCategory(category: string | TaskCategory | undefined): TaskCategory {
  // TASK_CATEGORIES[category] で判定すると、"constructor" や "toString" のような
  // Object.prototype のキーも真になって通ってしまうため、カテゴリの値そのものと比べる
  if (category && CATEGORY_VALUES.includes(category)) {
    return category as TaskCategory;
  }
  return TaskCategory.TASK;
}

/**
 * Get category information by category key
 * @param categoryKey - The category key
 * @returns Category information with name, color, and bgColor
 */
export function getCategoryInfo(categoryKey: TaskCategory | string) {
  return TASK_CATEGORIES[categoryKey as TaskCategory] || TASK_CATEGORIES[TaskCategory.TASK];
}
