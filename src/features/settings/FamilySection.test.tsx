import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toaster, toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SyncEngine, SyncSnapshot } from '../../lib/sync/engine'
import { clearDatabase } from '../../test/helpers'
import { makeSnapshot, stubEngine } from '../../test/stubSyncEngine'
import { FamilySection } from './FamilySection'

/**
 * Раздел семьи на заглушке движка: статусная строка, семья, код приглашения
 * и выбор при конфликте. Рендерится напрямую — FamilySection берёт всё из пропов.
 */

beforeEach(async () => {
  await clearDatabase()
  toast.dismiss()
})

/** Подменяет буфер обмена: в jsdom его нет. */
function stubClipboard() {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

function renderSection(engine: SyncEngine, snapshot: SyncSnapshot) {
  render(
    <>
      <FamilySection engine={engine} snapshot={snapshot} />
      <Toaster />
    </>,
  )
}

describe('FamilySection', () => {
  it('нет семьи: создание вызывает createFamily; код « abcd-efg1 » уходит как «ABCDEFG1»', async () => {
    const engine = stubEngine(makeSnapshot({ status: 'noFamily', family: null }))
    renderSection(engine, engine.getSnapshot())
    const user = userEvent.setup()

    // Пустое название не отправляется.
    await user.click(screen.getByRole('button', { name: 'Создать' }))
    expect(await screen.findByText('Введите название семьи')).toBeInTheDocument()
    expect(engine.createFamily).not.toHaveBeenCalled()

    await user.type(screen.getByLabelText('Название семьи'), 'Ивановы')
    await user.click(screen.getByRole('button', { name: 'Создать' }))
    expect(engine.createFamily).toHaveBeenCalledWith('Ивановы')

    await user.type(screen.getByLabelText('Код приглашения'), ' abcd-efg1 ')
    await user.click(screen.getByRole('button', { name: 'Вступить' }))
    expect(engine.joinFamily).toHaveBeenCalledWith('ABCDEFG1')
  })

  it('семья есть: название, участники, код; «Скопировать» кладёт код в буфер; «Новый код» перевыдаёт', async () => {
    const user = userEvent.setup()
    // userEvent.setup() подменяет navigator.clipboard своей заглушкой, поэтому
    // своя ставится строго после setup.
    const writeText = stubClipboard()
    const snapshot = makeSnapshot()
    const engine = stubEngine(snapshot)
    renderSection(engine, snapshot)

    expect(screen.getByText('Ивановы')).toBeInTheDocument()
    expect(screen.getByText('2 участника')).toBeInTheDocument()
    // Участники с email'ами: свой помечен «— вы».
    expect(screen.getByText('a@x.ru')).toBeInTheDocument()
    expect(screen.getByText('b@x.ru')).toBeInTheDocument()
    // «— вы» приглушённым текстом в той же строке, что email вошедшего.
    expect(screen.getByText('— вы')).toBeInTheDocument()
    expect(screen.getByText('a@x.ru').closest('li')).toHaveTextContent('— вы')
    expect(screen.getByText('ABCD-EFG1')).toBeInTheDocument()
    expect(screen.getByText(/Действует до/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Скопировать' }))
    expect(await screen.findByText('Код скопирован')).toBeInTheDocument()
    // В буфер уходит код в том виде, как он показан на экране — с дефисом.
    expect(writeText).toHaveBeenCalledWith('ABCD-EFG1')

    await user.click(screen.getByRole('button', { name: 'Новый код' }))
    expect(engine.rotateInviteCode).toHaveBeenCalledTimes(1)
  })

  it('истёкший код показывается как «Код не выдан» с кнопкой создания', async () => {
    const snapshot = makeSnapshot({
      family: {
        id: 'family-1',
        name: 'Ивановы',
        inviteCode: 'ABCDEFG1',
        inviteExpiresAt: new Date(Date.now() - 3_600_000),
        memberCount: 1,
        memberEmails: [],
      },
    })
    const engine = stubEngine(snapshot)
    renderSection(engine, snapshot)

    expect(screen.getByText('Код не выдан')).toBeInTheDocument()
    expect(screen.queryByText('ABCD-EFG1')).not.toBeInTheDocument()

    await userEvent.setup().click(screen.getByRole('button', { name: 'Создать код приглашения' }))
    expect(engine.rotateInviteCode).toHaveBeenCalledTimes(1)
  })

  it('статусная строка: synced со временем; pending с числом; error с текстом и «Повторить»', async () => {
    const syncedEngine = stubEngine(makeSnapshot({ status: 'synced', lastSyncedAt: new Date(2026, 11, 2, 14, 5) }))
    const { unmount } = render(<FamilySection engine={syncedEngine} snapshot={syncedEngine.getSnapshot()} />)
    expect(screen.getByText(/Сохранено на сервере/)).toBeInTheDocument()
    expect(document.querySelector('time')?.textContent).toBe('14:05')
    unmount()

    const pendingEngine = stubEngine(makeSnapshot({ status: 'pending', pendingCount: 3 }))
    const { unmount: unmountPending } = render(<FamilySection engine={pendingEngine} snapshot={pendingEngine.getSnapshot()} />)
    expect(screen.getByText(/Несохранённых изменений: 3/)).toBeInTheDocument()
    expect(screen.getByText(/Отправятся при появлении сети/)).toBeInTheDocument()
    unmountPending()

    const engine = stubEngine(makeSnapshot({ status: 'error', error: 'Сервер вернул ошибку' }))
    render(<FamilySection engine={engine} snapshot={engine.getSnapshot()} />)
    const user = userEvent.setup()

    expect(screen.getByText(/Не удалось синхронизировать: Сервер вернул ошибку/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Повторить' }))
    expect(engine.syncNow).toHaveBeenCalled()

    // «Синхронизировать» тоже дёргает syncNow…
    await user.click(screen.getByRole('button', { name: 'Синхронизировать' }))
    expect(engine.syncNow).toHaveBeenCalledTimes(2)
  })

  it('во время syncing кнопка «Синхронизировать» заблокирована', () => {
    const engine = stubEngine(makeSnapshot({ status: 'syncing' }))
    render(<FamilySection engine={engine} snapshot={engine.getSnapshot()} />)

    expect(screen.getByText('Синхронизируем…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Синхронизировать' })).toBeDisabled()
  })

  it('решение localVsServer: имена детей; «Объединить» и «Заменить» через подтверждение', async () => {
    const engine = stubEngine(
      makeSnapshot({
        status: 'needsDecision',
        decision: { kind: 'localVsServer', serverChildren: ['Соня', 'Миша'] },
      }),
    )
    renderSection(engine, engine.getSnapshot())
    const user = userEvent.setup()

    expect(screen.getByText(/Соня, Миша/)).toBeInTheDocument()
    // До решения остальная секция скрыта.
    expect(screen.queryByRole('button', { name: 'Синхронизировать' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Объединить' }))
    expect(engine.resolveDecision).toHaveBeenCalledWith('merge')

    await user.click(screen.getByRole('button', { name: 'Заменить данные устройства' }))
    const dialogTitle = screen.getByText('Заменить данные устройства?')
    const dialog = dialogTitle.closest('dialog')
    await waitFor(() => expect(dialog).toHaveAttribute('open'))
    expect(dialog).toHaveTextContent('Действие нельзя отменить')

    await user.click(within(dialog as HTMLElement).getByRole('button', { name: 'Заменить' }))
    expect(engine.resolveDecision).toHaveBeenCalledWith('replace')
  })

  it('решение otherFamily: «Выйти» вызывает signOut-решение', async () => {
    const engine = stubEngine(
      makeSnapshot({
        status: 'needsDecision',
        decision: { kind: 'otherFamily', familyName: 'Первая', unsyncedCount: 2 },
      }),
    )
    renderSection(engine, engine.getSnapshot())
    const user = userEvent.setup()

    expect(screen.getByText(/семьёй «Первая»/)).toBeInTheDocument()
    expect(screen.getByText(/Несохранённых изменений: 2/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Выйти' }))
    expect(engine.resolveDecision).toHaveBeenCalledWith('signOut')
  })
})
