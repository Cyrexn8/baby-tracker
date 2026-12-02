import { db } from '../db/db'

/**
 * Состояние синхронизации этого устройства. Хранится в таблице `syncState`
 * по одной записи на ключ. Настройки устройства это не заменяет: здесь только
 * то, что нужно движку синхронизации.
 */
export interface SyncState {
  /** Семья, к которой привязано устройство. `null` — ещё не привязано. */
  familyId: string | null
  /** Момент (мс, время устройства): записи с `updatedAt` раньше уже отправлены. `null` — не отправлено всё, что есть локально. */
  lastPushAt: number | null
  /** Серверное время (ISO): изменения до него уже приняты. `null` — ещё ничего не принято. */
  pullCursor: string | null
  /** Когда синхронизация в последний раз прошла без ошибок (мс, время устройства). */
  lastSyncedAt: number | null
}

const DEFAULTS: SyncState = {
  familyId: null,
  lastPushAt: null,
  pullCursor: null,
  lastSyncedAt: null,
}

const KEYS = Object.keys(DEFAULTS) as (keyof SyncState)[]

async function get(): Promise<SyncState> {
  const rows = await db.syncState.toArray()
  const stored = new Map(rows.map((row) => [row.key, row.value]))
  const result: Record<string, unknown> = { ...DEFAULTS }
  for (const key of KEYS) {
    const value = stored.get(key)
    if (value !== undefined) result[key] = value
  }
  return result as unknown as SyncState
}

async function set(patch: Partial<SyncState>): Promise<void> {
  await db.syncState.bulkPut(
    Object.entries(patch).map(([key, value]) => ({ key, value })),
  )
}

/** Полный сброс: устройство отвязано от семьи, курсоры забыты. */
async function reset(): Promise<void> {
  await db.syncState.clear()
}

export const syncStateRepository = { DEFAULTS, get, set, reset }
