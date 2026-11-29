import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FoodPicker } from './FoodPicker'
import { foods } from '../../lib/repositories'
import { clearDatabase } from '../../test/helpers'
import type { Food } from '../../lib/db/schema'

/** Управляемый родитель, как react-hook-form: value сверху, ввод через onChange. */
function Harness({ foods: catalog, onPick }: { foods: Food[]; onPick?: (name: string) => void }) {
  const [value, setValue] = useState('')
  return (
    <div>
      <FoodPicker
        foods={catalog}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onPick={(name) => {
          setValue(name)
          onPick?.(name)
        }}
      />
      {/* Мимо поля: клик по нему должен закрыть список. */}
      <button type="button">Мимо списка</button>
    </div>
  )
}

async function seedCatalog() {
  await foods.addIfMissing({ name: 'Кабачок', category: 'Овощи' })
  await foods.addIfMissing({ name: 'Каша гречневая', category: 'Каши' })
  await foods.addIfMissing({ name: 'Каша рисовая', category: 'Каши' })
  await foods.addIfMissing({ name: 'Груша', category: 'Фрукты' })
}

describe('FoodPicker', () => {
  beforeEach(clearDatabase)

  it('фокус открывает список со всеми продуктами', async () => {
    await seedCatalog()
    render(<Harness foods={await foods.listAll()} />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('textbox'))

    const list = screen.getByRole('list', { name: 'Список продуктов' })
    expect(list).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Кабачок/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Груша/ })).toBeInTheDocument()
    // Значок продукта внутри варианта списка.
    expect(screen.getByRole('button', { name: /Кабачок/ }).textContent).toContain('🥒')
  })

  it('выбор продукта подставляет название и закрывает список', async () => {
    await seedCatalog()
    const onPick = vi.fn()
    render(<Harness foods={await foods.listAll()} onPick={onPick} />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('textbox'))
    await user.click(screen.getByRole('button', { name: /Кабачок/ }))

    expect(onPick).toHaveBeenCalledWith('Кабачок')
    expect(screen.getByRole('textbox')).toHaveValue('Кабачок')
    expect(screen.queryByRole('list', { name: 'Список продуктов' })).toBeNull()
  })

  it('ввод сужает список, без совпадений — подсказка', async () => {
    await seedCatalog()
    render(<Harness foods={await foods.listAll()} />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('textbox'))
    await user.type(screen.getByRole('textbox'), 'каш')

    expect(screen.getByRole('button', { name: /Каша гречневая/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Каша рисовая/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Груша/ })).toBeNull()

    await user.type(screen.getByRole('textbox'), 'щ')

    expect(screen.getByText('Не нашлось — впишите своё название')).toBeInTheDocument()
  })

  it('стрелка открывает и закрывает список', async () => {
    await seedCatalog()
    render(<Harness foods={await foods.listAll()} />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'Показать список продуктов' }))
    expect(screen.getByRole('list', { name: 'Список продуктов' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Скрыть список продуктов' }))
    expect(screen.queryByRole('list', { name: 'Список продуктов' })).toBeNull()
  })

  it('Esc закрывает только список', async () => {
    await seedCatalog()
    render(<Harness foods={await foods.listAll()} />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('textbox'))
    expect(screen.getByRole('list', { name: 'Список продуктов' })).toBeInTheDocument()

    await user.type(screen.getByRole('textbox'), '{Escape}')

    expect(screen.queryByRole('list', { name: 'Список продуктов' })).toBeNull()
  })

  it('клик мимо поля закрывает список', async () => {
    await seedCatalog()
    render(<Harness foods={await foods.listAll()} />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('textbox'))
    expect(screen.getByRole('list', { name: 'Список продуктов' })).toBeInTheDocument()

    // userEvent оставляет фокус и события мыши — как настоящий клик вне поля.
    await user.click(screen.getByRole('button', { name: 'Мимо списка' }))

    expect(screen.queryByRole('list', { name: 'Список продуктов' })).toBeNull()
  })

  it('пустой каталог показывает подсказку, но не мешает вводить своё', async () => {
    render(<Harness foods={[]} />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('textbox'))

    expect(screen.getByText('Не нашлось — впишите своё название')).toBeInTheDocument()

    await user.type(screen.getByRole('textbox'), 'Морковь')
    expect(screen.getByRole('textbox')).toHaveValue('Морковь')
  })

  it('Tab ведёт в варианты списка, а уход фокуса за пределы — закрывает', async () => {
    await seedCatalog()
    render(<Harness foods={await foods.listAll()} />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('textbox'))
    expect(screen.getByRole('list', { name: 'Список продуктов' })).toBeInTheDocument()

    // Tab: сначала стрелка, затем варианты — клавиатура листает список.
    await user.tab()
    await user.tab()
    expect(screen.getByRole('button', { name: /Груша/ })).toHaveFocus()
    expect(screen.getByRole('list', { name: 'Список продуктов' })).toBeInTheDocument()

    // Фокус ушёл за пределы обёртки — список больше не нужен.
    fireEvent.focusOut(screen.getByRole('button', { name: /Груша/ }), {
      relatedTarget: screen.getByRole('button', { name: 'Мимо списка' }),
    })
    expect(screen.queryByRole('list', { name: 'Список продуктов' })).toBeNull()
  })

  it('mousedown по варианту не уводит фокус из поля', async () => {
    await seedCatalog()
    render(<Harness foods={await foods.listAll()} />)
    const input = screen.getByRole('textbox')
    const user = userEvent.setup()

    await user.click(input)
    fireEvent.mouseDown(screen.getByRole('button', { name: /Кабачок/ }))

    expect(input).toHaveFocus()
    // Список при этом остаётся открытым: выбор ещё впереди.
    expect(screen.getByRole('list', { name: 'Список продуктов' })).toBeInTheDocument()
  })
})
