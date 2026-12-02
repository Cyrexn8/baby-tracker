import type { z } from 'zod'
import { BACKUP_TABLES, type BackupTable } from '../backup/backup'
import {
  childSchema,
  diaperSchema,
  feedingSchema,
  foodSchema,
  foodTrialSchema,
  measurementSchema,
  milestoneSchema,
  reminderCompletionSchema,
  reminderSchema,
  sleepSessionSchema,
  storedFileSchema,
} from '../validation/schemas'

/**
 * Соответствие локальных таблиц и таблиц на сервере: локальные имена —
 * в camelCase, серверные — в snake_case.
 */

/** Таблица с записями, которые синхронизируются (всё, кроме настроек устройства). */
export type SyncTable = BackupTable

/** Таблица записей на сервере (public schema, см. supabase/schema.sql). */
export type ServerTable =
  | 'children'
  | 'sleep_sessions'
  | 'feedings'
  | 'diapers'
  | 'measurements'
  | 'milestones'
  | 'foods'
  | 'food_trials'
  | 'files'
  | 'reminders'
  | 'reminder_completions'

/** Локальное имя таблицы → имя таблицы на сервере. */
export const SERVER_TABLE: Record<SyncTable, ServerTable> = {
  children: 'children',
  sleepSessions: 'sleep_sessions',
  feedings: 'feedings',
  diapers: 'diapers',
  measurements: 'measurements',
  milestones: 'milestones',
  foods: 'foods',
  foodTrials: 'food_trials',
  reminders: 'reminders',
  reminderCompletions: 'reminder_completions',
  files: 'files',
}

/** Схема проверки записей таблицы (в «живом» виде, с датами как Date). */
export const ROW_SCHEMA: Record<SyncTable, z.ZodType> = {
  children: childSchema,
  sleepSessions: sleepSessionSchema,
  feedings: feedingSchema,
  diapers: diaperSchema,
  measurements: measurementSchema,
  milestones: milestoneSchema,
  foods: foodSchema,
  foodTrials: foodTrialSchema,
  reminders: reminderSchema,
  reminderCompletions: reminderCompletionSchema,
  files: storedFileSchema,
}

/** Приватный bucket хранилища, куда складываются байты фотографий. */
export const STORAGE_BUCKET = 'photos'

/** Порядок приёмки: файлы первыми (за ними идут байты из Storage), дети — сразу за ними. */
export const PULL_ORDER: readonly SyncTable[] = [
  'files',
  'children',
  ...BACKUP_TABLES.filter((table) => table !== 'files' && table !== 'children'),
]

/** Порядок отправки: дети первыми, файлы следом (метаданные после байтов). */
export const PUSH_ORDER: readonly SyncTable[] = [
  'children',
  'files',
  ...BACKUP_TABLES.filter((table) => table !== 'children' && table !== 'files'),
]
