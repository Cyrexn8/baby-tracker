import { db } from '../db/db'
import { now } from '../clock'
import { BACKUP_TABLES, reviveDates } from '../backup/backup'
import type { BaseEntity, StoredFile } from '../db/schema'
import { childProfiles } from '../repositories/children'
import { settingsRepository } from '../repositories/settings'
import { syncStateRepository, type SyncState } from '../repositories/syncState'
import { SyncError, type SyncBackend } from '../supabase/errors'
import { PULL_ORDER, SERVER_TABLE, type SyncTable } from './tables'
import { fromServerRow, validateRow, type ServerRow } from './rows'
import type { SyncFamily, SyncSnapshot } from './engine'

/**
 * Привязка устройства к семье: выполняется после входа и при старте с сессией.
 * Здесь же — замена данных устройства данными семьи (единственное место,
 * где записи удаляются физически) и подсчёт несохранённых записей.
 */

/** Время прошлой успешной синхронизации — для строки статуса до новой синхронизации. */
function lastSyncedAtOf(state: SyncState): Date | null {
  return state.lastSyncedAt === null ? null : new Date(state.lastSyncedAt)
}

/** Что движок даёт привязке: доступ к серверу, снимку и запуску синхронизации. */
export interface BindingDeps {
  backend: SyncBackend
  fetchFamily(): Promise<SyncFamily | null>
  getSnapshot(): SyncSnapshot
  update(patch: Partial<SyncSnapshot>): void
  syncNow(): Promise<void>
}

/** Число записей, изменённых после lastPushAt и ещё не отправленных. `lastPushAt` null — все. */
export async function countPendingRows(lastPushAt: number | null, upper: Date = now()): Promise<number> {
  let total = 0
  for (const table of BACKUP_TABLES) {
    const rows = (await db.table(table).toArray()) as BaseEntity[]
    for (const row of rows) {
      const changedAt = row.updatedAt.getTime()
      if (changedAt <= upper.getTime() && (lastPushAt === null || changedAt >= lastPushAt)) total += 1
    }
  }
  return total
}

export interface PullResult {
  /** Строки по таблицам в порядке PULL_ORDER. */
  pulled: Map<SyncTable, ServerRow[]>
  /** Скачанные байты фотографий: id файла → байты. */
  downloads: Map<string, ArrayBuffer>
  /** Максимум modified_at по всем полученным строкам; строк не было — null. */
  maxModified: string | null
}

/**
 * Читает с сервера все таблицы и скачивает байты фотографий, которых нет
 * локально или которые новее локальных. `localFiles` — текущие локальные файлы;
 * при замене данных устройства передают пустой список — скачивается всё.
 * Ошибка скачивания уходит наружу: в этот раз применить строки нельзя.
 */
export async function pullFromServer(
  backend: SyncBackend,
  familyId: string,
  since: string | null,
  localFiles: StoredFile[],
): Promise<PullResult> {
  const pulled = new Map<SyncTable, ServerRow[]>()
  for (const table of PULL_ORDER) {
    pulled.set(table, await backend.pullRows(SERVER_TABLE[table], since))
  }

  const localById = new Map(localFiles.map((file) => [file.id, file]))
  const downloads = new Map<string, ArrayBuffer>()
  for (const row of pulled.get('files') ?? []) {
    const local = localById.get(row.id)
    const revived = reviveDates('at', row.updated_at)
    const incomingTime = revived instanceof Date ? revived.getTime() : Number.NaN
    if (local === undefined || local.updatedAt.getTime() < incomingTime) {
      const blob = await backend.downloadFile(`${familyId}/${row.id}`)
      downloads.set(row.id, await blob.arrayBuffer())
    }
  }

  let maxModified: string | null = null
  for (const rows of pulled.values()) {
    for (const row of rows) {
      const modified = row.modified_at
      if (typeof modified === 'string' && (maxModified === null || modified > maxModified)) maxModified = modified
    }
  }
  return { pulled, downloads, maxModified }
}

