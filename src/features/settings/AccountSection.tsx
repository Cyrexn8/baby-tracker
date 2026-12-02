import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { LogOut } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../../components/ui/Button'
import { Card, Section } from '../../components/ui/Card'
import { Field } from '../../components/ui/Field'
import { Input } from '../../components/ui/Input'
import { SegmentedControl, type SegmentOption } from '../../components/ui/SegmentedControl'
import { useSync } from '../../lib/sync/SyncProvider'
import type { SyncEngine } from '../../lib/sync/engine'
import { accountFormSchema, type AccountFormValues } from './accountSchema'
import { FamilySection } from './FamilySection'

type AuthMode = 'signIn' | 'signUp'

const AUTH_MODES: readonly SegmentOption<AuthMode>[] = [
  { value: 'signIn', label: 'Вход' },
  { value: 'signUp', label: 'Регистрация' },
]

/**
 * «Аккаунт и синхронизация»: вход и регистрация, а после входа — строка
 * с email и раздел семьи. В сборке без переменных окружения секции нет вовсе.
 */
export function AccountSection() {
  const { snapshot, engine } = useSync()

  if (snapshot.status === 'disabled') return null

  return (
    <Section
      title="Аккаунт и синхронизация"
      description={
        snapshot.status === 'signedOut'
          ? 'Данные хранятся только на этом устройстве. Войдите, чтобы сохранить их на сервере и видеть записи с другого устройства.'
          : undefined
      }
    >
      {engine === null || snapshot.status === 'loading' ? (
        <Card>
          <p className="text-sm text-fg-muted" aria-busy="true">
            Проверяем вход…
          </p>
        </Card>
      ) : snapshot.status === 'signedOut' ? (
        <AuthForm engine={engine} />
      ) : (
        <div className="space-y-4">
          <AccountRow engine={engine} email={snapshot.user?.email ?? ''} />
          <FamilySection engine={engine} snapshot={snapshot} />
        </div>
      )}
    </Section>
  )
}

function AccountRow({ engine, email }: { engine: SyncEngine; email: string }) {
  const [busy, setBusy] = useState(false)

  const handleSignOut = async () => {
    if (busy) return
    setBusy(true)
    try {
      await engine.signOut()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось выйти. Попробуйте ещё раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="flex items-center gap-3">
      <p className="min-w-0 flex-1 truncate text-sm">
        <span className="sr-only">Вошли как </span>
        {email}
      </p>
      <Button variant="secondary" size="sm" onClick={() => void handleSignOut()} disabled={busy}>
        <LogOut className="h-4 w-4" aria-hidden="true" />
        Выйти
      </Button>
    </Card>
  )
}

function AuthForm({ engine }: { engine: SyncEngine }) {
  const [mode, setMode] = useState<AuthMode>('signIn')
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<AccountFormValues>({ resolver: zodResolver(accountFormSchema) })

  const onSubmit = async (values: AccountFormValues) => {
    try {
      await (mode === 'signIn' ? engine.signIn(values.email, values.password) : engine.signUp(values.email, values.password))
      // Успех виден без сообщения: снимок движка меняется, форма сменяется разделом семьи.
    } catch (error) {
      // У SyncError текст уже на русском — показываем как есть.
      toast.error(error instanceof Error ? error.message : 'Не удалось выполнить вход. Попробуйте ещё раз.')
    }
  }

  return (
    <div className="space-y-4">
      <SegmentedControl label="Вход или регистрация" value={mode} onChange={setMode} options={AUTH_MODES} />
      <Card>
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
          <Field label="Email" error={errors.email?.message}>
            {(control) => (
              <Input
                {...control}
                {...register('email')}
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="naprimer@mail.ru"
              />
            )}
          </Field>
          <Field label="Пароль" error={errors.password?.message}>
            {(control) => (
              <Input
                {...control}
                {...register('password')}
                type="password"
                autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
              />
            )}
          </Field>
          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? 'Отправляем…' : mode === 'signIn' ? 'Войти' : 'Создать аккаунт'}
          </Button>
        </form>
        <p className="mt-4 text-xs text-fg-muted">
          Забыли пароль? Создайте новый аккаунт и присоединитесь к семье по коду приглашения — данные не потеряются.
        </p>
      </Card>
    </div>
  )
}
