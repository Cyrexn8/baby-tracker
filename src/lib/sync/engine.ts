import { db } from '../db/db'
import { now } from '../clock'
import { BACKUP_TABLES, reviveDates } from '../backup/backup'
import type { BaseEntity, StoredFile } from '../db/schema'
import { settingsRepository } from '../repositories/settings'
import { syncStateRepository } from '../repositories/syncState'
import {
  SyncError,
  toSyncError,
  type SyncAuthEvent,
  type SyncBackend,
  type SyncSession,
  type SyncSignUpOutcome,
  type SyncUser,
} from '../supabase/errors'
import { PULL_ORDER, PUSH_ORDER, SERVER_TABLE, type SyncTable } from './tables'
import { fromServerRow, toServerRow, validateRow, type ServerRow } from './rows'
import { bindDevice, countPendingRows, pullFromServer, replaceWithFamilyData, wipeLocalData, type BindingDeps } from './binding'
import { generateInviteCode, normalizeInviteCode } from './inviteCode'

/**
 * Движок синхронизации: держит состояние (статус, пользователь, семья,
 * число несохранённых изменений) и переносит записи между локальной базой
 * и сервером. Интерфейса не рисует — им пользуется SyncProvider.
 *
 * Два жёстких правила:
 * 1. Внутри транзакции IndexedDB нельзя ждать сеть — сначала все запросы
 *    к серверу, потом одна транзакция записи.
 * 2. Хуки Dexie — только сигнал: в них ничего не пишется в базу.
 */

export type SyncStatus =
  | 'disabled'      // нет переменных окружения — синхронизация выключена
  | 'loading'       // движок ещё не выяснил, кто такой пользователь
  | 'signedOut'     // нет сессии
  | 'noFamily'      // вошёл, семьи нет
  | 'needsDecision' // синхронизация стоит и ждёт resolveDecision
  | 'syncing'       // идёт синхронизация
  | 'pending'       // последняя попытка не прошла из-за сети; изменения на устройстве
  | 'error'         // последняя попытка не прошла по другой причине
  | 'synced'        // всё отправлено и принято

export interface SyncFamily {
  id: string
  name: string
  inviteCode: string | null
  inviteExpiresAt: Date | null
  memberCount: number
  /** Email участников в порядке входа в семью (владелец первым). */
  memberEmails: string[]
}

export type SyncDecision =
  /** Устройство не привязано, локальные дети есть — и на сервере уже есть дети. */
  | { kind: 'localVsServer'; serverChildren: string[] }
  /** Устройство привязано к другой семье. */
  | { kind: 'otherFamily'; familyName: string; unsyncedCount: number }

export interface SyncSnapshot {
  status: SyncStatus
  user: SyncUser | null
  family: SyncFamily | null
  decision: SyncDecision | null
  /** Записи, изменённые локально и ещё не отправленные. */
  pendingCount: number
  lastSyncedAt: Date | null
  /** Текст ошибки для пользователя или null. */
  error: string | null
}

export interface SyncEngineOptions {
  /** Пауза после изменения записи до синхронизации. По умолчанию 3000. */
  debounceMs?: number
  /** Синхронизация при открытой вкладке. По умолчанию 120000. */
  pollMs?: number
}

export interface SyncEngine {
  getSnapshot(): SyncSnapshot
  subscribe(listener: () => void): () => void
  start(): void
  stop(): void
  syncNow(): Promise<void>
  signUp(email: string, password: string): Promise<SyncSignUpOutcome>
  signIn(email: string, password: string): Promise<void>
  /** `wipeLocalData` — заодно стереть записи устройства (сервер не трогается). */
  signOut(options?: { wipeLocalData?: boolean }): Promise<void>
  /** Письмо со ссылкой для сброса пароля. */
  resetPassword(email: string): Promise<void>
  /** Повторная отправка письма подтверждения регистрации. */
  resendSignUpConfirmation(email: string): Promise<void>
  /** Новый пароль для вошедшего пользователя. */
  updatePassword(password: string): Promise<void>
  createFamily(name: string): Promise<void>
  joinFamily(code: string): Promise<void>
  /** Новый код приглашения для своей семьи. */
  rotateInviteCode(): Promise<void>
  /** Перечитать семью с сервера: название, код, число участников. */
  refreshFamily(): Promise<void>
  resolveDecision(choice: 'merge' | 'replace' | 'signOut'): Promise<void>
}

/** Строка функции my_family() (см. supabase/schema.sql). */
interface MyFamilyRow {
  family_id: string
  family_name: string
  invite_code: string | null
  invite_expires_at: string | null
  member_count: number
  member_emails: string[] | null
}

// --- Хуки Dexie: регистрируются один раз за жизнь модуля, сигналит запущенный движок. ---

let hooksInstalled = false
let onLocalChange: (() => void) | null = null

