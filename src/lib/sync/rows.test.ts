import { describe, expect, it } from 'vitest'
import type {
  BaseEntity,
  Child,
  Diaper,
  Feeding,
  Food,
  FoodTrial,
  Measurement,
  Milestone,
  Reminder,
  ReminderCompletion,
  SleepSession,
  StoredFile,
} from '../db/schema'
import type { IntervalRule } from '../reminders/rule'
import { BACKUP_TABLES } from '../backup/backup'
import { SyncError } from '../supabase/errors'
import { fromServerRow, toServerRow, validateRow } from './rows'
import { at } from '../../test/helpers'

const FAMILY_ID = '7bd489a5-b8ab-4a42-96c9-4b5e25d5b30c'
const CHILD_ID = 'f47ac10b-58cc-4372-a567-0e02b2c3d479'
const REMINDER_ID = '9c858901-8a57-4791-81fe-4c455b099bc9'
const PHOTO_ID = '1b671a64-40d5-491e-99b0-da01ff1f3341'

function base(id: string): BaseEntity {
  return { id, createdAt: at(2026, 5, 12, 9), updatedAt: at(2026, 5, 12, 9), deletedAt: null }
}

/** Копия записи без одного поля (для файлов — без байтов). */
function without<T extends object, K extends keyof T>(row: T, key: K): Omit<T, K> {
  const result = { ...row }
  delete result[key]
  return result
}

const rows = {
  children: {
    ...base('c1a99b8e-1c2d-4e3f-8a4b-5d6e7f8a9b0c'),
    name: 'Соня',
    birthDate: '2026-02-15',
    avatarColor: '#d95d6e',
  } satisfies Child,
  sleepSessions: {
    ...base('8f14e45f-ceea-467f-a0f6-4a1e4a0d1e4c'),
    childId: CHILD_ID,
    startAt: at(2026, 5, 12, 23, 30),
    endAt: at(2026, 5, 13, 6, 30),
    note: 'ночь',
    source: 'timer',
  } satisfies SleepSession,
  feedings: {
    ...base('e00da03b-b5b5-4b0e-9c9e-1a2b3c4d5e6f'),
    childId: CHILD_ID,
    type: 'bottle',
    startAt: at(2026, 5, 13, 7),
    endAt: null,
    side: null,
    amountMl: 120,
    food: 'Смесь',
    reaction: null,
    note: '',
  } satisfies Feeding,
  diapers: {
    ...base('1f0e3dae-1d2f-4a5b-8c7d-6e5f4a3b2c1d'),
    childId: CHILD_ID,
    at: at(2026, 5, 13, 8),
    type: 'pee',
    note: '',
  } satisfies Diaper,
  measurements: {
    ...base('2b6f2a3c-4d5e-4f6a-8b7c-9d0e1f2a3b4c'),
    childId: CHILD_ID,
    measuredOn: '2026-05-13',
    weightKg: 4.2,
    heightCm: 53,
    note: '',
  } satisfies Measurement,
  milestones: {
    ...base('3c7e3b4d-5e6f-4a7b-9c8d-0e1f2a3b4c5d'),
    childId: CHILD_ID,
    title: 'Первая улыбка',
    date: '2026-05-13',
    categoryId: null,
    note: '',
    photoId: PHOTO_ID,
  } satisfies Milestone,
  foods: {
    ...base('food-test-01'),
    name: 'Кабачок',
    category: 'Овощи',
  } satisfies Food,
  foodTrials: {
    ...base('4d8f4c5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e'),
    childId: CHILD_ID,
    foodId: 'food-test-01',
    triedAt: at(2026, 5, 13, 8, 10),
    reaction: 'liked',
  } satisfies FoodTrial,
  reminders: {
    ...base('5e9f5d6e-7a8b-4c9d-8e1f-2a3b4c5d6e7f'),
    childId: null,
    title: 'Упражнения',
    note: 'мяч',
    rule: { kind: 'interval', everyMinutes: 180, from: at(2026, 5, 13, 8), to: at(2026, 5, 13, 20) },
    active: true,
    snoozedUntil: null,
  } satisfies Reminder,
  reminderCompletions: {
    ...base('6f0a6e7f-8b9c-4d0e-9f2a-3b4c5d6e7f8a'),
    reminderId: REMINDER_ID,
    dueAt: at(2026, 5, 13, 8),
    doneAt: at(2026, 5, 13, 8, 5),
  } satisfies ReminderCompletion,
  files: {
    ...base('7a1b7f8a-9c0d-4e1f-8a3b-4c5d6e7f8a9b'),
    name: 'first-smile.jpg',
    mimeType: 'image/jpeg',
    data: new TextEncoder().encode('байты фотографии').buffer as ArrayBuffer,
  } satisfies StoredFile,
}

