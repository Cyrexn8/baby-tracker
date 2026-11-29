import { db } from '../db/db'
import type { Food } from '../db/schema'
import { now } from '../clock'
import { createEntityRepository, type EntityRepository } from './base'

/** Приводит название продукта к виду для сравнения: без лишних пробелов, ё→е, строчными. */
export function normalizeFoodName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').replaceAll('ё', 'е').toLowerCase()
}

/** Название для записи: обрезанные края и сжатые пробелы, регистр сохранён. */
function cleanFoodName(name: string): string {
  return name.trim().replace(/\s+/g, ' ')
}

/** Что кладут в каталог: id нужен, чтобы сид был повторяемым. */
export interface FoodSeed {
  id: string
  name: string
  category: string | null
}

export interface FoodInput {
  name: string
  category?: string | null
}

export interface FoodRepository extends EntityRepository<Food> {
  /** Каталог по алфавиту, русская сортировка. */
  listAll(): Promise<Food[]>
  /** Продукт по названию: регистр, «ё» и лишние пробелы не важны. */
  findByName(name: string): Promise<Food | undefined>
  /** Возвращает существующий продукт или добавляет новый. */
  addIfMissing(input: FoodInput): Promise<Food>
  /** Досыпает отсутствующие продукты каталога по id: сид можно звать при каждом запуске. */
  ensureSeeded(seed: readonly FoodSeed[]): Promise<void>
}

const base = createEntityRepository(db.foods)

async function listAll(): Promise<Food[]> {
  const rows = await base.list()
  return rows.sort((a, b) => a.name.localeCompare(b.name, 'ru'))
}

async function findByName(name: string): Promise<Food | undefined> {
  const wanted = normalizeFoodName(name)
  if (wanted === '') return undefined
  const rows = await base.list()
  return rows.find((food) => normalizeFoodName(food.name) === wanted)
}

async function addIfMissing(input: FoodInput): Promise<Food> {
  const existing = await findByName(input.name)
  if (existing) return existing
  return base.create({ name: cleanFoodName(input.name), category: input.category ?? null })
}

async function ensureSeeded(seed: readonly FoodSeed[]): Promise<void> {
  const existingIds = new Set((await db.foods.toArray()).map((food) => food.id))
  const missing = seed.filter((item) => !existingIds.has(item.id))
  if (missing.length === 0) return
  const time = now()
  await db.foods.bulkPut(
    missing.map((item) => ({
      id: item.id,
      name: cleanFoodName(item.name),
      category: item.category,
      createdAt: time,
      updatedAt: time,
      deletedAt: null,
    })),
  )
}

export const foods: FoodRepository = {
  ...base,
  listAll,
  findByName,
  addIfMissing,
  ensureSeeded,
}