function ensureLocalChangeHooks(): void {
  if (hooksInstalled) return
  hooksInstalled = true
  const signal = () => {
    onLocalChange?.()
  }
  for (const table of BACKUP_TABLES) {
    db.table(table).hook('creating', signal)
    db.table(table).hook('updating', signal)
    db.table(table).hook('deleting', signal)
  }
}

/** Строка ISO на 60 секунд раньше: перекрытие приёмки защищает от гонки с параллельной записью. */
function minusMinute(iso: string): string {
  const revived = reviveDates('at', iso)
  const moment = revived instanceof Date ? revived : new Date(iso)
  return new Date(moment.getTime() - 60_000).toISOString()
}

export function createSyncEngine(backend: SyncBackend | null, options?: SyncEngineOptions): SyncEngine {
  const debounceMs = options?.debounceMs ?? 3000
  const pollMs = options?.pollMs ?? 120_000

  let snapshot: SyncSnapshot = {
    status: backend === null ? 'disabled' : 'loading',
    user: null,
    family: null,
    decision: null,
    pendingCount: 0,
    lastSyncedAt: null,
    error: null,
  }

  const listeners = new Set<() => void>()

  function getSnapshot(): SyncSnapshot {
    return snapshot
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  /** Новая ссылка снимка — только при реальном изменении (так требует useSyncExternalStore). */
  function update(patch: Partial<SyncSnapshot>): void {
    const keys = Object.keys(patch) as (keyof SyncSnapshot)[]
    if (keys.every((key) => Object.is(snapshot[key], patch[key]))) return
    snapshot = { ...snapshot, ...patch }
    for (const listener of listeners) listener()
  }

  function requireBackend(): SyncBackend {
    if (backend === null) throw new SyncError('Синхронизация выключена', 'rejected')
    return backend
  }

  /** Семья вошедшего с сервера или null. */
  async function fetchFamily(): Promise<SyncFamily | null> {
    const result = await requireBackend().rpc<MyFamilyRow[]>('my_family')
    const row = Array.isArray(result) ? result[0] : result
    if (!row) return null
    const expires = row.invite_expires_at
    return {
      id: row.family_id,
      name: row.family_name,
      inviteCode: row.invite_code ?? null,
      inviteExpiresAt: expires === null || expires === undefined ? null : (reviveDates('at', expires) as Date),
      memberCount: Number(row.member_count),
      memberEmails: row.member_emails ?? [],
    }
  }

  const deps: BindingDeps | null =
    backend === null
      ? null
      : { backend, fetchFamily, getSnapshot: () => snapshot, update, syncNow }

  // --- Синхронизация ---

  let syncing = false
  let queued = false

  /** Под мьютексом: второй вызов запоминается и после завершения делает один повтор. */
  async function syncNow(): Promise<void> {
    if (backend === null) return
    if (syncing) {
      queued = true
      return
    }
    syncing = true
    try {
      do {
        queued = false
        await runSync()
      } while (queued)
    } finally {
      syncing = false
    }
  }

  async function runSync(): Promise<void> {
    if (backend === null || deps === null) return
    const state = await syncStateRepository.get()
    // Выход без запросов: ждём решения или нет пользователя.
    if (snapshot.decision !== null || snapshot.user === null) return
    // Хватает локальной привязки: приложение могло запуститься без сети, и семья
    // в снимке ещё не известна. Если семья известна и это другая семья — не лезем.
    if (state.familyId === null) return
    if (snapshot.family !== null && state.familyId !== snapshot.family.id) return
    const familyId = state.familyId

    update({ status: 'syncing', error: null })
    try {
      // ---- Приёмка: все запросы к серверу, затем одна транзакция записи. ----
      const since = state.pullCursor === null ? null : minusMinute(state.pullCursor)
      const localFiles = await db.files.toArray()
      const { pulled, downloads, maxModified } = await pullFromServer(backend, familyId, since, localFiles)
      await applyPulledRows(pulled, downloads)
      if (maxModified !== null && maxModified !== state.pullCursor) {
        await syncStateRepository.set({ pullCursor: maxModified })
      }

      // ---- Отправка: записи «из будущего» не уходят. ----
      const startedAt = now()
      for (const table of PUSH_ORDER) {
        const rows = ((await db.table(table).toArray()) as BaseEntity[]).filter((row) => {
          const changedAt = row.updatedAt.getTime()
          return changedAt <= startedAt.getTime() && (state.lastPushAt === null || changedAt >= state.lastPushAt)
        })
        if (rows.length === 0) continue
        if (table === 'files') {
          for (const file of rows as StoredFile[]) {
            const path = `${familyId}/${file.id}`
            await backend.uploadFile(path, new Blob([file.data], { type: file.mimeType }), file.mimeType)
          }
        }
        await backend.pushRows(SERVER_TABLE[table], rows.map((row) => toServerRow(table, row, familyId)))
      }

      // ---- Успех ----
      const lastPushAt = startedAt.getTime()
      const finishedAt = now()
      const pendingCount = await countPendingRows(lastPushAt, finishedAt)
      update({ status: 'synced', lastSyncedAt: finishedAt, pendingCount })
      await syncStateRepository.set({ lastPushAt, lastSyncedAt: finishedAt.getTime() })
      // Семья в снимке не известна (запуск без сети): сервер теперь доступен — уточняем.
      // Иначе семья обновляется после каждой успешной синхронизации: счётчик и код
      // приглашения свежие без перезагрузки. Не await: синхронизация не должна ждать.
      if (snapshot.family === null) {
        void bindDevice(deps).catch((error: unknown) => console.error(error))
      } else {
        void refreshFamily().catch((error: unknown) => console.error(error))
      }
    } catch (error) {
      const syncError = toSyncError(error)
      const pendingCount = await countPendingRows((await syncStateRepository.get()).lastPushAt)
      if (syncError.kind === 'network') {
        update({ status: 'pending', pendingCount })
      } else {
        update({ status: 'error', error: syncError.message, pendingCount })
      }
    }
  }

  /**
   * Применяет скачанные строки одной транзакцией по всем 11 таблицам и настройкам
   * (образец — importBackup). Строка, не прошедшая проверку, пропускается с записью
   * в консоль, остальные применяются; локальная версия уступает входящей, если старше.
   */
  async function applyPulledRows(pulled: Map<SyncTable, ServerRow[]>, downloads: Map<string, ArrayBuffer>): Promise<void> {
    await db.transaction('rw', [...BACKUP_TABLES.map((table) => db.table(table)), db.settings], async () => {
      for (const table of PULL_ORDER) {
        for (const serverRow of pulled.get(table) ?? []) {
          const dexieTable = db.table(table)
          const local = (await dexieTable.get(serverRow.id)) as BaseEntity | undefined
          let row
          try {
            const restored = fromServerRow(table, serverRow)
            // У файлов байты строкой не приходят: прикладываем скачанные или локальные
            // ДО проверки — схема файла требует data.
            const candidate =
              table === 'files'
                ? ({ ...(restored as StoredFile), data: downloads.get(restored.id) ?? (local as StoredFile | undefined)?.data } as StoredFile)
                : restored
            row = validateRow(table, candidate)
          } catch (error) {
            console.error(error)
            continue
          }
          if (local !== undefined && local.updatedAt.getTime() >= row.updatedAt.getTime()) continue
          await dexieTable.put(row)
        }
      }
      // Раз в базе появились дети, экран первого включения больше не нужен.
      const hasChildren = (await db.children.filter((row) => row.deletedAt === null).count()) > 0
      if (hasChildren) await settingsRepository.set('onboardingDone', true)
    })
  }

  // --- Жизненный цикл ---

  let started = false
  let pollTimer: ReturnType<typeof setInterval> | undefined
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  const cleanups: (() => void)[] = []

  function scheduleDebouncedSync(): void {
    if (debounceTimer !== undefined) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined
      void syncNow()
    }, debounceMs)
  }

  function handleAuthState(event: SyncAuthEvent, session: SyncSession | null): void {
    // PASSWORD_RECOVERY приходит вместо SIGNED_IN при переходе по ссылке сброса
    // пароля: сессия уже выдана, пользователь тот же.
    if ((event === 'SIGNED_IN' || event === 'PASSWORD_RECOVERY') && session !== null && deps !== null) {
      update({ user: session.user })
      void bindDevice(deps).catch((error: unknown) => {
        console.error(error)
      })
      return
    }
    if (event === 'SIGNED_OUT') {
      update({ user: null, family: null, decision: null, error: null, status: 'signedOut' })
    }
  }

  function start(): void {
    if (started) return
    started = true
    if (backend === null) return

    const handleOnline = () => {
      void syncNow()
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void syncNow()
    }
    window.addEventListener('online', handleOnline)
    document.addEventListener('visibilitychange', handleVisibility)
    cleanups.push(() => window.removeEventListener('online', handleOnline))
    cleanups.push(() => document.removeEventListener('visibilitychange', handleVisibility))

    pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') void syncNow()
    }, pollMs)

    cleanups.push(backend.auth.onAuthStateChange(handleAuthState))

    ensureLocalChangeHooks()
    onLocalChange = scheduleDebouncedSync

    // Кто такой пользователь — по сохранённой сессии.
    void (async () => {
      try {
        const session = await backend.auth.getSession()
        if (session === null) {
          update({ status: 'signedOut', user: null })
          return
        }
        update({ user: session.user })
        await bindDevice(deps!)
      } catch (error) {
        const syncError = toSyncError(error)
        if (syncError.kind === 'network') {
          update({ status: 'pending' })
        } else {
          update({ status: 'error', error: syncError.message })
        }
      }
    })()
  }

  function stop(): void {
    if (!started) return
    started = false
    for (const cleanup of cleanups) cleanup()
    cleanups.length = 0
    if (pollTimer !== undefined) clearInterval(pollTimer)
    if (debounceTimer !== undefined) clearTimeout(debounceTimer)
    pollTimer = undefined
    debounceTimer = undefined
    if (onLocalChange === scheduleDebouncedSync) onLocalChange = null
  }

  // --- Действия входа и семьи: при выключенной синхронизации ничего не делают ---

  async function signUp(email: string, password: string): Promise<SyncSignUpOutcome> {
    if (backend === null) return 'signedIn'
    const outcome = await backend.auth.signUp(email, password)
    // Подтверждение почты включено: пользователя ещё нет, снимок не трогаем.
    if (outcome === 'confirmationRequired') return outcome
    const session = await backend.auth.getSession()
    if (session !== null) update({ user: session.user })
    await bindDevice(deps!)
    return outcome
  }

  async function signIn(email: string, password: string): Promise<void> {
    if (backend === null) return
    const session = await backend.auth.signIn(email, password)
    update({ user: session.user })
    await bindDevice(deps!)
  }

  async function signOut(opts?: { wipeLocalData?: boolean }): Promise<void> {
    if (backend === null) return
    // Сначала сервер: если выход не прошёл, локальные данные не трогаем.
    await backend.auth.signOut()
    if (opts?.wipeLocalData === true) await wipeLocalData()
    update({ user: null, family: null, decision: null, error: null, status: 'signedOut' })
  }

  function resetPassword(email: string): Promise<void> {
    return requireBackend().auth.resetPasswordForEmail(email)
  }

  function resendSignUpConfirmation(email: string): Promise<void> {
    return requireBackend().auth.resendSignUpConfirmation(email)
  }

  function updatePassword(password: string): Promise<void> {
    return requireBackend().auth.updatePassword(password)
  }

  async function createFamily(name: string): Promise<void> {
    if (backend === null) return
    const result = await backend.rpc<string>('family_create', { p_name: name })
    const familyId = String(result)
    // Всё, что есть локально, уедет в новую семью при ближайшей синхронизации.
    await syncStateRepository.set({ familyId, lastPushAt: null, pullCursor: null })
    await refreshFamily()
    await syncNow()
  }

  async function joinFamily(code: string): Promise<void> {
    if (backend === null) return
    await backend.rpc('family_join', { p_code: normalizeInviteCode(code) })
    // Дальше — правила привязки: семья известна, привязка решит, что отправлять.
    await bindDevice(deps!)
  }

  async function rotateInviteCode(): Promise<void> {
    if (backend === null) return
    await backend.rpc('family_set_invite_code', { p_code: generateInviteCode() })
    await refreshFamily()
  }

  async function refreshFamily(): Promise<void> {
    if (backend === null) return
    const family = await fetchFamily()
    if (family === null) {
      update({ family: null, status: 'noFamily' })
    } else {
      update({ family })
    }
  }

  function decisionMismatch(): SyncError {
    return new SyncError('Такое действие для этой ситуации недоступно', 'rejected')
  }

  async function resolveDecision(choice: 'merge' | 'replace' | 'signOut'): Promise<void> {
    if (deps === null) return
    const { decision } = snapshot
    if (decision === null) throw new SyncError('Нет решения, которое можно применить', 'rejected')

    if (choice === 'signOut') {
      if (decision.kind !== 'otherFamily') throw decisionMismatch()
      await signOut()
      return
    }

    // «Заменить» подходит обоим решениям; «объединить» — только конфликту данных.
    if (choice === 'merge' && decision.kind !== 'localVsServer') throw decisionMismatch()
    const family = snapshot.family
    if (family === null) throw new SyncError('Семья не найдена — войдите снова', 'rejected')
    const familyId = family.id

    if (choice === 'merge') {
      // Сливаем: локальные записи уезжают на сервер, семейные — сюда.
      await syncStateRepository.set({ familyId, lastPushAt: null, pullCursor: null })
      update({ decision: null })
      await syncNow()
      return
    }
    // replace: данные семьи заменяют всё, что есть на устройстве.
    await replaceWithFamilyData(deps, familyId)
    update({ decision: null })
    await syncNow()
  }

  return {
    getSnapshot,
    subscribe,
    start,
    stop,
    syncNow,
    signUp,
    signIn,
    signOut,
    resetPassword,
    resendSignUpConfirmation,
    updatePassword,
    createFamily,
    joinFamily,
    rotateInviteCode,
    refreshFamily,
    resolveDecision,
  }
}
