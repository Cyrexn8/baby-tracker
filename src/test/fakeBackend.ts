import {
  SyncError,
  type SyncAuthEvent,
  type SyncBackend,
  type SyncSession,
  type SyncSignUpOutcome,
  type SyncUser,
} from '../lib/supabase/errors'
import type { ServerRow } from '../lib/sync/rows'
import type { ServerTable } from '../lib/sync/tables'
import { normalizeInviteCode } from '../lib/sync/inviteCode'

/**
 * Подделка SyncBackend в памяти: настоящая база не нужна ни движку, ни тестам.
 * Правила повторяют supabase/schema.sql и триггер keep_newest: записи «новее
 * побеждают», равные версии не трогаются, modified_at выдаёт счётчик — каждое
 * следующее значение строго больше предыдущего, иначе курсор приёмки не проверить.
 */

export interface FakeBackend extends SyncBackend {
  /** true — все сетевые методы бросают SyncError('Нет связи с сервером'). */
  offline: boolean
  /** Один раз бросить ошибку скачивания (как сбой сети на конкретном файле). */
  failNextDownload: boolean
  /** Журнал чтений: таблица и курсор. */
  pulls: { table: ServerTable; since: string | null }[]
  /** Журнал отправок: таблицы в порядке вызова pushRows. */
  pushes: ServerTable[]
  /** Все строки таблицы. */
  rowsOf(table: ServerTable): ServerRow[]
  /** Положить строки от имени другого устройства (modified_at выдаёт сервер). */
  putRows(familyId: string, table: ServerTable, rows: ServerRow[]): void
  /** Байты из хранилища по пути. */
  fileOf(path: string): Blob | undefined
  /** Разослать событие входа слушателям, как это делает настоящий клиент. */
  emitAuth(event: SyncAuthEvent, session: SyncSession | null): void
}

interface FakeUser {
  id: string
  email: string
  password: string
}

interface FakeFamily {
  id: string
  name: string
  inviteCode: string | null
  inviteExpiresAt: string | null
  createdBy: string
}

