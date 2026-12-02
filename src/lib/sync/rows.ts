import type { BaseEntity } from '../db/schema'
import { reviveDates } from '../backup/backup'
import { SyncError } from '../supabase/errors'
import { ROW_SCHEMA, type SyncTable } from './tables'

/**
 * Перевод записей между локальным видом и строками серверных таблиц.
 *
 * На сервере (supabase/schema.sql) ключи в snake_case, даты — строки ISO,
 * плюс служебные `family_id` и `modified_at`. Даты вида ГГГГ-ММ-ДД
 * (`birthDate`, `measuredOn`, `date`) — обычные строки, они не меняются.
 * Байты фотографий (`files.data`) через таблицу не ходят — они лежат в Storage.
 */

/** Строка серверной таблицы: служебные поля плюс остальное — как получится. */
export type ServerRow = { id: string; family_id: string; modified_at: string } & Record<string, unknown>

function camelToSnake(key: string): string {
  return key.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`)
}

function snakeToCamel(key: string): string {
  return key.replace(/_([a-z])/g, (_, char: string) => char.toUpperCase())
}

/** Локальная запись → строка сервера. У `files` байты (`data`) не передаются. */
export function toServerRow<T extends BaseEntity>(table: SyncTable, row: T, familyId: string): ServerRow {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) {
    // Байты фотографии едут в Storage отдельным запросом, а не в строке таблицы.
    if (table === 'files' && key === 'data') continue
    if (key === 'rule' && value !== null && typeof value === 'object') {
      // Правило напоминания — вложенный объект: ключи не переводим,
      // даты внутри (`at`, `from`, `to`) превращаем так же, как верхний уровень.
      const rule: Record<string, unknown> = {}
      for (const [nestedKey, nestedValue] of Object.entries(value)) {
        rule[nestedKey] = nestedValue instanceof Date ? nestedValue.toISOString() : nestedValue
      }
      result.rule = rule
      continue
    }
    result[camelToSnake(key)] = value instanceof Date ? value.toISOString() : value
  }
  // modified_at сервер всё равно перезапишет триггером keep_newest; отправляем
  // updatedAt как ближайшее к нему время изменения.
  return { ...result, family_id: familyId, modified_at: row.updatedAt.toISOString() } as ServerRow
}

/** Строка сервера → локальная запись: только преобразование, без проверки. У `files` возвращается запись без `data`. */
export function fromServerRow<T extends BaseEntity>(table: SyncTable, serverRow: ServerRow): T {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(serverRow)) {
    if (key === 'family_id' || key === 'modified_at') continue
    const camelKey = snakeToCamel(key)
    if (camelKey === 'rule' && value !== null && typeof value === 'object') {
      const rule: Record<string, unknown> = {}
      for (const [nestedKey, nestedValue] of Object.entries(value)) {
        rule[nestedKey] = reviveDates(nestedKey, nestedValue)
      }
      result.rule = rule
      continue
    }
    result[camelKey] = reviveDates(camelKey, value)
  }
  // На сервере этой колонки нет: байты приходят из Storage отдельным запросом.
  if (table === 'files') delete result.data
  return result as T
}

/** Проверяет запись схемой таблицы. Бросает SyncError (kind 'rejected'), если запись не соответствует. */
export function validateRow<T extends BaseEntity>(table: SyncTable, row: T): T {
  const result = ROW_SCHEMA[table].safeParse(row)
  if (!result.success) {
    const issue = result.error.issues[0]
    const where = issue && issue.path.length > 0 ? issue.path.join('.') : 'запись'
    const why = issue?.message ?? 'неизвестная ошибка'
    throw new SyncError(`Запись таблицы «${table}» не прошла проверку: ${where}: ${why}`, 'rejected')
  }
  return row
}
