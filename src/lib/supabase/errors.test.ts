import { describe, expect, it, vi } from 'vitest'
import { AuthRetryableFetchError } from '@supabase/supabase-js'
import { env, getClient, resetClientCache } from './client'
import { SyncError, toSyncError } from './errors'

/** Подделка AuthApiError: проверка в toSyncError идёт по форме, а не по классу. */
function authError(status: number, message: string, code?: string): object {
  return { name: 'AuthApiError', message, status, code }
}

describe('toSyncError', () => {
  it('возвращает SyncError как есть', () => {
    const error = new SyncError('Нет связи с сервером', 'network')
    expect(toSyncError(error)).toBe(error)
  })

  it('ошибку fetch относит к сети', () => {
    const error = toSyncError(new TypeError('Failed to fetch'))
    expect(error.kind).toBe('network')
    expect(error.message).toBe('Нет связи с сервером')
  })

  it('AuthRetryableFetchError относит к сети', () => {
    const error = toSyncError(new AuthRetryableFetchError('fetch failed', 503))
    expect(error.kind).toBe('network')
    expect(error.message).toBe('Нет связи с сервером')
  })

  it('сетевую ошибку postgrest (статус 0) относит к сети', () => {
    const error = toSyncError({ message: 'TypeError: fetch failed', code: '', status: 0 })
    expect(error.kind).toBe('network')
  })

  it('скрытую сетевую ошибку storage (cause TypeError) относит к сети', () => {
    const error = toSyncError({ name: 'StorageUnknownError', message: 'fetch failed', cause: new TypeError('fetch failed') })
    expect(error.kind).toBe('network')
  })

  it('неверные данные входа — auth', () => {
    const error = toSyncError(authError(400, 'Invalid login credentials', 'invalid_credentials'))
    expect(error.kind).toBe('auth')
    expect(error.message).toBe('Неверный email или пароль')
    expect(error.status).toBe(400)
  })

  it('занятый email — rejected с подсказкой войти', () => {
    const error = toSyncError(authError(422, 'User already registered', 'user_already_exists'))
    expect(error.kind).toBe('rejected')
    expect(error.message).toBe('Аккаунт с таким email уже есть — войдите')
  })

  it('неподтверждённая почта при входе — rejected с подсказкой проверить письмо', () => {
    const error = toSyncError(authError(400, 'Email not confirmed', 'email_not_confirmed'))
    expect(error.kind).toBe('rejected')
    expect(error.message).toBe('Почта ещё не подтверждена — проверьте письмо')
    expect(error.status).toBe(400)
  })

  it('слишком много попыток — отдельный текст', () => {
    const error = toSyncError(authError(429, 'Too many requests', 'over_request_rate_limit'))
    expect(error.kind).toBe('rejected')
    expect(error.message).toBe('Слишком много попыток. Подождите немного')
    expect(error.status).toBe(429)
  })

  it('истёкшая сессия при работе с данными — auth', () => {
    expect(toSyncError({ message: 'JWT expired', code: 'PGRST301', status: 401 }).message).toBe('Сессия истекла — войдите снова')
    expect(toSyncError({ message: 'JWT expired', code: 'PGRST301', status: 401 }).kind).toBe('auth')
    const denied = toSyncError({ message: 'permission denied', code: '42501', status: 403 })
    expect(denied.kind).toBe('rejected')
    expect(denied.message).toBe('Нет доступа к этим данным')
  })

  it('отказ row-level security — rejected даже без кода', () => {
    const error = toSyncError({ message: 'new row violates row-level security policy', code: '', status: 403 })
    expect(error.kind).toBe('rejected')
    expect(error.message).toBe('Нет доступа к этим данным')
  })

  it('остальное — rejected с текстом сервера и статусом', () => {
    const error = toSyncError({ message: 'Функция не найдена', code: '404', status: 404 })
    expect(error.kind).toBe('rejected')
    expect(error.message).toBe('Функция не найдена')
    expect(error.status).toBe(404)
  })

  it('без текста сервера — общий текст', () => {
    expect(toSyncError({ status: 500 }).message).toBe('Сервер вернул ошибку')
    expect(toSyncError('что-то сломалось').kind).toBe('rejected')
  })
})

describe('env', () => {
  it('срезает пробелы и переносы по краям значения', () => {
    // Секрет на GitHub можно сохранить вместе с переносом строки в конце.
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', '\nsb_publishable_test \n')
    vi.stubEnv('VITE_SUPABASE_URL', ' https://example.supabase.co\n')

    expect(env('VITE_SUPABASE_ANON_KEY')).toBe('sb_publishable_test')
    expect(env('VITE_SUPABASE_URL')).toBe('https://example.supabase.co')
    vi.unstubAllEnvs()
  })

  it('значение из одних пробелов и незаданную переменную читает как пустые', () => {
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', ' \n ')
    vi.stubEnv('VITE_SUPABASE_URL', '')

    expect(env('VITE_SUPABASE_ANON_KEY')).toBe(undefined)
    expect(env('VITE_SUPABASE_URL')).toBe(undefined)
    expect(env('VITE_SUPABASE_NOT_SET')).toBe(undefined)
    vi.unstubAllEnvs()
  })
})

describe('getClient', () => {
  // Клиент запоминается после первого вызова, поэтому каждый тест начинает с чистого
  // кэша. Переменные задаются явно: в папке может лежать .env.local с настоящим
  // проектом, и тогда его адрес попал бы в тесты.
  it('без переменных окружения возвращает null', () => {
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', '')
    resetClientCache()

    expect(getClient()).toBe(null)
    vi.unstubAllEnvs()
  })

  it('с переменными окружения возвращает один и тот же клиент', () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'sb_publishable_test')
    resetClientCache()

    // Клиент не ходит в сеть при создании.
    expect(getClient()).toBe(getClient())
    vi.unstubAllEnvs()
  })
})
