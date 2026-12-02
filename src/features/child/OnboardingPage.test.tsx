import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { toast } from 'sonner'
import { SettingsProvider } from '../../lib/settings/SettingsProvider'
import { SyncProvider } from '../../lib/sync/SyncProvider'
import type { SyncEngine } from '../../lib/sync/engine'
import { makeSnapshot, stubEngine } from '../../test/stubSyncEngine'
import { clearDatabase } from '../../test/helpers'
import { OnboardingPage } from './OnboardingPage'

function renderWelcome(engine: SyncEngine) {
  return render(
    <MemoryRouter>
      <SyncProvider engine={engine}>
        <SettingsProvider>
          <OnboardingPage />
        </SettingsProvider>
      </SyncProvider>
    </MemoryRouter>,
  )
}

describe('OnboardingPage', () => {
  beforeEach(async () => {
    toast.dismiss()
    await clearDatabase()
  })

  it('на первом экране есть вход в аккаунт: второму родителю иначе в настройки не попасть', () => {
    renderWelcome(stubEngine(makeSnapshot({ status: 'signedOut', user: null, family: null })))

    expect(screen.getByRole('button', { name: 'Начать' })).toBeInTheDocument()
    expect(screen.getByText('Аккаунт и синхронизация')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Войти' })).toBeInTheDocument()
  })

  it('без настроенного сервера блок аккаунта не показывается', () => {
    renderWelcome(stubEngine(makeSnapshot({ status: 'disabled', user: null, family: null })))

    expect(screen.getByRole('button', { name: 'Начать' })).toBeInTheDocument()
    expect(screen.queryByText('Аккаунт и синхронизация')).not.toBeInTheDocument()
  })
})
