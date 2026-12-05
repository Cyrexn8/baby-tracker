import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Copy, RefreshCw, RotateCw } from 'lucide-react'
import { z } from 'zod'
import { toast } from 'sonner'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Field } from '../../components/ui/Field'
import { Input } from '../../components/ui/Input'
import { now } from '../../lib/clock'
import { countLabel } from '../../lib/plural'
import { formatLongDate, formatTime } from '../../lib/time/format'
import type { SyncDecision, SyncEngine, SyncFamily, SyncSnapshot } from '../../lib/sync/engine'
import { formatInviteCode, normalizeInviteCode } from '../../lib/sync/inviteCode'

/**
 * Семья и состояние синхронизации: статусная строка, создание семьи и вход
 * по коду, код приглашения и выбор при конфликте данных. Рендерится внутри
 * AccountSection после входа.
 */

const createFamilySchema = z.object({
  name: z.string().trim().min(1, 'Введите название семьи').max(60, 'Не длиннее 60 символов'),
})

const joinFamilySchema = z.object({
  code: z.string().trim().min(1, 'Введите код приглашения'),
})

export function FamilySection({ engine, snapshot }: { engine: SyncEngine; snapshot: SyncSnapshot }) {
  // Пока не решён конфликт данных, остальная секция скрыта.
  if (snapshot.status === 'needsDecision' && snapshot.decision !== null) {
    return <DecisionCard engine={engine} decision={snapshot.decision} />
  }
  return (
    <div className="space-y-4">
      <StatusLine engine={engine} snapshot={snapshot} />
      {snapshot.family !== null ? (
        <FamilyCard engine={engine} family={snapshot.family} userEmail={snapshot.user?.email ?? ''} />
      ) : snapshot.status === 'noFamily' ? (
        <NoFamilyCards engine={engine} />
      ) : null}
    </div>
  )
}

