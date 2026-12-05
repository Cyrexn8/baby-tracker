import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BACKUP_TABLES } from '../backup/backup'
import { db } from '../db/db'
import { childProfiles, diapers, files, reminders, settingsRepository, syncStateRepository, type ChildInput } from '../repositories'
import { ensureFoodsSeeded } from '../../features/feeding/foodCatalog'
import { createFakeBackend, type FakeBackend } from '../../test/fakeBackend'
import { at, clearDatabase } from '../../test/helpers'
import { createSyncEngine, type SyncEngine, type SyncStatus } from './engine'

/**
 * Движок проверяется на настоящей базе (fake-indexeddb) с подделкой сервера.
 * vi.useFakeTimers не используется: на нём fake-indexeddb подвисает — ждём vi.waitFor.
 */

const CHILD_INPUT: ChildInput = { name: 'Соня', birthDate: '2026-02-15', avatarColor: '#d95d6e' }
const PASSWORD = 'password-1'

const engines: SyncEngine[] = []

function makeEngine(backend: FakeBackend | null): SyncEngine {
  const engine = createSyncEngine(backend, { debounceMs: 20, pollMs: 60_000 })
  engines.push(engine)
  return engine
}

afterEach(() => {
  for (const engine of engines) engine.stop()
  engines.length = 0
})

beforeEach(clearDatabase)

/** Первый элемент непустого списка: иначе тест падает с понятной причиной. */
function first<T>(rows: T[]): T {
  expect(rows.length).toBeGreaterThan(0)
  return rows[0] as T
}

async function waitStatus(engine: SyncEngine, status: SyncStatus, timeout = 3000): Promise<void> {
  await vi.waitFor(() => expect(engine.getSnapshot().status).toBe(status), { timeout })
}

/** Зарегистрированный пользователь с созданной семьёй и синхронизацией. */
async function signedFamily(backend: FakeBackend, email = 'a@x.ru'): Promise<{ engine: SyncEngine; familyId: string }> {
  const engine = makeEngine(backend)
  await engine.signUp(email, PASSWORD)
  await engine.createFamily('Семья')
  await waitStatus(engine, 'synced')
  const family = engine.getSnapshot().family
  if (family === null) throw new Error('семья не создалась')
  return { engine, familyId: family.id }
}

/** Код приглашения текущей семьи движка. */
async function inviteCodeOf(engine: SyncEngine): Promise<string> {
  await engine.rotateInviteCode()
  const code = engine.getSnapshot().family?.inviteCode
  if (code === null || code === undefined) throw new Error('код приглашения не выдан')
  return code
}

