import { Carrot } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '../../components/layout/PageHeader'
import { Badge } from '../../components/ui/Badge'
import { Card, Section } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { SkeletonList } from '../../components/ui/SkeletonList'
import type { Food } from '../../lib/db/schema'
import { foodTrials, normalizeFoodName } from '../../lib/repositories'
import { formatDayMonth } from '../../lib/time/format'
import { undoableCreateToast } from '../../lib/toast'
import { ROUTES } from '../../app/nav'
import { cn } from '../../lib/cn'
import { foodEmoji } from '../feeding/foodEmoji'
import { REACTION_LABELS } from '../feeding/feedingLabels'
import { useChildFeedings, useFoodsCatalog, useFoodTrials } from './hooks'
import { collectTriedFoods, type TriedFood } from './triedFoods'

export interface FoodsPageProps {
  childId: string | null
}

/** Строка чипа «пробовал»: продукт в каталоге или вписанный вручную. */
interface TriedEntry {
  key: string
  name: string
  /** Категория из каталога; у вписанных вручную — `null`. */
  category: string | null
  /** Запись в каталоге; у вписанных вручную — `null`. */
  foodId: string | null
  /**
   * Отметка поставлена вручную, без записи кормления — такую можно снять кликом.
   * У продуктов из кормлений статус «пробовал» не отзывается: записи честные.
   */
  manual: boolean
  summary: TriedFood
}

const TRIED_CHIP_CLASSES =
  'flex items-center gap-x-1.5 rounded-full bg-cat-feeding-soft px-3 py-1.5 text-sm font-semibold text-cat-feeding'

/** Чип пробованного продукта. Ручные отметки — кнопки: клик возвращает в «не пробовал». */
function TriedChip({ entry, onRemove }: { entry: TriedEntry; onRemove?: () => void }) {
  const content = (
    <>
      <span aria-hidden="true">{foodEmoji(entry.name, entry.category)}</span>
      <span>{entry.name}</span>
      {entry.summary.reaction && (
        <span className="text-xs font-normal text-fg-muted">{REACTION_LABELS[entry.summary.reaction]}</span>
      )}
      <span className="text-xs font-normal text-fg-muted">{formatDayMonth(entry.summary.lastAt)}</span>
    </>
  )
  if (onRemove === undefined) {
    return <span className={TRIED_CHIP_CLASSES}>{content}</span>
  }
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={`Убрать из пробованных: ${entry.name}`}
      title="Убрать из пробованных"
      className={cn(TRIED_CHIP_CLASSES, 'cursor-pointer transition-opacity hover:opacity-80')}
    >
      {content}
    </button>
  )
}

/** Чип «ещё не пробовал» — кнопка: клик отмечает продукт попробованным. */
function UntriedChip({ food, onMark }: { food: Food; onMark: () => void }) {
  return (
    <button
      type="button"
      onClick={onMark}
      aria-label={`Отметить пробованным: ${food.name}`}
      title="Отметить: уже пробовал"
      className="flex cursor-pointer items-center gap-x-1.5 rounded-full bg-surface-muted px-3 py-1.5 text-sm text-fg-muted transition-colors hover:bg-primary-soft hover:text-accent"
    >
      <span aria-hidden="true">{foodEmoji(food.name, food.category)}</span>
      <span>{food.name}</span>
      {food.category && <span className="text-xs opacity-75">{food.category}</span>}
    </button>
  )
}

/**
 * Раздел «Продукты»: что малыш уже пробовал, а что ещё не пробовал.
 * Пробованным продукт считается, если он есть хотя бы в одной записи прикорма —
 * даже если в каталоге его нет (вписали вручную). Продукты из «ещё не пробовал»
 * можно отметить попробованными кликом — это ручная отметка, запись кормления
 * она не создаёт.
 */
