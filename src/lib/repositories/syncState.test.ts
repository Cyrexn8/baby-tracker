import { beforeEach, describe, expect, it } from 'vitest'
import { syncStateRepository } from './syncState'
import { clearDatabase } from '../../test/helpers'

describe('syncStateRepository', () => {
  beforeEach(clearDatabase)

  it('по умолчанию устройство не привязано к семье', async () => {
    expect(await syncStateRepository.get()).toEqual({
      familyId: null,
      lastPushAt: null,
      pullCursor: null,
      lastSyncedAt: null,
    })
  })

  it('записывает часть полей, остальные остаются как были', async () => {
    await syncStateRepository.set({ familyId: 'fam-1' })
    await syncStateRepository.set({ pullCursor: '2026-12-02T10:00:00.000Z', lastPushAt: 1000 })

    const state = await syncStateRepository.get()
    expect(state.familyId).toBe('fam-1')
    expect(state.pullCursor).toBe('2026-12-02T10:00:00.000Z')
    expect(state.lastPushAt).toBe(1000)
    expect(state.lastSyncedAt).toBe(null)
  })

  it('перезаписывает значение по тому же ключу', async () => {
    await syncStateRepository.set({ lastPushAt: 1000 })
    await syncStateRepository.set({ lastPushAt: 2000 })

    expect((await syncStateRepository.get()).lastPushAt).toBe(2000)
  })

  it('сброс возвращает значения по умолчанию', async () => {
    await syncStateRepository.set({ familyId: 'fam-1', lastPushAt: 1000, pullCursor: '2026-12-02T10:00:00.000Z', lastSyncedAt: 5000 })

    await syncStateRepository.reset()

    expect(await syncStateRepository.get()).toEqual(syncStateRepository.DEFAULTS)
  })
})
