import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { authRedirectUrl } from '../base'
import { ROUTES } from '../../app/nav'
import type { ServerRow } from '../sync/rows'
import { STORAGE_BUCKET } from '../sync/tables'
import {
  SyncError,
  toSyncError,
  type SyncAuthEvent,
  type SyncBackend,
  type SyncSession,
  type SyncUser,
} from './errors'

/**
 * Точка входа на сервер Supabase. Переменные окружения не заданы — приложение
 * работает без сервера: getClient() и getBackend() возвращают null.
 *
 * Движок синхронизации видит только интерфейс SyncBackend — так его можно
 * проверять тестами с подделкой, не поднимая настоящий клиент.
 */

/** Размер страницы при чтении с сервера (лимит PostgREST — 1000 строк). */
const PAGE_SIZE = 1000
/** Размер порции при отправке записей. */
const PUSH_CHUNK = 200

/** URL проекта из .env.local; пусто — синхронизация выключена. */
export function env(name: string): string | undefined {
  const value = import.meta.env[name]
  if (typeof value !== 'string') return undefined
  // Секрет на GitHub легко сохранить вместе с переносом строки в конце: клиент
  // отправил бы ключ как есть, и сервер отклонил бы каждый запрос.
  const trimmed = value.trim()
  return trimmed !== '' ? trimmed : undefined
}

let cachedClient: SupabaseClient | null | undefined

/**
 * Настоящий клиент Supabase или null, если нет хотя бы одной переменной окружения.
 *
 * Клиент один на приложение: у каждого экземпляра своя сессия и своё обновление
 * токена, и два клиента в одной вкладке спорят за один токен — сессия слетает.
 */
export function getClient(): SupabaseClient | null {
  if (cachedClient !== undefined) return cachedClient
  const url = env('VITE_SUPABASE_URL')
  const key = env('VITE_SUPABASE_ANON_KEY')
  cachedClient = url && key ? createClient(url, key) : null
  return cachedClient
}

/** Только для тестов: забыть запомненного клиента. */
export function resetClientCache(): void {
  cachedClient = undefined
}

function toSyncSession(session: Session): SyncSession {
  const user: SyncUser = { id: session.user.id, email: session.user.email ?? '' }
  return { user }
}

/** Ошибка PostgREST не несёт HTTP-статус — он лежит рядом, в ответе. */
function postgrestFailed(error: { message: string; code: string }, status: number): never {
  throw toSyncError({ message: error.message, code: error.code, status })
}

function createBackend(client: SupabaseClient): SyncBackend {
  return {
    auth: {
      async getSession() {
        try {
          const { data, error } = await client.auth.getSession()
          if (error) throw error
          return data.session ? toSyncSession(data.session) : null
        } catch (error) {
          throw toSyncError(error)
        }
      },

      async getUser() {
        try {
          const { data } = await client.auth.getSession()
          if (!data.session) return null
          const { data: userData, error } = await client.auth.getUser()
          if (error) throw error
          return userData.user ? { id: userData.user.id, email: userData.user.email ?? '' } : null
        } catch (error) {
          throw toSyncError(error)
        }
      },

      async signUp(email, password) {
        try {
          const { data, error } = await client.auth.signUp({
            email,
            password,
            // Куда вернуться по ссылке из письма подтверждения.
            options: { emailRedirectTo: authRedirectUrl('/') },
          })
          if (error) throw error
          // Подтверждение почты включено: сессии нет — ждём переход по ссылке из письма.
          if (!data.session) return 'confirmationRequired'
          return 'signedIn'
        } catch (error) {
          throw toSyncError(error)
        }
      },

      async resetPasswordForEmail(email) {
        try {
          const { error } = await client.auth.resetPasswordForEmail(email, {
            // Ссылка из письма ведёт на страницу сброса пароля приложения.
            redirectTo: authRedirectUrl(ROUTES.resetPassword),
          })
          if (error) throw error
        } catch (error) {
          throw toSyncError(error)
        }
      },

      async resendSignUpConfirmation(email) {
        try {
          const { error } = await client.auth.resend({
            type: 'signup',
            email,
            options: { emailRedirectTo: authRedirectUrl('/') },
          })
          if (error) throw error
        } catch (error) {
          throw toSyncError(error)
        }
      },

      async updatePassword(password) {
        try {
          const { error } = await client.auth.updateUser({ password })
          if (error) throw error
        } catch (error) {
          throw toSyncError(error)
        }
      },

      async signIn(email, password) {
        try {
          const { data, error } = await client.auth.signInWithPassword({ email, password })
          if (error) throw error
          if (!data.session) throw new SyncError('Не удалось войти', 'rejected')
          return toSyncSession(data.session)
        } catch (error) {
          throw toSyncError(error)
        }
      },

      async signOut() {
        try {
          const { error } = await client.auth.signOut()
          if (error) throw error
        } catch (error) {
          throw toSyncError(error)
        }
      },

      onAuthStateChange(callback) {
        const { data } = client.auth.onAuthStateChange((event, session) => {
          callback(event as SyncAuthEvent, session ? toSyncSession(session) : null)
        })
        return () => data.subscription.unsubscribe()
      },
    },

    async pullRows(table, since) {
      const rows: ServerRow[] = []
      let offset = 0
      // Читаем постранично до конца: страницы меньше размера — таблица кончилась.
      for (;;) {
        let query = client
          .from(table)
          .select('*')
          .order('modified_at', { ascending: true })
          .order('id', { ascending: true })
        if (since !== null) query = query.gte('modified_at', since)
        const { data, error, status } = await query.range(offset, offset + PAGE_SIZE - 1)
        if (error) postgrestFailed(error, status)
        const page = data as ServerRow[]
        rows.push(...page)
        if (page.length < PAGE_SIZE) return rows
        offset += PAGE_SIZE
      }
    },

    async pushRows(table, rows) {
      for (let i = 0; i < rows.length; i += PUSH_CHUNK) {
        const chunk = rows.slice(i, i + PUSH_CHUNK)
        const { error, status } = await client.from(table).upsert(chunk, { onConflict: 'id' })
        if (error) postgrestFailed(error, status)
      }
    },

    async rpc(name, args) {
      const { data, error, status } = await client.rpc(name, args ?? {})
      if (error) postgrestFailed(error, status)
      return data as never
    },

    async downloadFile(path) {
      try {
        const { data, error } = await client.storage.from(STORAGE_BUCKET).download(path)
        if (error) throw error
        if (!data) throw new SyncError('Не удалось скачать фотографию', 'rejected')
        return data
      } catch (error) {
        throw toSyncError(error)
      }
    },

    async uploadFile(path, body, mimeType) {
      try {
        const { error } = await client.storage.from(STORAGE_BUCKET).upload(path, body, {
          contentType: mimeType,
          upsert: true,
        })
        if (error) throw error
      } catch (error) {
        throw toSyncError(error)
      }
    },
  }
}

let cachedBackend: SyncBackend | null | undefined

/** Обёртка над getClient() с интерфейсом SyncBackend; синглтон. */
export function getBackend(): SyncBackend | null {
  if (cachedBackend !== undefined) return cachedBackend
  const client = getClient()
  cachedBackend = client ? createBackend(client) : null
  return cachedBackend
}