export function FoodsPage({ childId }: FoodsPageProps) {
  const { foods, loading: foodsLoading } = useFoodsCatalog()
  const { feedings, loading: feedingsLoading } = useChildFeedings(childId)
  const { trials, loading: trialsLoading } = useFoodTrials(childId)
  const loading = foodsLoading || feedingsLoading || trialsLoading

  const tried = collectTriedFoods(feedings)
  const trialByFoodId = new Map(trials.map((trial) => [trial.foodId, trial]))
  const knownKeys = new Set(foods.map((food) => normalizeFoodName(food.name)))

  const triedKnown: TriedEntry[] = foods
    .map((food): TriedEntry | null => {
      const key = normalizeFoodName(food.name)
      const fromFeedings = tried.get(key)
      if (fromFeedings) {
        return { key, name: food.name, category: food.category, foodId: food.id, manual: false, summary: fromFeedings }
      }
      const manualTrial = trialByFoodId.get(food.id)
      if (!manualTrial) return null
      return {
        key,
        name: food.name,
        category: food.category,
        foodId: food.id,
        manual: true,
        summary: { name: food.name, lastAt: manualTrial.triedAt, reaction: manualTrial.reaction, count: 1 },
      }
    })
    .filter((entry): entry is TriedEntry => entry !== null)
  const triedCustom: TriedEntry[] = [...tried]
    .filter(([key]) => !knownKeys.has(key))
    .map(([key, summary]) => ({ key, name: summary.name, category: null, foodId: null, manual: false, summary }))
  const triedAll = [...triedKnown, ...triedCustom].sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  const hasManualChips = triedAll.some((entry) => entry.manual)

  const untried: Food[] = foods.filter(
    (food) => !tried.has(normalizeFoodName(food.name)) && !trialByFoodId.has(food.id),
  )
  const percent = foods.length > 0 ? Math.round((triedKnown.length / foods.length) * 100) : 0

  const handleMarkTried = (food: Food) => {
    if (childId === null) return
    const parentId = childId
    void (async () => {
      try {
        const trial = await foodTrials.markTried(parentId, food.id)
        undoableCreateToast(`Попробовал: ${food.name}`, () => foodTrials.remove(trial.id))
      } catch (error) {
        console.error(error)
        toast.error('Не удалось сохранить. Попробуйте ещё раз.')
      }
    })()
  }

  const handleUnmarkTried = (entry: TriedEntry) => {
    if (childId === null || entry.foodId === null) return
    const parentId = childId
    const foodId = entry.foodId
    void (async () => {
      try {
        await foodTrials.unmarkTried(parentId, foodId)
        undoableCreateToast(`Вернули в «ещё не пробовал»: ${entry.name}`, async () => {
          await foodTrials.markTried(parentId, foodId)
        })
      } catch (error) {
        console.error(error)
        toast.error('Не удалось сохранить. Попробуйте ещё раз.')
      }
    })()
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <PageHeader title="Продукты" description="Что малыш уже пробовал, а что ещё впереди" backTo={ROUTES.today} />
        <Card>
          <SkeletonList rows={3} />
        </Card>
      </div>
    )
  }

  if (foods.length === 0 && triedAll.length === 0) {
    return (
      <div className="space-y-4">
        <PageHeader title="Продукты" description="Что малыш уже пробовал, а что ещё впереди" backTo={ROUTES.today} />
        <Card>
          <EmptyState
            icon={Carrot}
            title="Список продуктов пока пуст"
            description="Здесь появится список продуктов и отметки: что малыш уже пробовал, а что ещё нет."
          />
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Продукты" description="Что малыш уже пробовал, а что ещё впереди" backTo={ROUTES.today} />

      <Card className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Прогресс считается по каталогу; продукты вне списка отмечены отдельно. */}
          <p className="font-semibold">
            Попробовано {triedKnown.length} из {foods.length}
          </p>
          {triedCustom.length > 0 && <Badge tone="neutral">+{triedCustom.length} вне списка</Badge>}
        </div>
        <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-surface-muted">
          <div className="h-full rounded-full bg-cat-feeding" style={{ width: `${percent}%` }} />
        </div>
      </Card>

      <Section
        title="Пробовал"
        action={<Badge tone="feeding">{triedAll.length}</Badge>}
        description={hasManualChips ? 'Ручные отметки можно убрать нажатием' : undefined}
      >
        <Card className="p-3">
          {triedAll.length === 0 ? (
            <p className="px-1 py-2 text-sm text-fg-muted">
              Пока не пробовал ни одного продукта — запишите первый прикорм или отметьте ниже.
            </p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {triedAll.map((entry) => (
                <li key={entry.key}>
                  {entry.manual ? (
                    <TriedChip entry={entry} onRemove={() => handleUnmarkTried(entry)} />
                  ) : (
                    <TriedChip entry={entry} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </Section>

      <Section
        title="Ещё не пробовал"
        action={<Badge tone="neutral">{untried.length}</Badge>}
        description="Нажмите на продукт, чтобы отметить его попробованным"
      >
        <Card className="p-3">
          {untried.length === 0 ? (
            <p className="px-1 py-2 text-sm text-fg-muted">Малыш попробовал всё из списка!</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {untried.map((food) => (
                <li key={food.id}>
                  <UntriedChip food={food} onMark={() => handleMarkTried(food)} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </Section>
    </div>
  )
}
