import type { Feeding, FeedingReaction } from '../../lib/db/schema'
import { normalizeFoodName } from '../../lib/repositories'

/** Сводка по одному продукту, который ребёнок ел. */
export interface TriedFood {
  /** Название из последней записи — как писали родители. */
  name: string
  /** Последнее кормление этим продуктом. */
  lastAt: Date
  /** Последняя отмеченная реакция; записи без реакции её не сбрасывают. */
  reaction: FeedingReaction | null
  /** Сколько раз продукт ели. */
  count: number
}

/** Накопитель сводки: дату реакции прячем от тех, кто читает сводку. */
interface Accumulator extends TriedFood {
  /** Момент записи, из которой взята текущая реакция. */
  reactionAt: Date | null
}

/**
 * Собирает прикорм ребёнка: названия из записей нормализуются, поэтому «Кабачок»
 * и «кабачок» — один продукт. Порядок записей не важен.
 */
export function collectTriedFoods(feedings: Feeding[]): Map<string, TriedFood> {
  const rows = new Map<string, Accumulator>()

  for (const feeding of feedings) {
    if (feeding.type !== 'solid' || feeding.food === null) continue
    const name = feeding.food.trim()
    if (name === '') continue

    const key = normalizeFoodName(name)
    const existing = rows.get(key)
    if (!existing) {
      rows.set(key, {
        name,
        lastAt: feeding.startAt,
        reaction: feeding.reaction,
        reactionAt: feeding.reaction === null ? null : feeding.startAt,
        count: 1,
      })
      continue
    }

    existing.count += 1
    if (feeding.startAt > existing.lastAt) {
      existing.lastAt = feeding.startAt
      existing.name = name
    }
    if (feeding.reaction !== null && (existing.reactionAt === null || feeding.startAt >= existing.reactionAt)) {
      existing.reaction = feeding.reaction
      existing.reactionAt = feeding.startAt
    }
  }

  return new Map(
    [...rows].map(([key, { reactionAt: _reactionAt, ...tried }]) => [key, tried]),
  )
}
