import { db } from '../db/db'
import type { FoodTrial } from '../db/schema'
import { now } from '../clock'
import { byChild, createEntityRepository, type EntityRepository } from './base'

export interface FoodTrialRepository extends EntityRepository<FoodTrial> {
  /** Отметки ребёнка, новые сверху. */
  listByChild(childId: string): Promise<FoodTrial[]>
  /** Отметка конкретного продукта у конкретного ребёнка. */
  forChildFood(childId: string, foodId: string): Promise<FoodTrial | undefined>
  /** Отмечает продукт попробованным. Повторный вызов возвращает существующую отметку. */
  markTried(childId: string, foodId: string): Promise<FoodTrial>
  /** Снимает отметку, если она была; повторный вызов — не ошибка. */
  unmarkTried(childId: string, foodId: string): Promise<void>
}

const base = createEntityRepository(db.foodTrials)

async function listByChild(childId: string): Promise<FoodTrial[]> {
  const rows = await byChild(db.foodTrials, childId).toArray()
  return rows.sort((a, b) => b.triedAt.getTime() - a.triedAt.getTime())
}

async function forChildFood(childId: string, foodId: string): Promise<FoodTrial | undefined> {
  const rows = await byChild(db.foodTrials, childId)
    .and((row) => row.foodId === foodId)
    .toArray()
  return rows[0]
}

async function markTried(childId: string, foodId: string): Promise<FoodTrial> {
  const existing = await forChildFood(childId, foodId)
  if (existing) return existing
  return base.create({ childId, foodId, triedAt: now(), reaction: null })
}

async function unmarkTried(childId: string, foodId: string): Promise<void> {
  const existing = await forChildFood(childId, foodId)
  if (!existing) return
  await base.remove(existing.id)
}

export const foodTrials: FoodTrialRepository = {
  ...base,
  listByChild,
  forChildFood,
  markTried,
  unmarkTried,
}
