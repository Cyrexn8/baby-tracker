import { useForm } from 'react-hook-form'
import type { ReactNode } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { ROUTES } from '../../app/nav'
import { withBase } from '../../lib/base'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Field } from '../../components/ui/Field'
import { Input } from '../../components/ui/Input'
import { useSync } from '../../lib/sync/SyncProvider'
import type { SyncEngine } from '../../lib/sync/engine'
import { newPasswordFormSchema, type NewPasswordFormValues } from './accountSchema'

/**
 * Страница сброса пароля: сюда ведёт ссылка из письма. Отдельная страница без
 * шапки приложения — пользователь приходит по ссылке, возможно с другого
 * устройства, где детей и настроек ещё нет.
 */
export function ResetPasswordPage() {
  const navigate = useNavigate()
  const { snapshot, engine } = useSync()

  if (engine === null || snapshot.status === 'loading') {
    return (
      <PageShell>
        <Card className="w-full max-w-sm">
          <p className="text-sm text-fg-muted" aria-busy="true">
            Проверяем вход…
          </p>
        </Card>
      </PageShell>
    )
  }

  // Ссылка просрочена или уже использована: сессии нет — сброс надо запросить заново.
  if (snapshot.user === null) {
    return (
      <PageShell>
        <Card className="w-full max-w-sm space-y-4">
          <p className="text-sm">
            <span className="block font-bold">Ссылка недействительна</span>
            Ссылка недействительна или устарела. Запросите сброс пароля ещё раз в настройках аккаунта.
          </p>
          <Button className="w-full" onClick={() => navigate(ROUTES.today)}>
            Открыть приложение
          </Button>
        </Card>
      </PageShell>
    )
  }

  return (
    <PageShell>
      <Card className="w-full max-w-sm">
        <NewPasswordForm
          engine={engine}
          onSaved={() => navigate(ROUTES.today)}
        />
      </Card>
    </PageShell>
  )
}

function PageShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 py-10">
      <img src={withBase('icons/icon.svg')} alt="" className="h-14 w-14 rounded-2xl shadow-lg" />
      {children}
    </div>
  )
}

function NewPasswordForm({ engine, onSaved }: { engine: SyncEngine; onSaved: () => void }) {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<NewPasswordFormValues>({ resolver: zodResolver(newPasswordFormSchema) })

  const onSubmit = async (values: NewPasswordFormValues) => {
    try {
      await engine.updatePassword(values.password)
      toast.success('Пароль обновлён')
      onSaved()
    } catch (error) {
      // У SyncError текст уже на русском — показываем как есть.
      toast.error(error instanceof Error ? error.message : 'Не удалось сменить пароль. Попробуйте ещё раз.')
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      <h1 className="text-lg font-bold leading-tight">Задайте новый пароль</h1>
      <Field label="Новый пароль" error={errors.password?.message}>
        {(control) => <Input {...control} {...register('password')} type="password" autoComplete="new-password" />}
      </Field>
      <Button type="submit" className="w-full" disabled={isSubmitting}>
        {isSubmitting ? 'Сохраняем…' : 'Сохранить'}
      </Button>
    </form>
  )
}
