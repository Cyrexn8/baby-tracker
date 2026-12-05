import type { ServerRow } from '../sync/rows'
import type { ServerTable } from '../sync/tables'

/**
 * Ошибки обращения к серверу: один тип для всего движка синхронизации,
 * понятные пользователю тексты на русском.
 *
 * Пакет supabase-js сюда не импортируется: этот модуль нужен движку, а тяжёлый
 * клиент должен грузиться отдельным куском сборки.
 */

export type SyncErrorKind = 'network' | 'auth' | 'rejected'

/** Ошибка обращения к серверу. `message` — понятный пользователю текст на русском. */
export class SyncError extends Error {
  readonly kind: SyncErrorKind
  readonly status?: number

  constructor(message: string, kind: SyncErrorKind, status?: number) {
    super(message)
    this.name = 'SyncError'
    this.kind = kind
    this.status = status
  }
}

const NO_CONNECTION = 'Нет связи с сервером'

/** Читает свойство объекта, если оно подходящего типа. */
function prop(record: object, key: string): unknown {
  return (record as Record<string, unknown>)[key]
}

/**
 * Приводит любую ошибку к SyncError. Работает на ошибках supabase-js
 * (AuthApiError, PostgrestError, StorageApiError) и на «сырых» ошибках fetch:
 * классы проверяем по форме (status, code, message), чтобы не зависеть от деталей версий.
 */
export function toSyncError(error: unknown): SyncError {
  if (error instanceof SyncError) return error

  // auth-js: не смог достучаться до сервера (fetch failed, таймаут).
  if (typeof error === 'object' && error !== null && prop(error, 'name') === 'AuthRetryableFetchError') {
    return new SyncError(NO_CONNECTION, 'network')
  }

  if (error instanceof TypeError) return new SyncError(NO_CONNECTION, 'network')

  if (typeof error === 'object' && error !== null) {
    const status = typeof prop(error, 'status') === 'number' ? (prop(error, 'status') as number) : undefined
    const code = typeof prop(error, 'code') === 'string' ? (prop(error, 'code') as string) : undefined
    const message = typeof prop(error, 'message') === 'string' ? (prop(error, 'message') as string) : ''

    // Сеть: fetch внутри обёрнут в TypeError, у postgrest-js сетевая ошибка несёт статус 0.
    const cause = prop(error, 'cause') ?? prop(error, 'originalError')
    if (status === 0 || cause instanceof TypeError) return new SyncError(NO_CONNECTION, 'network', status)

    if (/user already registered/i.test(message)) {
      return new SyncError('Аккаунт с таким email уже есть — войдите', 'rejected', status)
    }
    if (code === 'email_not_confirmed' || /email not confirmed/i.test(message)) {
      return new SyncError('Почта ещё не подтверждена — проверьте письмо', 'rejected', status)
    }
    if (status === 429) return new SyncError('Слишком много попыток. Подождите немного', 'rejected', status)
    if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) {
      return new SyncError('Неверный email или пароль', 'auth', status)
    }
    // RLS-отказ PostgREST: SQLSTATE 42501. Проверяется раньше 403 — PostgREST
    // отдаёт его со статусом 403, а причина тут не в сессии.
    if (code === '42501' || /row-level security/i.test(message)) {
      return new SyncError('Нет доступа к этим данным', 'rejected', status)
    }
    if (status === 401 || status === 403) {
      return new SyncError('Сессия истекла — войдите снова', 'auth', status)
    }
    return new SyncError(message === '' ? 'Сервер вернул ошибку' : message, 'rejected', status)
  }

  return new SyncError('Сервер вернул ошибку', 'rejected')
}

/** Пользователь, вошедший в аккаунт. */
export interface SyncUser {
  id: string
  email: string
}

export interface SyncSession {
  user: SyncUser
}

/** События смены входа, которые обрабатывает движок. */
export type SyncAuthEvent =
  | 'INITIAL_SESSION'
  | 'SIGNED_IN'
  | 'SIGNED_OUT'
  | 'TOKEN_REFRESHED'
  | 'USER_UPDATED'
  | 'PASSWORD_RECOVERY'

/** Итог регистрации: сразу вошёл или аккаунт ждёт подтверждения почты. */
export type SyncSignUpOutcome = 'signedIn' | 'confirmationRequired'

/** Сервер, с которым работает движок синхронизации. Все методы при неудаче бросают SyncError, а не возвращают error. */
export interface SyncBackend {
  auth: {
    /** Сессия по сохранённому входу, без сети; нет сессии — null. */
    getSession(): Promise<SyncSession | null>
    /** Проверяет сессию на сервере; нет сети — SyncError('network'). */
    getUser(): Promise<SyncUser | null>
    signUp(email: string, password: string): Promise<SyncSignUpOutcome>
    signIn(email: string, password: string): Promise<SyncSession>
    signOut(): Promise<void>
    /** Письмо со ссылкой для сброса пароля; есть ли такой аккаунт, сервер не раскрывает. */
    resetPasswordForEmail(email: string): Promise<void>
    /** Повторная отправка письма подтверждения регистрации. */
    resendSignUpConfirmation(email: string): Promise<void>
    /** Новый пароль для вошедшего (в том числе после перехода по ссылке сброса). */
    updatePassword(password: string): Promise<void>
    /** Возвращает функцию отписки. */
    onAuthStateChange(callback: (event: SyncAuthEvent, session: SyncSession | null) => void): () => void
  }
  /** Все строки таблицы с modified_at >= since (ISO); since = null — вся таблица. Страницами по 1000, порядок modified_at, id. */
  pullRows(table: ServerTable, since: string | null): Promise<ServerRow[]>
  /** Вставка или обновление по id, порциями по 200. */
  pushRows(table: ServerTable, rows: ServerRow[]): Promise<void>
  rpc<T>(name: string, args?: Record<string, unknown>): Promise<T>
  /** Байты файла из приватного bucket photos. */
  downloadFile(path: string): Promise<Blob>
  uploadFile(path: string, body: Blob, mimeType: string): Promise<void>
}
