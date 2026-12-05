import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { KeyRound, LogOut } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../../components/ui/Button'
import { Card, Section } from '../../components/ui/Card'
import { Field } from '../../components/ui/Field'
import { Input } from '../../components/ui/Input'
import { SegmentedControl, type SegmentOption } from '../../components/ui/SegmentedControl'
import { Sheet } from '../../components/ui/Sheet'
import { useSync } from '../../lib/sync/SyncProvider'
import type { SyncEngine } from '../../lib/sync/engine'
import {
  accountFormSchema,
  newPasswordFormSchema,
  resetPasswordFormSchema,
  type AccountFormValues,
  type NewPasswordFormValues,
  type ResetPasswordFormValues,
} from './accountSchema'
import { FamilySection } from './FamilySection'

type AuthMode = 'signIn' | 'signUp'

const AUTH_MODES: readonly SegmentOption<AuthMode>[] = [
  { value: 'signIn', label: 'Вход' },
  { value: 'signUp', label: 'Регистрация' },
]

/** Экраны блока входа: форма, ожидание подтверждения почты и восстановление пароля. */
type AuthView = 'auth' | 'signUpCheck' | 'forgot' | 'forgotCheck'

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
          <AccountRow engine={engine} email={snapshot.user?.email ?? ''} pendingCount={snapshot.pendingCount} />
          <FamilySection engine={engine} snapshot={snapshot} />
        </div>
      )}
    </Section>
  )
}