/** Привязка устройства (после входа и при старте с сессией) — правила из задания. */
export async function bindDevice(deps: BindingDeps): Promise<void> {
  const { backend, fetchFamily, update, syncNow } = deps

  let family: SyncFamily | null
  try {
    family = await fetchFamily()
  } catch (error) {
    // Сети нет — не блокируем: с локальной привязкой синхронизация сама уйдёт
    // в «pending», а без неё делать нечего.
    if (error instanceof SyncError && error.kind === 'network') {
      const state = await syncStateRepository.get()
      update({ lastSyncedAt: lastSyncedAtOf(state) })
      if (state.familyId !== null) {
        // Привязка есть: синхронизация попробует пройти и сама уйдёт в «pending».
        await syncNow()
      } else {
        update({ status: 'pending' })
      }
      return
    }
    throw error
  }

  if (family === null) {
    update({ family: null, decision: null, status: 'noFamily' })
    return
  }
  update({ family })

  const state = await syncStateRepository.get()
  if (state.familyId === family.id) {
    update({ decision: null, lastSyncedAt: lastSyncedAtOf(state) })
    await syncNow()
    return
  }

  if (state.familyId !== null) {
    // Устройство привязано к другой семье — нужно решение пользователя.
    update({
      decision: {
        kind: 'otherFamily',
        familyName: family.name,
        unsyncedCount: await countPendingRows(state.lastPushAt),
      },
      status: 'needsDecision',
    })
    return
  }

  // Новое устройство без своих детей: скачиваем всё. Локальные записи не
  // отправляем — на новом устройстве в базе только сид каталога продуктов.
  const localChildren = await childProfiles.list()
  if (localChildren.length === 0) {
    await syncStateRepository.set({ familyId: family.id, lastPushAt: now().getTime(), pullCursor: null })
    await syncNow()
    return
  }

  // Семья на сервере пуста: дети этого устройства уедут в неё.
  const serverChildren = (await backend.pullRows('children', null)).filter((row) => row.deleted_at === null)
  if (serverChildren.length === 0) {
    await syncStateRepository.set({ familyId: family.id, lastPushAt: null, pullCursor: null })
    await syncNow()
    return
  }

  // У устройства и у семьи уже есть дети — нужно решение человека.
  update({
    decision: { kind: 'localVsServer', serverChildren: serverChildren.map((row) => String(row.name)) },
    status: 'needsDecision',
  })
}

/**
 * Стирает данные устройства: все записи, настройки и привязку к семье.
 * Сервер не трогается: при входе в тот же аккаунт данные скачаются обратно.
 * Пропадают безвозвратно только изменения, не отправленные на сервер.
 */
export async function wipeLocalData(): Promise<void> {
  await db.transaction(
    'rw',
    [...BACKUP_TABLES.map((table) => db.table(table)), db.settings, db.syncState],
    async () => {
      for (const table of BACKUP_TABLES) {
        await db.table(table).clear()
      }
      // Заводское состояние: тема system, онбординг покажется заново, ребёнок не выбран.
      await settingsRepository.reset()
      // Устройство отвязано: при входе привязка и скачивание пройдут с нуля.
      await syncStateRepository.reset()
    },
  )
}

/**
 * Заменяет данные устройства данными семьи: скачивает всё, и только потом
 * одной транзакцией стирает локальные записи и кладёт семейные. Ошибка при
 * скачивании — ничего не стирается, ошибка уходит наружу.
 */
export async function replaceWithFamilyData(deps: BindingDeps, familyId: string): Promise<void> {
  const { backend } = deps

  const { pulled, downloads, maxModified } = await pullFromServer(backend, familyId, null, [])

  await db.transaction(
    'rw',
    [...BACKUP_TABLES.map((table) => db.table(table)), db.settings, db.syncState],
    async () => {
      for (const table of BACKUP_TABLES) {
        await db.table(table).clear()
      }
      for (const table of PULL_ORDER) {
        for (const serverRow of pulled.get(table) ?? []) {
          let row
          try {
            const restored = fromServerRow(table, serverRow)
            // Байты прикладываются до проверки: схема файла требует data.
            const candidate =
              table === 'files'
                ? ({ ...(restored as StoredFile), data: downloads.get(restored.id) } as StoredFile)
                : restored
            row = validateRow(table, candidate)
          } catch (error) {
            console.error(error)
            continue
          }
          await db.table(table).put(row)
        }
      }
      await settingsRepository.setMany({ activeChildId: null, onboardingDone: true })
      await syncStateRepository.set({ familyId, lastPushAt: now().getTime(), pullCursor: maxModified })
    },
  )
}
