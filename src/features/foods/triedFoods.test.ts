import { beforeEach, describe, expect, it } from 'vitest'
import type { Feeding } from '../../lib/db/schema'
import { feedings } from '../../lib/repositories'
import { at, clearDatabase } from '../../test/helpers'
import { collectTriedFoods } from './triedFoods'

const CHILD_ID = 'child-1'

async function addSolid(food: string | null, startAt: Date, reaction: Feeding['reaction'] = null) {
  return feedings.add({ childId: CHILD_ID, type: 'solid', startAt, food, reaction })
}

describe('collectTriedFoods', () => {
  beforeEach(clearDatabase)
  it('собирает только прикорм с блюдом', async () => {
    await addSolid('Кабачок', at(2026, 5, 13, 10))
    await feedings.add({ childId: CHILD_ID, type: 'bottle', startAt: at(2026, 5, 13, 9), amountMl: 120 })
    await feedings.add({ childId: CHILD_ID, type: 'solid', startAt: at(2026, 5, 13, 11), food: null })
    await feedings.add({ childId: CHILD_ID, type: 'solid', startAt: at(2026, 5, 13, 12), food: '   ' })

    const tried = collectTriedFoods(await feedings.listByChild(CHILD_ID))

    expect(tried.size).toBe(1)
    expect(tried.get('кабачок')?.name).toBe('Кабачок')
  })

  it('«Кабачок» и «кабачок» — один продукт: считает и хранит последнюю запись', async () => {
    await addSolid('Кабачок', at(2026, 5, 12, 10))
    await addSolid('кабачок ', at(2026, 5, 13, 10))
    await addSolid('Кабачок', at(2026, 5, 14, 10))

    const tried = collectTriedFoods(await feedings.listByChild(CHILD_ID))

    const entry = tried.get('кабачок')!
    expect(entry.count).toBe(3)
    expect(entry.lastAt).toEqual(at(2026, 5, 14, 10))
    // Название показываем из последней записи.
    expect(entry.name).toBe('Кабачок')
  })

  it('реакция — из последней записи с реакцией, записи без реакции её не сбрасывают', async () => {
    await addSolid('Тыква', at(2026, 5, 12, 10), 'liked')
    await addSolid('Тыква', at(2026, 5, 13, 10), 'refused')
    await addSolid('Тыква', at(2026, 5, 14, 10)) // без реакции

    const tried = collectTriedFoods(await feedings.listByChild(CHILD_ID))

    expect(tried.get('тыква')?.reaction).toBe('refused')
  })

  it('порядок записей не важен', async () => {
    // Добавляем от старых к новым, а список придёт от новых к старым.
    await addSolid('Груша', at(2026, 5, 12, 10), 'refused')
    await addSolid('Груша', at(2026, 5, 13, 10), 'liked')

    const tried = collectTriedFoods(await feedings.listByChild(CHILD_ID))

    const entry = tried.get('груша')!
    expect(entry.lastAt).toEqual(at(2026, 5, 13, 10))
    expect(entry.reaction).toBe('liked')
  })

  it('пустая история даёт пустую карту', () => {
    expect(collectTriedFoods([]).size).toBe(0)
  })
})
