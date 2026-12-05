import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toaster, toast } from 'sonner'
import { beforeEach, describe, expect, it } from 'vitest'
import { SyncProvider } from '../../lib/sync/SyncProvider'
import { createSyncEngine } from '../../lib/sync/engine'
import type { SyncEngine } from '../../lib/sync/engine'
import { SyncError } from '../../lib/supabase/errors'
import { createFakeBackend } from '../../test/fakeBackend'
import { clearDatabase } from '../../test/helpers'
import { makeSnapshot, stubEngine } from '../../test/stubSyncEngine'
import { AccountSection } from './AccountSection'

/**
 * Экран аккаунта на заглушке движка (кроме сценария с настоящим движком
 * и подделкой сервера): проверяется разметка состояний и вызовы действий.
 */

beforeEach(async () => {
  await clearDatabase()
  // Хранилище тостов sonner глобальное между тестами одного файла.
  toast.dismiss()
})

function renderSection(engine: SyncEngine) {
  render(
    <>
      <SyncProvider engine={engine}>
        <AccountSection />
      </SyncProvider>
      <Toaster />
    </>,
  )
}

describe('AccountSection', () => {
  it('без входа: форма; «Регистрация» меняет подпись кнопки; значения уходят в signIn/signUp', async () => {
    const engine = stubEngine(makeSnapshot({ status: 'signedOut', user: null, family: null }))
    renderSection(engine)
    const user = userEvent.setup()

    expect(screen.getByLabelText('Email')).toBeInTheDocument()
    expect(screen.getByLabelText('Пароль')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Войти' })).toBeInTheDocument()

    await user.type(screen.getByLabelText('Email'), 'a@x.ru')
    await user.type(screen.getByLabelText('Пароль'), 'parol-1')
    await user.click(screen.getByRole('button', { name: 'Войти' }))
    await waitFor(() => expect(engine.signIn).toHaveBeenCalledWith('a@x.ru', 'parol-1'))

    await user.click(screen.getByRole('button', { name: 'Регистрация' }))
    expect(screen.getByRole('button', { name: 'Создать аккаунт' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Создать аккаунт' }))
    await waitFor(() => expect(engine.signUp).toHaveBeenCalledWith('a@x.ru', 'parol-1'))
  })

  it('пароль короче 6 символов — русская ошибка, отправки нет', async () => {
    const engine = stubEngine(makeSnapshot({ status: 'signedOut', user: null, family: null }))
    renderSection(engine)
    const user = userEvent.setup()

    await user.type(screen.getByLabelText('Email'), 'a@x.ru')
    await user.type(screen.getByLabelText('Пароль'), '123')
    await user.click(screen.getByRole('button', { name: 'Войти' }))

    expect(await screen.findByText('Пароль — минимум 6 символов')).toBeInTheDocument()
    expect(engine.signIn).not.toHaveBeenCalled()
    expect(engine.signUp).not.toHaveBeenCalled()
  })

  it('ошибка входа — текст ошибки в сообщении', async () => {
    const engine = stubEngine(makeSnapshot({ status: 'signedOut', user: null, family: null }), {
      signIn: async () => {
        throw new SyncError('Неверный email или пароль', 'auth')
      },
    })
    renderSection(engine)
    const user = userEvent.setup()

    await user.type(screen.getByLabelText('Email'), 'a@x.ru')
    await user.type(screen.getByLabelText('Пароль'), 'parol-1')
    await user.click(screen.getByRole('button', { name: 'Войти' }))

    expect(await screen.findByText('Неверный email или пароль')).toBeInTheDocument()
  })

  it('после входа — email на месте; «Выйти» открывает панель, «Просто выйти» выходит без стирания', async () => {
    const engine = stubEngine()
    renderSection(engine)
    const user = userEvent.setup()

    // Email вошедшего — в строке «Вошли как»; теперь он есть и в списке участников семьи,
    // поэтому ищем именно строку входа.
    expect(screen.getByText('Вошли как', { exact: false }).closest('p')).toHaveTextContent('a@x.ru')
    await user.click(screen.getByRole('button', { name: 'Выйти' }))

    expect(screen.getByText('Выйти из аккаунта?')).toBeInTheDocument()
    expect(engine.signOut).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Просто выйти' }))
    await waitFor(() => expect(engine.signOut).toHaveBeenCalledTimes(1))
    expect(engine.signOut).toHaveBeenCalledWith()
  })

  it('«Стереть данные и выйти» вызывает signOut со стиранием данных', async () => {
    const engine = stubEngine()
    renderSection(engine)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Выйти' }))
    await user.click(screen.getByRole('button', { name: 'Стереть данные и выйти' }))

    await waitFor(() => expect(engine.signOut).toHaveBeenCalledWith({ wipeLocalData: true }))
  })

  it('несохранённые изменения — предупреждение с числом; «Отмена» закрывает панель без выхода', async () => {
    const engine = stubEngine(makeSnapshot({ pendingCount: 3 }))
    renderSection(engine)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Выйти' }))
    expect(screen.getByText(/Ещё не отправлено на сервер: 3/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Отмена' }))
    expect(screen.queryByRole('button', { name: 'Просто выйти' })).not.toBeInTheDocument()
    expect(engine.signOut).not.toHaveBeenCalled()
  })

  it('disabled — секция ничего не рисует', () => {
    renderSection(stubEngine(makeSnapshot({ status: 'disabled' })))

    expect(screen.queryByText('Аккаунт и синхронизация')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
  })

  it('loading — «Проверяем вход…» без формы', () => {
    renderSection(stubEngine(makeSnapshot({ status: 'loading', user: null, family: null })))

    expect(screen.getByText('Проверяем вход…')).toBeInTheDocument()
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
  })

  it('«Забыли пароль?» — форма сброса; отправка вызывает resetPassword и показывает «Проверьте почту»', async () => {
    const engine = stubEngine(makeSnapshot({ status: 'signedOut', user: null, family: null }))
    renderSection(engine)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Забыли пароль?' }))
    await user.type(screen.getByLabelText('Email'), 'a@x.ru')
    await user.click(screen.getByRole('button', { name: 'Отправить ссылку для сброса' }))

    await waitFor(() => expect(engine.resetPassword).toHaveBeenCalledWith('a@x.ru'))
    expect(await screen.findByText('Проверьте почту')).toBeInTheDocument()
    expect(screen.getByText(/Мы отправили письмо на a@x\.ru/)).toBeInTheDocument()
  })

  it('регистрация с подтверждением почты: «Подтвердите почту»; повторная отправка; возврат ко входу', async () => {
    const engine = stubEngine(makeSnapshot({ status: 'signedOut', user: null, family: null }), {
      signUp: async () => 'confirmationRequired',
    })
    renderSection(engine)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Регистрация' }))
    await user.type(screen.getByLabelText('Email'), 'a@x.ru')
    await user.type(screen.getByLabelText('Пароль'), 'parol-1')
    await user.click(screen.getByRole('button', { name: 'Создать аккаунт' }))

    expect(await screen.findByText('Подтвердите почту')).toBeInTheDocument()
    expect(screen.getByText(/Мы отправили письмо на a@x\.ru/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Отправить письмо ещё раз' }))
    await waitFor(() => expect(engine.resendSignUpConfirmation).toHaveBeenCalledWith('a@x.ru'))

    await user.click(screen.getByRole('button', { name: 'Вернуться ко входу' }))
    expect(screen.getByRole('button', { name: 'Войти' })).toBeInTheDocument()
  })

  it('смена пароля: панель открывается; сохранение вызывает updatePassword и показывает тост', async () => {
    const engine = stubEngine()
    renderSection(engine)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Сменить пароль' }))
    await user.type(screen.getByLabelText('Новый пароль'), 'parol-2')
    await user.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => expect(engine.updatePassword).toHaveBeenCalledWith('parol-2'))
    expect(await screen.findByText('Пароль обновлён')).toBeInTheDocument()
  })

  it('настоящий движок с подделкой сервера: регистрация → семья → название и код на экране', async () => {
    renderSection(createSyncEngine(createFakeBackend()))
    const user = userEvent.setup()

    // Регистрация: форма появляется после проверки сессии.
    await user.click(await screen.findByRole('button', { name: 'Регистрация' }))
    await user.type(screen.getByLabelText('Email'), 'a@x.ru')
    await user.type(screen.getByLabelText('Пароль'), 'parol-1')
    await user.click(screen.getByRole('button', { name: 'Создать аккаунт' }))

    // После входа семьи нет — карточки создания и вступления.
    await screen.findByText('Создать семью')
    await user.type(screen.getByLabelText('Название семьи'), 'Ивановы')
    await user.click(screen.getByRole('button', { name: 'Создать' }))

    // Семья появилась, код ещё не выдан — создаём. В алфавите кода есть цифры 2–9.
    await screen.findByText('Ивановы')
    await user.click(await screen.findByRole('button', { name: 'Создать код приглашения' }))
    expect(await screen.findByText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)).toBeInTheDocument()
    expect(screen.getByText(/Действует до/)).toBeInTheDocument()
  })
})
