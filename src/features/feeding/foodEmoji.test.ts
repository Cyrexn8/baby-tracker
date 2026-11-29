import { describe, expect, it } from 'vitest'
import { CATEGORY_EMOJI, DEFAULT_FOOD_EMOJI, foodEmoji } from './foodEmoji'

describe('foodEmoji', () => {
  it('берёт значок по продукту; регистр и «ё» не важны', () => {
    expect(foodEmoji('Кабачок', 'Овощи')).toBe('🥒')
    expect(foodEmoji('  КАБАЧОК ', null)).toBe('🥒')
    expect(foodEmoji('гречневая каша', 'Каши')).toBe('🌾')
  })

  it('у неизвестного продукта берёт значок категории', () => {
    expect(foodEmoji('Пюре неизвестное', 'Фрукты')).toBe(CATEGORY_EMOJI['Фрукты'])
    expect(foodEmoji('Нечто новое', 'Мясо и рыба')).toBe(CATEGORY_EMOJI['Мясо и рыба'])
  })

  it('без продукта и категории — общий значок', () => {
    expect(foodEmoji('Компот', null)).toBe(DEFAULT_FOOD_EMOJI)
    expect(foodEmoji('Компот', 'Такой категории нет')).toBe(DEFAULT_FOOD_EMOJI)
    expect(foodEmoji('   ', null)).toBe(DEFAULT_FOOD_EMOJI)
  })
})