/** Ключей вида camelCase в серверной строке быть не должно. */
const SNAKE_KEY = /^[a-z]+(_[a-z]+)*$/

describe('toServerRow → fromServerRow', () => {
  for (const table of BACKUP_TABLES) {
    it(`переводит запись туда и обратно без потерь: ${table}`, () => {
      const original = rows[table]
      const serverRow = toServerRow(table, original, FAMILY_ID)

      expect(serverRow.id).toBe(original.id)
      expect(serverRow.family_id).toBe(FAMILY_ID)
      expect(typeof serverRow.modified_at).toBe('string')
      expect(Object.keys(serverRow).every((key) => SNAKE_KEY.test(key))).toBe(true)

      const restored = fromServerRow(table, serverRow)
      const expected =
        table === 'files' ? without(original as StoredFile, 'data') : original
      expect(restored).toEqual(expected)
      if (table === 'files') expect('data' in restored).toBe(false)
    })
  }

  it('у файлов в серверной строке нет байтов', () => {
    const serverRow = toServerRow('files', rows.files, FAMILY_ID)
    expect(serverRow).not.toHaveProperty('data')
    expect(serverRow.name).toBe('first-smile.jpg')
    expect(serverRow.mime_type).toBe('image/jpeg')
  })

  it('у напоминания даты внутри правила превращаются в строки и обратно', () => {
    const serverRow = toServerRow('reminders', rows.reminders, FAMILY_ID)
    const rule = serverRow.rule as Record<string, unknown>
    expect(rule.kind).toBe('interval')
    expect(rule.everyMinutes).toBe(180)
    expect(rule.from).toBe(at(2026, 5, 13, 8).toISOString())
    expect(rule.to).toBe(at(2026, 5, 13, 20).toISOString())

    const restored = fromServerRow<Reminder>('reminders', serverRow)
    const interval = restored.rule as IntervalRule
    expect(interval.from).toEqual(at(2026, 5, 13, 8))
    expect(interval.to).toEqual(at(2026, 5, 13, 20))
  })

  it('даты вида ГГГГ-ММ-ДД остаются строками', () => {
    expect(toServerRow('children', rows.children, FAMILY_ID).birth_date).toBe('2026-02-15')
    expect(toServerRow('milestones', rows.milestones, FAMILY_ID).date).toBe('2026-05-13')
    expect(toServerRow('measurements', rows.measurements, FAMILY_ID).measured_on).toBe('2026-05-13')
  })

  it('ключи верхнего уровня переводятся в snake_case и обратно', () => {
    const serverRow = toServerRow('feedings', rows.feedings, FAMILY_ID)
    expect(serverRow.amount_ml).toBe(120)
    expect(serverRow.child_id).toBe(CHILD_ID)
    expect(serverRow.created_at).toBe(at(2026, 5, 12, 9).toISOString())
    expect(serverRow).not.toHaveProperty('amountMl')

    const restored = fromServerRow<Feeding>('feedings', serverRow)
    expect(restored.amountMl).toBe(120)
    expect(restored.startAt).toEqual(at(2026, 5, 13, 7))
    expect(restored).not.toHaveProperty('family_id')
    expect(restored).not.toHaveProperty('modified_at')
  })

  it('строки со временем с микросекундами тоже оживают в Date', () => {
    // Postgres отдаёт timestamptz с 1–6 цифрами дробной части.
    const restored = fromServerRow<Diaper>('diapers', {
      ...toServerRow('diapers', rows.diapers, FAMILY_ID),
      at: '2026-05-13T05:00:00.123456+00:00',
    })
    expect(restored.at).toEqual(new Date('2026-05-13T05:00:00.123456+00:00'))
  })
})

describe('validateRow', () => {
  it('пропускает продукт с сид-идентификатором', () => {
    expect(validateRow('foods', rows.foods)).toBe(rows.foods)
  })

  it('пропускает отметку «пробовал» с сид-идентификатором продукта', () => {
    expect(validateRow('foodTrials', rows.foodTrials)).toBe(rows.foodTrials)
  })

  it('отклоняет запись с полем неверного типа', () => {
    const bad = { ...rows.diapers, type: 'муха' } as unknown as Diaper
    expect(() => validateRow('diapers', bad)).toThrow(SyncError)
    try {
      validateRow('diapers', bad)
      expect.unreachable('validateRow должен был бросить')
    } catch (error) {
      expect(error).toBeInstanceOf(SyncError)
      expect((error as SyncError).kind).toBe('rejected')
    }
  })

  it('отклоняет запись, где дата осталась строкой', () => {
    const bad = { ...rows.diapers, at: '2026-05-13T08:00:00.000Z' } as unknown as Diaper
    expect(() => validateRow('diapers', bad)).toThrow(SyncError)
  })
})
