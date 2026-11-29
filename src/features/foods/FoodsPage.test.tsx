import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { toast, Toaster } from 'sonner'
import { beforeEach, describe, expect, it } from 'vitest'
import { FoodsPage } from './FoodsPage'
import { feedings, foodTrials, foods } from '../../lib/repositories'
import { at, clearDatabase } from '../../test/helpers'

const CHILD_ID = 'child-1'

async function seedCatalog() {
  await foods.addIfMissing({ name: 'Кабачок', category: 'Овощи' })
  await foods.addIfMissing({ name: 'Груша', category: 'Фрукты' })
  await foods.addIfMissing({ name: 'Каша гречневая', category: 'Каши' })
}

// PageHeader рисует кнопку «Назад» (Link), тосты проверяем по панели sonner.
function renderPage() {
  return render(
    <MemoryRouter>
      <FoodsPage childId={CHILD_ID} />
      <Toaster />
    </MemoryRouter>,
  )
}

describe('FoodsPage', () => {
  beforeEach(async () => {
    await clearDatabase()
    // Хранилище тостов общее между тестами: без него найдутся чужие «Отменить».
    toast.dismiss()
  })

  it('делит каталог на пробованные и непробованные продукты', async () => {
    await seedCatalog()
    await feedings.add({
      childId: CHILD_ID,
      type: 'solid',
      startAt: at(2026, 5, 12, 10),
      food: 'Кабачок',
      reaction: 'liked',
    })

    renderPage()

    expect(await screen.findByText('Попробовано 1 из 3')).toBeInTheDocument()
    expect(screen.getByText('Кабачок')).toBeInTheDocument()
    expect(screen.getByText('понравилось')).toBeInTheDocument()
    expect(screen.getByText('12 мая')).toBeInTheDocument()
    expect(screen.getByText('Груша')).toBeInTheDocument()
    expect(screen.getByText('Каша гречневая')).toBeInTheDocument()
    // Значки: у пробованного — свой, у непробованных — тоже;
    // «Каша гречневая» в карте значков не задана, поэтому значок берётся из категории.
    expect(screen.getByText('🥒')).toBeInTheDocument()
    expect(screen.getByText('🍐')).toBeInTheDocument()
    expect(screen.getByText('🥣')).toBeInTheDocument()
    // Категория непробованного продукта — рядом с названием.
    expect(screen.getByText('Фрукты')).toBeInTheDocument()
  })

  it('вписанные вручную продукты считаются пробованными и отмечаются отдельно', async () => {
    await seedCatalog()
    await feedings.add({ childId: CHILD_ID, type: 'solid', startAt: at(2026, 5, 12, 10), food: 'Брокколи' })

    renderPage()

    expect(await screen.findByText('Попробовано 0 из 3')).toBeInTheDocument()
    expect(screen.getByText('+1 вне списка')).toBeInTheDocument()
    expect(screen.getByText('Брокколи')).toBeInTheDocument()
    // Значок берётся по названию даже у продукта вне списка.
    expect(screen.getByText('🥦')).toBeInTheDocument()
    // Непробованные при этом на месте.
    expect(screen.getByText('Кабачок')).toBeInTheDocument()
  })

  it('у пробованного продукта последняя реакция и дата последнего кормления', async () => {
    await seedCatalog()
    await feedings.add({
      childId: CHILD_ID,
      type: 'solid',
      startAt: at(2026, 5, 12, 10),
      food: 'Кабачок',
      reaction: 'liked',
    })
    await feedings.add({
      childId: CHILD_ID,
      type: 'solid',
      startAt: at(2026, 5, 13, 10),
      food: 'Кабачок',
      reaction: 'refused',
    })

    renderPage()

    expect(await screen.findByText('отказался')).toBeInTheDocument()
    expect(screen.queryByText('понравилось')).toBeNull()
    expect(screen.getByText('13 мая')).toBeInTheDocument()
    expect(screen.queryByText('12 мая')).toBeNull()
  })

  it('без кормлений всё в разделе «Ещё не пробовал»', async () => {
    await seedCatalog()

    renderPage()

    expect(await screen.findByText('Попробовано 0 из 3')).toBeInTheDocument()
    expect(
      screen.getByText('Пока не пробовал ни одного продукта — запишите первый прикорм или отметьте ниже.'),
    ).toBeInTheDocument()
  })

  it('пробовал всё из каталога — раздел «Ещё не пробовал» пуст', async () => {
    await seedCatalog()
    await feedings.add({ childId: CHILD_ID, type: 'solid', startAt: at(2026, 5, 12, 10), food: 'Кабачок' })
    await feedings.add({ childId: CHILD_ID, type: 'solid', startAt: at(2026, 5, 12, 11), food: 'Груша' })
    await feedings.add({ childId: CHILD_ID, type: 'solid', startAt: at(2026, 5, 12, 12), food: 'Каша гречневая' })

    renderPage()

    expect(await screen.findByText('Попробовано 3 из 3')).toBeInTheDocument()
    expect(screen.getByText('Малыш попробовал всё из списка!')).toBeInTheDocument()
    expect(screen.queryByText('Фрукты')).toBeNull()
  })

  it('каталога нет и ничего не пробовано — заглушка вместо разделов', async () => {
    renderPage()

    expect(await screen.findByText('Список продуктов пока пуст')).toBeInTheDocument()
    expect(screen.queryByText('Попробовано 0 из 0')).toBeNull()
  })

  it('«Кабачок» и «кабачок» считаются одним продуктом', async () => {
    await seedCatalog()
    await feedings.add({ childId: CHILD_ID, type: 'solid', startAt: at(2026, 5, 12, 10), food: 'кабачок' })

    renderPage()

    expect(await screen.findByText('Попробовано 1 из 3')).toBeInTheDocument()
    expect(screen.queryByText('+1 вне списка')).toBeNull()
  })

  it('есть кнопка «Назад» на «Сегодня»', async () => {
    await seedCatalog()

    renderPage()

    expect(await screen.findByRole('link', { name: 'Назад' })).toHaveAttribute('href', '/')
  })

  it('клик по продукту из «ещё не пробовал» отмечает его попробованным, «Отменить» возвращает', async () => {
    await seedCatalog()
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Отметить пробованным: Груша' }))

    // Появилась ручная отметка: чип переехал с кнопкой снятия.
    const rows = await waitFor(async () => {
      const list = await foodTrials.listByChild(CHILD_ID)
      expect(list).toHaveLength(1)
      return list
    })
    expect(rows[0]?.foodId).toBe((await foods.findByName('Груша'))?.id)
    expect(screen.getByRole('button', { name: 'Убрать из пробованных: Груша' })).toBeInTheDocument()
    expect(screen.getByText('Попробовано 1 из 3')).toBeInTheDocument()
    expect(screen.getByText('Попробовал: Груша')).toBeInTheDocument()

    // Отмена в сообщении возвращает продукт в «ещё не пробовал».
    fireEvent.click(screen.getByRole('button', { name: 'Отменить' }))
    await waitFor(async () => {
      expect(await foodTrials.listByChild(CHILD_ID)).toHaveLength(0)
    })
    expect(await screen.findByRole('button', { name: 'Отметить пробованным: Груша' })).toBeInTheDocument()
  })

  it('ручную отметку можно снять кликом по чипу и вернуть через «Отменить»', async () => {
    await seedCatalog()
    const pear = await foods.findByName('Груша')
    await foodTrials.markTried(CHILD_ID, pear!.id)
    renderPage()

    await userEvent.setup().click(await screen.findByRole('button', { name: 'Убрать из пробованных: Груша' }))

    await waitFor(async () => {
      expect(await foodTrials.listByChild(CHILD_ID)).toHaveLength(0)
    })
    expect(screen.getByText('Вернули в «ещё не пробовал»: Груша')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Отметить пробованным: Груша' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Отменить' }))
    await waitFor(async () => {
      expect(await foodTrials.listByChild(CHILD_ID)).toHaveLength(1)
    })
  })

  it('чип продукта из кормлений — не кнопка: статус из записей не снимается', async () => {
    await seedCatalog()
    await feedings.add({ childId: CHILD_ID, type: 'solid', startAt: at(2026, 5, 12, 10), food: 'Кабачок' })

    renderPage()

    expect(await screen.findByText('Кабачок')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Убрать из пробованных: Кабачок' })).toBeNull()
    // А отметить его повторно вручную нельзя — он уже в «пробовал».
    expect(screen.queryByRole('button', { name: 'Отметить пробованным: Кабачок' })).toBeNull()
  })
})