function StatusLine({ engine, snapshot }: { engine: SyncEngine; snapshot: SyncSnapshot }) {
  const { status, lastSyncedAt, pendingCount, error } = snapshot
  if (status === 'signedOut' || status === 'noFamily' || status === 'disabled' || status === 'loading') return null

  const repeat = () => void engine.syncNow()

  return (
    <Card className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <p className="min-w-0 flex-1 text-sm" aria-live="polite">
        {status === 'syncing' && 'Синхронизируем…'}
        {status === 'synced' && (
          <>
            Сохранено на сервере
            {lastSyncedAt !== null && (
              <>
                {' · '}
                <time dateTime={lastSyncedAt.toISOString()}>{formatTime(lastSyncedAt)}</time>
              </>
            )}
          </>
        )}
        {status === 'pending' && (
          <>Нет связи с сервером. Несохранённых изменений: {pendingCount}. Отправятся при появлении сети.</>
        )}
        {status === 'error' && <>Не удалось синхронизировать: {error}</>}
      </p>
      {status === 'error' && (
        <Button variant="secondary" size="sm" onClick={repeat}>
          Повторить
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={repeat} disabled={status === 'syncing'}>
        Синхронизировать
      </Button>
    </Card>
  )
}

function NoFamilyCards({ engine }: { engine: SyncEngine }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Card>
        <CreateFamilyForm engine={engine} />
      </Card>
      <Card>
        <JoinFamilyForm engine={engine} />
      </Card>
    </div>
  )
}

function CreateFamilyForm({ engine }: { engine: SyncEngine }) {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof createFamilySchema>>({ resolver: zodResolver(createFamilySchema) })

  const onSubmit = async (values: z.infer<typeof createFamilySchema>) => {
    try {
      await engine.createFamily(values.name)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось создать семью. Попробуйте ещё раз.')
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-3">
      <h3 className="font-bold">Создать семью</h3>
      <Field label="Название семьи" error={errors.name?.message}>
        {(control) => (
          <Input {...control} {...register('name')} placeholder="Например, Ивановы" autoComplete="off" maxLength={60} />
        )}
      </Field>
      <Button type="submit" className="w-full" disabled={isSubmitting}>
        {isSubmitting ? 'Создаём…' : 'Создать'}
      </Button>
    </form>
  )
}

function JoinFamilyForm({ engine }: { engine: SyncEngine }) {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof joinFamilySchema>>({ resolver: zodResolver(joinFamilySchema) })

  const onSubmit = async (values: z.infer<typeof joinFamilySchema>) => {
    try {
      // Код чистим ещё в интерфейсе: движок и сервер тоже нормализуют на всякий случай.
      await engine.joinFamily(normalizeInviteCode(values.code))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось присоединиться к семье. Попробуйте ещё раз.')
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-3">
      <h3 className="font-bold">Вступить по коду</h3>
      <Field label="Код приглашения" hint="Например: ABCD-EFG1" error={errors.code?.message}>
        {(control) => (
          <Input
            {...control}
            {...register('code')}
            placeholder="ABCD-EFG1"
            autoComplete="off"
            autoCapitalize="characters"
            maxLength={16}
            className="font-mono uppercase"
          />
        )}
      </Field>
      <Button type="submit" className="w-full" variant="secondary" disabled={isSubmitting}>
        {isSubmitting ? 'Проверяем…' : 'Вступить'}
      </Button>
    </form>
  )
}

function FamilyCard({ engine, family, userEmail }: { engine: SyncEngine; family: SyncFamily; userEmail: string }) {
  const [busy, setBusy] = useState<'rotate' | 'refresh' | null>(null)
  const expiresAt = family.inviteExpiresAt
  const codeFresh = family.inviteCode !== null && expiresAt !== null && expiresAt.getTime() > now().getTime()

  const rotate = async () => {
    if (busy !== null) return
    setBusy('rotate')
    try {
      await engine.rotateInviteCode()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось выдать код. Попробуйте ещё раз.')
    } finally {
      setBusy(null)
    }
  }

  const refresh = async () => {
    if (busy !== null) return
    setBusy('refresh')
    try {
      await engine.refreshFamily()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось обновить данные семьи.')
    } finally {
      setBusy(null)
    }
  }

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(formatInviteCode(code))
      toast.success('Код скопирован')
    } catch {
      toast.error('Не удалось скопировать код — скопируйте его с экрана вручную.')
    }
  }

  return (
    <Card className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 truncate font-bold">{family.name}</h3>
        <span className="inline-flex shrink-0 items-center gap-1 text-sm text-fg-muted">
          {countLabel(family.memberCount, 'участник', 'участника', 'участников')}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Обновить данные семьи"
            onClick={() => void refresh()}
            disabled={busy !== null}
          >
            <RefreshCw className={busy === 'refresh' ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} aria-hidden="true" />
          </Button>
        </span>
      </div>

      {family.memberEmails.length > 0 && (
        <ul className="space-y-1">
          {family.memberEmails.map((email) => (
            <li key={email} className="truncate text-sm">
              {email}
              {email === userEmail && <span className="text-fg-muted"> — вы</span>}
            </li>
          ))}
        </ul>
      )}

      {codeFresh && family.inviteCode !== null ? (
        <div className="space-y-2">
          <p className="font-mono text-lg tracking-wider" aria-label="Код приглашения">
            {formatInviteCode(family.inviteCode)}
          </p>
          {expiresAt !== null && (
            <p className="text-xs text-fg-muted">Действует до {formatLongDate(expiresAt)}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => void copyCode(family.inviteCode!)}>
              <Copy className="h-4 w-4" aria-hidden="true" />
              Скопировать
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void rotate()} disabled={busy !== null}>
              <RotateCw className={busy === 'rotate' ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} aria-hidden="true" />
              Новый код
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-fg-muted">Код не выдан</p>
          <Button variant="soft" size="sm" onClick={() => void rotate()} disabled={busy !== null}>
            <RotateCw className={busy === 'rotate' ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} aria-hidden="true" />
            Создать код приглашения
          </Button>
        </div>
      )}
    </Card>
  )
}

function DecisionCard({ engine, decision }: { engine: SyncEngine; decision: SyncDecision }) {
  const [confirming, setConfirming] = useState(false)

  const act = async (choice: 'merge' | 'replace' | 'signOut') => {
    try {
      await engine.resolveDecision(choice)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не удалось выполнить действие. Попробуйте ещё раз.')
    }
  }

  return (
    <Card className="space-y-3">
      {decision.kind === 'localVsServer' ? (
        <>
          <p className="text-sm">
            На сервере уже есть данные семьи: {decision.serverChildren.join(', ')}. На этом устройстве — свои записи.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => void act('merge')}>Объединить</Button>
            <Button variant="danger" onClick={() => setConfirming(true)}>
              Заменить данные устройства
            </Button>
          </div>
          <p className="text-xs text-fg-muted">
            Записи этого устройства добавятся к данным семьи. Если дневник вели параллельно на двух устройствах,
            у ребёнка могут появиться дубли.
          </p>
        </>
      ) : (
        <>
          <p className="text-sm">
            Это устройство связано с семьёй «{decision.familyName}», а аккаунт входит в другую семью.
            Несохранённых изменений: {decision.unsyncedCount}.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button variant="secondary" onClick={() => void act('signOut')}>
              Выйти
            </Button>
            <Button variant="danger" onClick={() => setConfirming(true)}>
              Заменить данные устройства
            </Button>
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => act('replace')}
        title="Заменить данные устройства?"
        description="Локальные записи будут удалены и заменены данными семьи. Действие нельзя отменить."
        confirmLabel="Заменить"
        danger
      />
    </Card>
  )
}