function AccountRow({ engine, email, pendingCount }: { engine: SyncEngine; email: string; pendingCount: number }) {
  const [busy, setBusy] = useState(false)
  const [changePasswordOpen, setChangePasswordOpen] = useState(false)
  const [signOutOpen, setSignOutOpen] = useState(false)

  const handleSignOut = async (wipeLocalData: boolean) => {
    if (busy) return
    setBusy(true)
    try {
      if (wipeLocalData) {
        await engine.signOut({ wipeLocalData: true })
      } else {
        await engine.signOut()
      }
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
      <Button variant="secondary" size="sm" onClick={() => setChangePasswordOpen(true)}>
        <KeyRound className="h-4 w-4" aria-hidden="true" />
        Сменить пароль
      </Button>
      <Button variant="secondary" size="sm" onClick={() => setSignOutOpen(true)} disabled={busy}>
        <LogOut className="h-4 w-4" aria-hidden="true" />
        Выйти
      </Button>
      <ChangePasswordSheet open={changePasswordOpen} onClose={() => setChangePasswordOpen(false)} engine={engine} />
      <SignOutSheet
        open={signOutOpen}
        onClose={() => setSignOutOpen(false)}
        onSignOut={(wipe) => void handleSignOut(wipe)}
        busy={busy}
        pendingCount={pendingCount}
      />
    </Card>
  )
}

/**
 * Панель выхода: просто выйти или выйти и стереть данные устройства.
 * Стирание затрагивает только это устройство — серверное зеркало остаётся.
 */
function SignOutSheet({
  open,
  onClose,
  onSignOut,
  busy,
  pendingCount,
}: {
  open: boolean
  onClose: () => void
  onSignOut: (wipeLocalData: boolean) => void
  busy: boolean
  pendingCount: number
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Выйти из аккаунта?"
      description="Записи останутся на этом устройстве: снова войдёте — продолжите с того же места."
    >
      {open && (
        <div className="space-y-4">
          {pendingCount > 0 && (
            <p className="text-sm font-medium text-danger" role="alert">
              Ещё не отправлено на сервер: {pendingCount}. При стирании такие записи пропадут безвозвратно.
            </p>
          )}
          <Button className="w-full" onClick={() => onSignOut(false)} disabled={busy}>
            Просто выйти
          </Button>
          <div className="space-y-1">
            <Button variant="danger" className="w-full" onClick={() => onSignOut(true)} disabled={busy}>
              Стереть данные и выйти
            </Button>
            <p className="text-xs text-fg-muted">
              Записи на сервере останутся и вернутся при входе в этот аккаунт. Изменения, не отправленные на сервер,
              будут потеряны. Действие нельзя отменить.
            </p>
          </div>
          <Button variant="ghost" className="w-full" onClick={onClose} disabled={busy}>
            Отмена
          </Button>
        </div>
      )}
    </Sheet>
  )
}

function ChangePasswordSheet({ open, onClose, engine }: { open: boolean; onClose: () => void; engine: SyncEngine }) {
  return (
    <Sheet open={open} onClose={onClose} title="Сменить пароль" description="Придумайте новый пароль для входа.">
      {/* Форма живёт, только пока панель открыта: поля не хранят значения между открытиями. */}
      {open && <ChangePasswordForm engine={engine} onClose={onClose} />}
    </Sheet>
  )
}

function ChangePasswordForm({ engine, onClose }: { engine: SyncEngine; onClose: () => void }) {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<NewPasswordFormValues>({ resolver: zodResolver(newPasswordFormSchema) })

  const onSubmit = async (values: NewPasswordFormValues) => {
    try {
      await engine.updatePassword(values.password)
      toast.success('Пароль обновлён')
      onClose()
    } catch (error) {
      // У SyncError текст уже на русском — показываем как есть.
      toast.error(error instanceof Error ? error.message : 'Не удалось сменить пароль. Попробуйте ещё раз.')
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5">
      <Field label="Новый пароль" error={errors.password?.message}>
        {(control) => <Input {...control} {...register('password')} type="password" autoComplete="new-password" />}
      </Field>
      <div className="flex gap-3">
        <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>
          Отмена
        </Button>
        <Button type="submit" className="flex-1" disabled={isSubmitting}>
          {isSubmitting ? 'Сохранение…' : 'Сохранить'}
        </Button>
      </div>
    </form>
  )
}

function AuthForm({ engine }: { engine: SyncEngine }) {
  const [view, setView] = useState<AuthView>('auth')
  const [pendingEmail, setPendingEmail] = useState('')

  if (view === 'signUpCheck') {
    return (
      <CheckEmailCard
        title="Подтвердите почту"
        text={`Мы отправили письмо на ${pendingEmail}. Перейдите по ссылке в письме, чтобы завершить регистрацию.`}
        onResend={() => engine.resendSignUpConfirmation(pendingEmail)}
        onBack={() => setView('auth')}
      />
    )
  }

  if (view === 'forgotCheck') {
    return (
      <CheckEmailCard
        title="Проверьте почту"
        text={`Мы отправили письмо на ${pendingEmail}. Перейдите по ссылке, чтобы задать новый пароль.`}
        onResend={() => engine.resetPassword(pendingEmail)}
        onBack={() => setView('auth')}
      />
    )
  }

  if (view === 'forgot') {
    return (
      <ForgotPasswordForm
        engine={engine}
        onSent={(email) => {
          setPendingEmail(email)
          setView('forgotCheck')
        }}
        onBack={() => setView('auth')}
      />
    )
  }

  return (
    <SignInUpForm
      engine={engine}
      onForgot={() => setView('forgot')}
      onConfirmationRequired={(email) => {
        setPendingEmail(email)
        setView('signUpCheck')
      }}
    />
  )
}

/**
 * Карточка «идите в почту»: после регистрации с включённым подтверждением
 * и после отправки письма сброса. Повторная отправка — тот же запрос, что
 * и в первый раз.
 */
function CheckEmailCard({
  title,
  text,
  onResend,
  onBack,
}: {
  title: string
  text: string
  onResend: () => Promise<void>
  onBack: () => void
}) {
  const [busy, setBusy] = useState(false)

  const handleResend = async () => {
    if (busy) return
    setBusy(true)
    try {
      await onResend()
      toast.success('Письмо отправлено ещё раз')
    } catch (error) {
      // У SyncError текст уже на русском — показываем как есть.
      toast.error(error instanceof Error ? error.message : 'Не удалось отправить письмо. Попробуйте ещё раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-4">
      <p className="text-sm">
        <span className="block font-bold">{title}</span>
        {text}
      </p>
      <div className="flex flex-col gap-2">
        <Button variant="secondary" onClick={() => void handleResend()} disabled={busy}>
          {busy ? 'Отправляем…' : 'Отправить письмо ещё раз'}
        </Button>
        <Button variant="ghost" onClick={onBack}>
          Вернуться ко входу
        </Button>
      </div>
    </Card>
  )
}

function ForgotPasswordForm({
  engine,
  onSent,
  onBack,
}: {
  engine: SyncEngine
  onSent: (email: string) => void
  onBack: () => void
}) {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetPasswordFormValues>({ resolver: zodResolver(resetPasswordFormSchema) })

  const onSubmit = async (values: ResetPasswordFormValues) => {
    try {
      await engine.resetPassword(values.email)
      onSent(values.email)
    } catch (error) {
      // У SyncError текст уже на русском — показываем как есть.
      toast.error(error instanceof Error ? error.message : 'Не удалось отправить письмо. Попробуйте ещё раз.')
    }
  }

  return (
    <Card>
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
        <p className="text-sm text-fg-muted">Введите email — пришлём ссылку для сброса пароля.</p>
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
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? 'Отправляем…' : 'Отправить ссылку для сброса'}
        </Button>
        <Button type="button" variant="ghost" className="w-full" onClick={onBack}>
          Вернуться ко входу
        </Button>
      </form>
    </Card>
  )
}

function SignInUpForm({
  engine,
  onForgot,
  onConfirmationRequired,
}: {
  engine: SyncEngine
  onForgot: () => void
  onConfirmationRequired: (email: string) => void
}) {
  const [mode, setMode] = useState<AuthMode>('signIn')
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<AccountFormValues>({ resolver: zodResolver(accountFormSchema) })

  const onSubmit = async (values: AccountFormValues) => {
    try {
      if (mode === 'signIn') {
        await engine.signIn(values.email, values.password)
      } else {
        const outcome = await engine.signUp(values.email, values.password)
        // Подтверждение почты включено: входа не будет, пока не открыта ссылка из письма.
        if (outcome === 'confirmationRequired') {
          onConfirmationRequired(values.email)
          return
        }
      }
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
        {mode === 'signIn' && (
          <div className="mt-3 text-center">
            <Button variant="ghost" size="sm" onClick={onForgot}>
              Забыли пароль?
            </Button>
          </div>
        )}
      </Card>
    </div>
  )
}
