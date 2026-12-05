import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { Toaster, toast } from 'sonner'
import { beforeEach, describe, expect, it } from 'vitest'
import { SyncProvider } from '../../lib/sync/SyncProvider'
import type { SyncEngine } from '../../lib/sync/engine'
import { makeSnapshot, stubEngine } from '../../test/stubSyncEngine'
import { ResetPasswordPage } from './ResetPasswordPage'

/**
 * Страница сброса пароля на заглушке движка: состояние после перехода по ссылке
 * (сессия есть) и недействительная ссылка (пользователя нет). useNavigate требует
 * роутера — оборачиваем в MemoryRouter.
 */

beforeEach(() => {
  // Хранилище тостов sonner глобальное между тестами одного файла.
  toast.dismiss()
})

function renderPage(engine: SyncEngine) {
  render(
    <>
      <MemoryRouter initialEntries={['/reset-password']}>
        <SyncProvider engine={engine}>
          <ResetPasswordPage />
        </SyncProvider>
      </MemoryRouter>
      <Toaster />
    </>,
  )
}

describe('ResetPasswordPage', () => {
  it('после перехода по ссылке: форма нового пароля; сохранение вызывает updatePassword и показывает тост', async () => {
    const engine = stubEngine()
    renderPage(engine)
    const user = userEvent.setup()

    await user.type(screen.getByLabelText('Новый пароль'), 'parol-1')
    await user.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(engine.updatePassword).toHaveBeenCalledWith('parol-1'))
    expect(await screen.findByText('Пароль обновлён')).toBeInTheDocument()
  })

  it('ссылка недействительна: предложение запросить сброс снова и кнопка в приложение', () => {
    renderPage(stubEngine(makeSnapshot({ status: 'signedOut', user: null, family: null })))

    expect(screen.getByText(/Ссылка недействительна или устарела/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Открыть приложение' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Новый пароль')).not.toBeInTheDocument()
  })
})
