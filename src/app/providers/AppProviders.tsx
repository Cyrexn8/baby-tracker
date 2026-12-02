import type { ReactNode } from 'react'
import { useEffect } from 'react'
import { Toaster } from 'sonner'
import { SyncProvider } from '../../lib/sync/SyncProvider'
import { SettingsProvider, useSettings } from '../../lib/settings/SettingsProvider'
import { ReminderProvider } from '../../lib/reminders/ReminderProvider'
import { resolveTheme } from '../../lib/theme'
import { ensureFoodsSeeded } from '../../features/feeding/foodCatalog'

function ThemedToaster() {
  const { settings } = useSettings()
  return (
    <Toaster
      theme={resolveTheme(settings?.theme ?? 'system')}
      position="top-center"
      closeButton
      toastOptions={{
        // У кнопки-крестика иначе английская подпись для скринридеров.
        closeButtonAriaLabel: 'Закрыть',
        // Не даём всплывающему сообщению закрыть шапку: внизу и так навигация.
        style: { marginTop: 'calc(env(safe-area-inset-top) + 12px)' },
      }}
    />
  )
}

/** Общие поставщики данных: настройки, напоминания, всплывающие сообщения. */
export function AppProviders({ children }: { children: ReactNode }) {
  // Каталог продуктов досыпается при каждом запуске: сид идемпотентный.
  useEffect(() => {
    ensureFoodsSeeded().catch((error: unknown) => {
      console.error(error)
    })
  }, [])

  return (
    <SyncProvider>
      <SettingsProvider>
        <ReminderProvider>
          {children}
          <ThemedToaster />
        </ReminderProvider>
      </SettingsProvider>
    </SyncProvider>
  )
}
