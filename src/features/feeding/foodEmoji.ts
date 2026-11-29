import { normalizeFoodName } from '../../lib/repositories'

/**
 * Значки продуктов (emoji): к названиям из каталога и вписанным вручную.
 * Порядок выбора: значок продукта → значок категории → общий.
 * Ключи — нормализованные названия, поэтому регистр и «ё» не важны.
 * Когда пользователь пришлёт настоящий каталог, карту продуктов дополним.
 */
export const CATEGORY_EMOJI: Record<string, string> = {
  Овощи: '🥗',
  Фрукты: '🍎',
  Каши: '🥣',
  'Мясо и рыба': '🍖',
  Молочное: '🥛',
  Другое: '🍽️',
}

const PRODUCT_EMOJI: Record<string, string> = {
  кабачок: '🥒',
  'цветная капуста': '🥬',
  брокколи: '🥦',
  морковь: '🥕',
  тыква: '🎃',
  картофель: '🥔',
  яблоко: '🍎',
  груша: '🍐',
  банан: '🍌',
  чернослив: '🥫',
  абрикос: '🍑',
  'гречневая каша': '🌾',
  'рисовая каша': '🍚',
  'овсяная каша': '🥣',
  'кукурузная каша': '🌽',
  индейка: '🦃',
  кролик: '🐰',
  курица: '🍗',
  говядина: '🥩',
  треска: '🐟',
  творог: '🥛',
  кефир: '🍶',
  'йогурт детский': '🧃',
  сыр: '🧀',
  желток: '🥚',
  'детское печенье': '🍪',
}

/** Запасной значок: продукт не узнали и категория не помогла. */
export const DEFAULT_FOOD_EMOJI = '🍽️'

/** Значок для названия и категории продукта. */
export function foodEmoji(name: string, category: string | null): string {
  const byProduct = PRODUCT_EMOJI[normalizeFoodName(name)]
  if (byProduct) return byProduct
  if (category !== null) {
    const byCategory = CATEGORY_EMOJI[category]
    if (byCategory) return byCategory
  }
  return DEFAULT_FOOD_EMOJI
}
