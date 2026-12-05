import { vi } from 'vitest'
import type { SyncEngine, SyncSnapshot } from '../lib/sync/engine'
import type { SyncSignUpOutcome } from '../lib/supabase/errors'

/**
 * Заглушки движка синхронизации для тестов экрана: снимок с нужным состоянием
 * и функции-шпионы. Настоящий движок и база не нужны — проверяется только разметка.
 */

/** Снимок «по умолчанию»: вошедший пользователь с семьёй и свежим кодом. */
export function makeSnapshot(patch: Partial<SyncSnapshot> = {}): SyncSnapshot {
  return {
    status: 'synced',
    user: { id: 'user-1', email: 'a@x.ru' },
    family: {
      id: 'family-1',
      name: 'Ивановы',
      inviteCode: 'ABCDEFG1',
      inviteExpiresAt: new Date(Date.now() + 86_400_000),
      memberCount: 2,
      memberEmails: ['a@x.ru', 'b@x.ru'],
    },
    decision: null,
    pendingCount: 0,
    lastSyncedAt: null,
    error: null,
    ...patch,
  }
}

/** Движок-заглушка: снимок возвращается как есть, действия — vi.fn(). */
export function stubEngine(snapshot: SyncSnapshot = makeSnapshot(), overrides: Partial<SyncEngine> = {}): SyncEngine {
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    start: vi.fn(),
    stop: vi.fn(),
    syncNow: vi.fn(async () => {}),
    signUp: vi.fn(async (): Promise<SyncSignUpOutcome> => 'signedIn'),
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    resetPassword: vi.fn(async () => {}),
    resendSignUpConfirmation: vi.fn(async () => {}),
    updatePassword: vi.fn(async () => {}),
    createFamily: vi.fn(async () => {}),
    joinFamily: vi.fn(async () => {}),
    rotateInviteCode: vi.fn(async () => {}),
    refreshFamily: vi.fn(async () => {}),
    resolveDecision: vi.fn(async () => {}),
    ...overrides,
  }
}