export function createFakeBackend(options: { now?: () => Date } = {}): FakeBackend {
  const serverNow = options.now ?? (() => new Date())

  let modifiedCounter = 0
  /** modified_at — счётчик поверх базового времени: строго возрастает. */
  function clock(): string {
    modifiedCounter += 1
    return new Date(serverNow().getTime() + modifiedCounter).toISOString()
  }

  let userCounter = 0
  let familyCounter = 0
  const users = new Map<string, FakeUser>()
  const families = new Map<string, FakeFamily>()
  /** user_id → его членство (один аккаунт — максимум одна семья). */
  const members = new Map<string, { familyId: string; email: string; role: 'owner' | 'member' }>()
  const tables = new Map<ServerTable, Map<string, ServerRow>>()
  const storage = new Map<string, Blob>()
  const authListeners = new Set<(event: SyncAuthEvent, session: SyncSession | null) => void>()

  let session: SyncSession | null = null

  function requireOnline(): void {
    // Флаги живут на возвращаемом объекте: тесты меняют их напрямую.
    if (returned.offline) throw new SyncError('Нет связи с сервером', 'network')
  }

  function currentUser(): SyncUser {
    if (session === null) throw new SyncError('Нет доступа к этим данным', 'rejected')
    return session.user
  }

  /** Семья вошедшего; без сессии или семьи — отказ, как RLS на сервере. */
  function requireFamilyId(): string {
    const user = currentUser()
    const membership = members.get(user.id)
    if (membership === undefined) throw new SyncError('Нет доступа к этим данным', 'rejected')
    return membership.familyId
  }

  function tableMap(table: ServerTable): Map<string, ServerRow> {
    let map = tables.get(table)
    if (map === undefined) {
      map = new Map()
      tables.set(table, map)
    }
    return map
  }

  function emit(event: SyncAuthEvent, newSession: SyncSession | null): void {
    for (const listener of authListeners) listener(event, newSession)
  }

  const auth = {
    async getSession() {
      // Сессия хранится на устройстве: сеть не нужна.
      return session
    },

    async getUser() {
      requireOnline()
      return session === null ? null : session.user
    },

    async signUp(email: string, password: string): Promise<SyncSignUpOutcome> {
      requireOnline()
      if (users.has(email)) throw new SyncError('Аккаунт с таким email уже есть — войдите', 'rejected')
      userCounter += 1
      const user: SyncUser = { id: `user-${userCounter}`, email }
      users.set(email, { ...user, password })
      session = { user }
      emit('SIGNED_IN', session)
      // Подтверждение почты в подделке выключено: регистрация сразу со входом.
      return 'signedIn'
    },

    async signIn(email: string, password: string) {
      requireOnline()
      const user = users.get(email)
      if (user === undefined || user.password !== password) {
        throw new SyncError('Неверный email или пароль', 'auth')
      }
      session = { user: { id: user.id, email: user.email } }
      emit('SIGNED_IN', session)
      return session
    },

    async signOut() {
      requireOnline()
      session = null
      emit('SIGNED_OUT', null)
    },

    async resetPasswordForEmail(email: string) {
      requireOnline()
      // Есть ли такой аккаунт, сервер не раскрывает: письмо уходит в любом случае.
      void email
    },

    async resendSignUpConfirmation(email: string) {
      requireOnline()
      void email
    },

    async updatePassword(password: string) {
      requireOnline()
      const user = currentUser()
      const stored = users.get(user.email)
      if (stored !== undefined) stored.password = password
    },

    onAuthStateChange(callback: (event: SyncAuthEvent, session: SyncSession | null) => void) {
      authListeners.add(callback)
      callback('INITIAL_SESSION', session)
      return () => {
        authListeners.delete(callback)
      }
    },
  }

  async function pullRows(table: ServerTable, since: string | null) {
    requireOnline()
    const familyId = requireFamilyId()
    returned.pulls.push({ table, since })
    const rows = [...tableMap(table).values()].filter(
      (row) => row.family_id === familyId && (since === null || row.modified_at >= since),
    )
    // Порядок, как договаривались с движком: modified_at, затем id.
    rows.sort((a, b) => {
      if (a.modified_at !== b.modified_at) return a.modified_at < b.modified_at ? -1 : 1
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    })
    return rows.map((row) => ({ ...row }))
  }

  async function pushRows(table: ServerTable, rows: ServerRow[]) {
    requireOnline()
    requireFamilyId()
    returned.pushes.push(table)
    const store = tableMap(table)
    for (const row of rows) {
      const existing = store.get(row.id)
      const incomingUpdated = String(row.updated_at)
      if (existing === undefined) {
        store.set(row.id, { ...row, modified_at: clock() })
      } else if (String(existing.updated_at) > incomingUpdated) {
        // входящая версия старше хранимой: запись не трогаем
      } else if (String(existing.updated_at) === incomingUpdated) {
        // та же версия: запись и modified_at не меняем
      } else {
        store.set(row.id, { ...row, modified_at: clock() })
      }
    }
  }

  async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
    requireOnline()
    const user = currentUser()
    switch (name) {
      case 'family_create': {
        const name0 = String(args?.p_name ?? '').trim()
        if (name0 === '') throw new SyncError('Название семьи не может быть пустым', 'rejected')
        if (members.has(user.id)) throw new SyncError('Вы уже состоите в семье', 'rejected')
        familyCounter += 1
        const familyId = `family-${familyCounter}`
        families.set(familyId, {
          id: familyId,
          name: name0.slice(0, 60),
          inviteCode: null,
          inviteExpiresAt: null,
          createdBy: user.id,
        })
        members.set(user.id, { familyId, email: user.email, role: 'owner' })
        return familyId as T
      }
      case 'family_join': {
        if (members.has(user.id)) throw new SyncError('Вы уже состоите в другой семье', 'rejected')
        const code = normalizeInviteCode(String(args?.p_code ?? ''))
        const family = [...families.values()].find(
          (candidate) =>
            candidate.inviteCode === code &&
            candidate.inviteExpiresAt !== null &&
            candidate.inviteExpiresAt > serverNow().toISOString(),
        )
        if (family === undefined) throw new SyncError('Код приглашения недействителен или истёк', 'rejected')
        members.set(user.id, { familyId: family.id, email: user.email, role: 'member' })
        return family.id as T
      }
      case 'family_set_invite_code': {
        const code = String(args?.p_code ?? '')
        if (!/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/.test(code)) {
          throw new SyncError('Код должен быть из 8 символов без похожих букв', 'rejected')
        }
        const membership = members.get(user.id)
        if (membership === undefined) {
          throw new SyncError('Сначала создайте семью или вступите по коду', 'rejected')
        }
        const family = families.get(membership.familyId)
        if (family === undefined) throw new SyncError('Сначала создайте семью или вступите по коду', 'rejected')
        const expires = new Date(serverNow().getTime() + 7 * 24 * 60 * 60 * 1000).toISOString()
        family.inviteCode = code
        family.inviteExpiresAt = expires
        return expires as T
      }
      case 'my_family': {
        const membership = members.get(user.id)
        if (membership === undefined) return [] as T
        const family = families.get(membership.familyId)
        if (family === undefined) return [] as T
        const familyMembers = [...members.entries()].filter(([, candidate]) => candidate.familyId === family.id)
        const memberCount = familyMembers.length
        // Как array_agg(nullif(email, '') order by joined_at) на сервере:
        // порядок по времени входа, пустые email пропускаются.
        const memberEmails = familyMembers.map(([, candidate]) => candidate.email).filter((email) => email !== '')
        return [
          {
            family_id: family.id,
            family_name: family.name,
            invite_code: family.inviteCode,
            invite_expires_at: family.inviteExpiresAt,
            member_count: memberCount,
            member_emails: memberEmails,
          },
        ] as T
      }
      default:
        throw new SyncError(`Функция ${name} не найдена на сервере`, 'rejected')
    }
  }

  function checkStoragePath(path: string): void {
    const familyId = requireFamilyId()
    const firstFolder = path.split('/')[0] ?? ''
    if (firstFolder !== familyId) throw new SyncError('Нет доступа к этим данным', 'rejected')
  }

  async function downloadFile(path: string) {
    requireOnline()
    if (returned.failNextDownload) {
      returned.failNextDownload = false
      throw new SyncError('Не удалось скачать фотографию', 'rejected')
    }
    checkStoragePath(path)
    const blob = storage.get(path)
    if (blob === undefined) throw new SyncError('Не удалось скачать фотографию', 'rejected')
    return blob
  }

  async function uploadFile(path: string, body: Blob, _mimeType: string) {
    requireOnline()
    checkStoragePath(path)
    storage.set(path, body)
  }

  const controls = {
    rowsOf(table: ServerTable): ServerRow[] {
      return [...tableMap(table).values()]
    },
    putRows(familyId: string, table: ServerTable, rows: ServerRow[]): void {
      const store = tableMap(table)
      for (const row of rows) {
        // Запись от имени другого устройства: modified_at выдаёт сервер.
        store.set(row.id, { ...row, family_id: familyId, modified_at: clock() })
      }
    },
    fileOf(path: string): Blob | undefined {
      return storage.get(path)
    },
    emitAuth(event: SyncAuthEvent, newSession: SyncSession | null): void {
      session = newSession
      emit(event, session)
    },
  }

  // Один объект: тесты меняют offline и failNextDownload напрямую,
  // замыкания читают те же свойства.
  const returned: FakeBackend = {
    offline: false,
    failNextDownload: false,
    pulls: [],
    pushes: [],
    auth,
    pullRows,
    pushRows,
    rpc,
    downloadFile,
    uploadFile,
    ...controls,
  }
  return returned
}