describe('engine', () => {
  it('без backend — disabled, действия ничего не делают', async () => {
    const engine = makeEngine(null)
    engine.start()
    expect(engine.getSnapshot().status).toBe('disabled')

    await engine.signUp('a@x.ru', PASSWORD)
    await engine.signIn('a@x.ru', PASSWORD)
    await engine.signOut()
    await engine.createFamily('Семья')
    await engine.joinFamily('ABCDEFGH')
    await engine.rotateInviteCode()
    await engine.refreshFamily()
    await engine.syncNow()

    expect(engine.getSnapshot().status).toBe('disabled')
    expect(engine.getSnapshot().user).toBeNull()
    expect(engine.getSnapshot().family).toBeNull()
    expect(engines[0]).toBe(engine)
  })

  it('первая отправка: ребёнок и подгузник уходят с family_id, lastPushAt поставлен', async () => {
    const backend = createFakeBackend()
    const child = await childProfiles.add({ ...CHILD_INPUT })
    await diapers.add({ childId: child.id, at: at(2026, 5, 13, 8), type: 'pee' })

    const { engine, familyId } = await signedFamily(backend)

    const serverChildren = backend.rowsOf('children')
    expect(serverChildren).toHaveLength(1)
    expect(serverChildren[0]?.family_id).toBe(familyId)
    expect(serverChildren[0]?.name).toBe('Соня')
    expect(backend.rowsOf('diapers')).toHaveLength(1)
    const state = await syncStateRepository.get()
    expect(state.familyId).toBe(familyId)
    expect(state.lastPushAt).not.toBeNull()
    expect(engine.getSnapshot().pendingCount).toBe(0)
    void child
  })

  it('новое устройство: записи скачаны, сид каталога на сервер не уходит', async () => {
    const backend = createFakeBackend()
    // Устройство A: приложение просидировало каталог, владелец создал семью и напоминание.
    await ensureFoodsSeeded()
    const engineA = (await signedFamily(backend)).engine
    const code = await inviteCodeOf(engineA)
    await reminders.add({ childId: null, title: 'Упражнения', rule: { kind: 'daily', time: '10:00' } })
    await engineA.syncNow()

    // Устройство B: чистая база со своим сидом каталога, вход по коду (« ABCD-EFG1 » грязью).
    await clearDatabase()
    await ensureFoodsSeeded()
    const engineB = makeEngine(backend)
    await engineB.signUp('b@x.ru', PASSWORD)
    expect(engineB.getSnapshot().status).toBe('noFamily')
    const messy = ` ${code.slice(0, 4)}-${code.slice(4)}`.toLowerCase()
    await engineB.joinFamily(messy)

    await waitStatus(engineB, 'synced')

    // Запись с устройства A скачана.
    const localReminders = await db.reminders.toArray()
    expect(localReminders.map((row) => row.title)).toContain('Упражнения')
    // Каталог на сервере — только от устройства A: у всех продуктов один updated_at.
    const serverFoods = backend.rowsOf('foods')
    expect(serverFoods).toHaveLength(26)
    expect(new Set(serverFoods.map((row) => row.updated_at)).size).toBe(1)
    // Устройство привязано, локальные записи (сид) не отправляло.
    const state = await syncStateRepository.get()
    expect(state.familyId).toBe(engineB.getSnapshot().family?.id)
    expect(state.lastPushAt).not.toBeNull()

    // Регрессия: у устройства A был снимок семьи с «1 участник». Ближайшая синхронизация
    // обновляет семью сама, без перезагрузки и ручного «Обновить».
    await engineA.syncNow()
    await vi.waitFor(() => expect(engineA.getSnapshot().family?.memberCount).toBe(2))
    expect(engineA.getSnapshot().family?.memberEmails).toEqual(['a@x.ru', 'b@x.ru'])
  })

  it('приёмка: строка с сервера новее применена, старая или та же версия пропущена', async () => {
    const backend = createFakeBackend()
    const child = await childProfiles.add({ ...CHILD_INPUT })
    const { engine, familyId } = await signedFamily(backend)
    const serverRow = first(backend.rowsOf('children'))

    // Другое устройство обновило ребёнка на сервере.
    const newer = new Date(new Date(String(serverRow.updated_at)).getTime() + 60_000).toISOString()
    backend.putRows(familyId, 'children', [{ ...serverRow, name: 'Соня с сервера', updated_at: newer }])
    await engine.syncNow()
    expect((await childProfiles.get(child.id))?.name).toBe('Соня с сервера')

    // Старая версия и повтор той же версии ничего не меняют.
    const current = first(backend.rowsOf('children'))
    backend.putRows(familyId, 'children', [
      { ...current, name: 'Устаревшая', updated_at: new Date(new Date(String(current.updated_at)).getTime() - 120_000).toISOString() },
      { ...current },
    ])
    await engine.syncNow()
    expect((await childProfiles.get(child.id))?.name).toBe('Соня с сервера')
    void child
  })

  it('устаревшая версия: локальная правка старее серверной — после синхронизации версия с сервера', async () => {
    const backend = createFakeBackend()
    const child = await childProfiles.add({ ...CHILD_INPUT })
    const { engine, familyId } = await signedFamily(backend)
    const serverRow = first(backend.rowsOf('children'))

    // Локальная правка с отставшим updatedAt…
    await db.children.put({ ...child, name: 'Старая локальная правка', updatedAt: new Date(child.updatedAt.getTime() - 60_000) })
    // …и более новая версия от другого устройства.
    backend.putRows(familyId, 'children', [
      { ...serverRow, name: 'Правка с сервера', updated_at: new Date(child.updatedAt.getTime() + 60_000).toISOString() },
    ])
    await engine.syncNow()

    expect((await childProfiles.get(child.id))?.name).toBe('Правка с сервера')
    // Отсталая правка на сервер не уезжала (updatedAt меньше lastPushAt).
    expect(backend.rowsOf('children').map((row) => row.name)).toEqual(['Правка с сервера'])
  })

  it('записи «из будущего» не отправляются', async () => {
    const backend = createFakeBackend()
    const child = await childProfiles.add({ ...CHILD_INPUT })
    await diapers.add({ childId: child.id, at: at(2026, 5, 13, 8), type: 'pee' })
    const { engine } = await signedFamily(backend)

    const future = new Date(Date.now() + 3_600_000)
    await db.diapers.put({
      id: 'from-the-future',
      createdAt: future,
      updatedAt: future,
      deletedAt: null,
      childId: child.id,
      at: future,
      type: 'pee',
      note: '',
    })

    await engine.syncNow()

    expect(engine.getSnapshot().status).toBe('synced')
    expect(backend.rowsOf('diapers')).toHaveLength(1)
    expect(backend.rowsOf('diapers')[0]?.id).not.toBe('from-the-future')
  })

  it('курсор: вторая приёмка запрашивает since на 60 секунд меньше курсора', async () => {
    const backend = createFakeBackend()
    const child = await childProfiles.add({ ...CHILD_INPUT })
    const { engine, familyId } = await signedFamily(backend)
    expect(backend.pulls.every((pull) => pull.since === null)).toBe(true)

    const serverChild = first(backend.rowsOf('children'))
    const diaperTime = at(2026, 5, 13, 8).toISOString()
    const serverDiaperId = crypto.randomUUID()
    backend.putRows(familyId, 'diapers', [
      {
        id: serverDiaperId,
        family_id: familyId,
        child_id: serverChild.id,
        at: diaperTime,
        type: 'pee',
        note: '',
        created_at: diaperTime,
        updated_at: diaperTime,
        deleted_at: null,
        modified_at: '',
      },
    ])
    await engine.syncNow()
    expect((await db.diapers.toArray()).map((row) => row.id)).toContain(serverDiaperId)

    const cursor = (await syncStateRepository.get()).pullCursor
    if (cursor === null) throw new Error('курсор приёмки не сохранился')
    expect(cursor).toBe(first(backend.rowsOf('diapers').filter((row) => row.id === serverDiaperId)).modified_at)

    await engine.syncNow()
    // Приёмка идёт по всем таблицам; смотрим именно запрос по diapers.
    const diaperPulls = backend.pulls.filter((pull) => pull.table === 'diapers')
    expect(diaperPulls.length).toBeGreaterThanOrEqual(2)
    expect(diaperPulls[diaperPulls.length - 1]?.since).toBe(new Date(new Date(cursor).getTime() - 60_000).toISOString())
    void child
  })

  it('обрыв сети: pending, lastPushAt не меняется; после возврата сети запись уходит', async () => {
    const backend = createFakeBackend()
    const child = await childProfiles.add({ ...CHILD_INPUT })
    const { engine } = await signedFamily(backend)
    const pushedAt = (await syncStateRepository.get()).lastPushAt
    if (pushedAt === null) throw new Error('lastPushAt не сохранился')

    backend.offline = true
    await diapers.add({ childId: child.id, at: at(2026, 5, 13, 9), type: 'pee' })
    await engine.syncNow()

    expect(engine.getSnapshot().status).toBe('pending')
    expect(engine.getSnapshot().error).toBeNull()
    expect((await syncStateRepository.get()).lastPushAt).toBe(pushedAt)
    expect(backend.rowsOf('diapers')).toHaveLength(0)

    backend.offline = false
    await engine.syncNow()
    await waitStatus(engine, 'synced')
    expect(backend.rowsOf('diapers')).toHaveLength(1)
    expect((await syncStateRepository.get()).lastPushAt).not.toBe(pushedAt)
  })

  it('сбой скачивания фотографии: курсор не двигается, файл не применён; после исправления — с байтами', async () => {
    const backend = createFakeBackend()
    const photo = await files.add(new TextEncoder().encode('старые байты').buffer as ArrayBuffer, {
      name: 'photo.jpg',
      mimeType: 'image/jpeg',
    })
    const { engine, familyId } = await signedFamily(backend)
    const path = `${familyId}/${photo.id}`
    expect(backend.fileOf(path)).toBeDefined()
    const serverFile = first(backend.rowsOf('files'))

    // Другое устройство положило новые байты и обновило метаданные.
    await backend.uploadFile(path, new Blob(['новые байты']), 'image/jpeg')
    backend.putRows(familyId, 'files', [
      { ...serverFile, updated_at: new Date(new Date(String(serverFile.updated_at)).getTime() + 60_000).toISOString() },
    ])
    const cursorBefore = (await syncStateRepository.get()).pullCursor

    backend.failNextDownload = true
    await engine.syncNow()

    expect(engine.getSnapshot().status).toBe('error')
    expect(engine.getSnapshot().error).toBe('Не удалось скачать фотографию')
    expect((await syncStateRepository.get()).pullCursor).toBe(cursorBefore)
    const broken = await db.files.get(photo.id)
    expect(broken).toBeDefined()
    expect(new TextDecoder().decode(broken?.data)).toBe('старые байты')

    backend.failNextDownload = false
    await engine.syncNow()
    await waitStatus(engine, 'synced')
    const fixed = await db.files.get(photo.id)
    expect(fixed).toBeDefined()
    expect(new TextDecoder().decode(fixed?.data)).toBe('новые байты')
    expect((await syncStateRepository.get()).pullCursor).not.toBeNull()
  })

  it('хуки Dexie: запись через репозиторий уходит на сервер после debounce сама', async () => {
    const backend = createFakeBackend()
    const { engine, familyId } = await signedFamily(backend)
    engine.start()
    await waitStatus(engine, 'synced')

    await childProfiles.add({ ...CHILD_INPUT })

    await vi.waitFor(
      () => {
        expect(backend.pushes.filter((table) => table === 'children').length).toBeGreaterThanOrEqual(1)
      },
      { timeout: 3000 },
    )
    expect(
      backend.rowsOf('children').some((row) => row.family_id === familyId && row.name === 'Соня'),
    ).toBe(true)
  })

  it('решение localVsServer: имена детей с сервера; merge собирает обе стороны', async () => {
    const backend = createFakeBackend()
    // Устройство A: семья «Ивановы» и ребёнок на сервере.
    const engineA = makeEngine(backend)
    await engineA.signUp('a@x.ru', PASSWORD)
    await engineA.createFamily('Ивановы')
    await childProfiles.add({ ...CHILD_INPUT })
    await engineA.syncNow()
    await waitStatus(engineA, 'synced')

    // Устройство B: чистая база со своим локальным ребёнком, вход в тот же аккаунт.
    await clearDatabase()
    await childProfiles.add({ name: 'Миша', birthDate: '2025-01-10', avatarColor: '#2e75b5' })
    const engineB = makeEngine(backend)
    await engineB.signIn('a@x.ru', PASSWORD)

    await waitStatus(engineB, 'needsDecision')
    const decision = engineB.getSnapshot().decision
    if (decision?.kind !== 'localVsServer') throw new Error(`решение не то: ${String(decision?.kind)}`)
    expect(decision.serverChildren).toEqual(['Соня'])

    await engineB.resolveDecision('merge')
    await waitStatus(engineB, 'synced')

    expect(backend.rowsOf('children').map((row) => row.name).sort()).toEqual(['Миша', 'Соня'])
    expect((await childProfiles.list()).map((child) => child.name).sort()).toEqual(['Миша', 'Соня'])
    expect((await settingsRepository.get()).onboardingDone).toBe(true)
  })

  it('решение localVsServer: replace стирает локальные данные и ставит данные семьи', async () => {
    const backend = createFakeBackend()
    const engineA = makeEngine(backend)
    await engineA.signUp('a@x.ru', PASSWORD)
    await engineA.createFamily('Ивановы')
    await childProfiles.add({ ...CHILD_INPUT })
    await engineA.syncNow()
    await waitStatus(engineA, 'synced')

    await clearDatabase()
    await childProfiles.add({ name: 'Миша', birthDate: '2025-01-10', avatarColor: '#2e75b5' })
    const engineB = makeEngine(backend)
    await engineB.signIn('a@x.ru', PASSWORD)
    await waitStatus(engineB, 'needsDecision')

    await engineB.resolveDecision('replace')
    await waitStatus(engineB, 'synced')

    // Локальные данные заменились семейными.
    expect((await childProfiles.list()).map((child) => child.name)).toEqual(['Соня'])
    expect(backend.rowsOf('children').map((row) => row.name)).toEqual(['Соня'])
    expect((await settingsRepository.get()).onboardingDone).toBe(true)
    const state = await syncStateRepository.get()
    expect(state.familyId).toBe(engineB.getSnapshot().family?.id)
    expect(state.pullCursor).not.toBeNull()
  })

  it('решение otherFamily: signOut не трогает локальные данные', async () => {
    const backend = createFakeBackend()
    const engine = makeEngine(backend)
    // Устройство в семье «Первая» с ребёнком.
    await engine.signUp('a@x.ru', PASSWORD)
    await engine.createFamily('Первая')
    const child = await childProfiles.add({ ...CHILD_INPUT })
    await engine.syncNow()
    await waitStatus(engine, 'synced')

    // Второй аккаунт создаёт на этом же устройстве свою семью.
    await engine.signOut()
    await engine.signUp('b@x.ru', PASSWORD)
    expect(engine.getSnapshot().status).toBe('noFamily')
    await engine.createFamily('Вторая')
    await waitStatus(engine, 'synced')
    const secondFamilyId = engine.getSnapshot().family?.id
    await engine.signOut()

    // Локальная правка остаётся несохранённой…
    await diapers.add({ childId: child.id, at: at(2026, 5, 13, 9), type: 'pee' })
    // …и вход в аккаунт первой семьи даёт конфликт привязки.
    await engine.signIn('a@x.ru', PASSWORD)
    await waitStatus(engine, 'needsDecision')

    const decision = engine.getSnapshot().decision
    if (decision?.kind !== 'otherFamily') throw new Error(`решение не то: ${String(decision?.kind)}`)
    expect(decision.familyName).toBe('Первая')
    expect(decision.unsyncedCount).toBeGreaterThan(0)

    await engine.resolveDecision('signOut')
    expect(engine.getSnapshot().status).toBe('signedOut')
    // Данные и привязка к второй семье не тронуты.
    expect((await childProfiles.get(child.id))?.name).toBe('Соня')
    expect((await syncStateRepository.get()).familyId).toBe(secondFamilyId)
  })

  it('обычный signOut: данные и привязка остаются на устройстве', async () => {
    const backend = createFakeBackend()
    const child = await childProfiles.add({ ...CHILD_INPUT })
    const { engine } = await signedFamily(backend)

    await engine.signOut()

    expect(engine.getSnapshot().status).toBe('signedOut')
    expect((await childProfiles.get(child.id))?.name).toBe('Соня')
    expect((await syncStateRepository.get()).familyId).not.toBeNull()
    expect(await settingsRepository.get()).not.toEqual(settingsRepository.DEFAULTS)
  })

  it('signOut со стиранием: сервер вышел, записи, настройки и привязка стёрты', async () => {
    const backend = createFakeBackend()
    await childProfiles.add({ ...CHILD_INPUT })
    const { engine } = await signedFamily(backend)
    const signOutSpy = vi.spyOn(backend.auth, 'signOut')

    await engine.signOut({ wipeLocalData: true })

    expect(signOutSpy).toHaveBeenCalledTimes(1)
    expect(engine.getSnapshot().status).toBe('signedOut')
    for (const table of BACKUP_TABLES) {
      expect(await db.table(table).count()).toBe(0)
    }
    expect(await settingsRepository.get()).toEqual(settingsRepository.DEFAULTS)
    expect(await syncStateRepository.get()).toEqual(syncStateRepository.DEFAULTS)
  })

  it('signOut со стиранием при недоступном сервере: бросает и ничего не стирает', async () => {
    const backend = createFakeBackend()
    const child = await childProfiles.add({ ...CHILD_INPUT })
    const { engine } = await signedFamily(backend)

    backend.offline = true
    await expect(engine.signOut({ wipeLocalData: true })).rejects.toThrow('Нет связи с сервером')

    // Выход не прошёл — данные и привязка не тронуты.
    expect((await childProfiles.get(child.id))?.name).toBe('Соня')
    expect((await syncStateRepository.get()).familyId).not.toBeNull()
    expect(engine.getSnapshot().user).not.toBeNull()
    void child
  })

  it('signUp и signIn: ошибки пробрасываются с русским текстом; успех даёт семью в снимке', async () => {
    const backend = createFakeBackend()
    const engine = makeEngine(backend)

    await expect(engine.signIn('nobody@x.ru', PASSWORD)).rejects.toThrow('Неверный email или пароль')
    await engine.signUp('a@x.ru', PASSWORD)
    await expect(engine.signUp('a@x.ru', PASSWORD)).rejects.toThrow('Аккаунт с таким email уже есть — войдите')
    await expect(engine.signIn('a@x.ru', 'совсем-другой-пароль')).rejects.toThrow('Неверный email или пароль')

    await engine.signIn('a@x.ru', PASSWORD)
    await engine.createFamily('Семья')
    await waitStatus(engine, 'synced')

    expect(engine.getSnapshot().family?.name).toBe('Семья')
    expect(engine.getSnapshot().user?.email).toBe('a@x.ru')
  })

  it('signUp при включённом подтверждении почты: confirmationRequired, пользователя в снимке нет', async () => {
    const backend = createFakeBackend()
    // Письмо-подтверждение включено на сервере: сессии при регистрации не выдаётся.
    backend.auth.signUp = async () => 'confirmationRequired'
    const engine = makeEngine(backend)

    const outcome = await engine.signUp('a@x.ru', PASSWORD)

    expect(outcome).toBe('confirmationRequired')
    expect(engine.getSnapshot().user).toBeNull()
  })

  it('переход по ссылке сброса пароля (PASSWORD_RECOVERY): пользователь установлен', async () => {
    const backend = createFakeBackend()
    // Привязка уйдёт в pending из-за сети, но пользователя это не трогает.
    backend.offline = true
    const engine = makeEngine(backend)
    engine.start()
    await waitStatus(engine, 'signedOut')

    backend.emitAuth('PASSWORD_RECOVERY', { user: { id: 'user-9', email: 'a@x.ru' } })

    expect(engine.getSnapshot().user?.email).toBe('a@x.ru')
  })

  it('updatePassword доходит до backend: вход со старым паролем больше не работает', async () => {
    const backend = createFakeBackend()
    const engine = makeEngine(backend)
    await engine.signUp('a@x.ru', PASSWORD)

    await engine.updatePassword('parol-2')

    await expect(engine.signIn('a@x.ru', PASSWORD)).rejects.toThrow('Неверный email или пароль')
    await engine.signIn('a@x.ru', 'parol-2')
    expect(engine.getSnapshot().user?.email).toBe('a@x.ru')
  })

  it('вход без семьи — статус noFamily', async () => {
    const backend = createFakeBackend()
    const engine = makeEngine(backend)

    await engine.signUp('a@x.ru', PASSWORD)

    expect(engine.getSnapshot().status).toBe('noFamily')
    expect(engine.getSnapshot().family).toBeNull()
    expect(engine.getSnapshot().user?.email).toBe('a@x.ru')
  })

  it('новое устройство входит в семью, где уже есть ребёнок: скачивает всё без вопроса', async () => {
    const backend = createFakeBackend()
    // Устройство A: семья, ребёнок, запись и сид каталога — всё на сервере.
    await ensureFoodsSeeded()
    const engineA = makeEngine(backend)
    await engineA.signUp('a@x.ru', PASSWORD)
    await engineA.createFamily('Ивановы')
    const child = await childProfiles.add({ ...CHILD_INPUT })
    await diapers.add({ childId: child.id, at: at(2026, 5, 13, 8), type: 'pee' })
    await engineA.syncNow()
    await waitStatus(engineA, 'synced')
    const code = await inviteCodeOf(engineA)

    // Устройство B: чистая база, в ней только свой сид каталога. Вход по коду.
    await clearDatabase()
    await ensureFoodsSeeded()
    const engineB = makeEngine(backend)
    await engineB.signUp('b@x.ru', PASSWORD)
    await engineB.joinFamily(code)

    await waitStatus(engineB, 'synced')
    expect(engineB.getSnapshot().decision).toBeNull()
    expect((await childProfiles.list()).map((row) => row.name)).toEqual(['Соня'])
    expect((await db.diapers.toArray()).map((row) => row.childId)).toEqual([child.id])
    // Сид каталога устройства B на сервер не уехал: там 26 продуктов от устройства A.
    expect(backend.rowsOf('foods')).toHaveLength(26)
  })

  it('запуск без сети: pending; после возврата сети синхронизация проходит сама', async () => {
    const backend = createFakeBackend()
    const child = await childProfiles.add({ ...CHILD_INPUT })
    await signedFamily(backend)

    // Новый запуск приложения с тем же входом, но без сети.
    backend.offline = true
    const restarted = makeEngine(backend)
    restarted.start()
    await waitStatus(restarted, 'pending')
    expect(restarted.getSnapshot().family).toBeNull()

    await diapers.add({ childId: child.id, at: at(2026, 5, 13, 9), type: 'pee' })
    backend.offline = false
    // Так действует событие online.
    await restarted.syncNow()
    await waitStatus(restarted, 'synced')

    expect(backend.rowsOf('diapers')).toHaveLength(1)
    // Семья уточнилась после первой же успешной синхронизации.
    await vi.waitFor(() => expect(restarted.getSnapshot().family?.name).toBe('Семья'))
  })

  it('решение otherFamily: replace ставит данные новой семьи вместо старых', async () => {
    const backend = createFakeBackend()
    const engine = makeEngine(backend)
    await engine.signUp('a@x.ru', PASSWORD)
    await engine.createFamily('Первая')
    const firstFamilyId = engine.getSnapshot().family?.id
    await childProfiles.add({ ...CHILD_INPUT })
    await engine.syncNow()
    await waitStatus(engine, 'synced')

    // Другой аккаунт на этом же устройстве создаёт свою семью.
    await engine.signOut()
    await engine.signUp('b@x.ru', PASSWORD)
    await engine.createFamily('Вторая')
    await waitStatus(engine, 'synced')
    await engine.signOut()

    // Вход в первый аккаунт: устройство привязано ко второй семье.
    await engine.signIn('a@x.ru', PASSWORD)
    await waitStatus(engine, 'needsDecision')
    await expect(engine.resolveDecision('merge')).rejects.toThrow('Такое действие для этой ситуации недоступно')

    await engine.resolveDecision('replace')
    await waitStatus(engine, 'synced')

    expect(engine.getSnapshot().decision).toBeNull()
    expect((await childProfiles.list()).map((row) => row.name)).toEqual(['Соня'])
    expect((await syncStateRepository.get()).familyId).toBe(firstFamilyId)
  })
})
