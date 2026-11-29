import type { FoodSeed } from '../../lib/repositories'
import { foods } from '../../lib/repositories'

/**
 * Тестовый список продуктов прикорма. Временный: пользователь пришлёт настоящий
 * каталог позже — тогда заменим этот массив. Идентификаторы фиксированные
 * (`food-test-*`), поэтому сид можно звать при каждом запуске: существующие
 * записи он не трогает, досыпает только отсутствующие.
 */
export const TEST_FOODS: readonly FoodSeed[] = [
  { id: 'food-test-01', name: 'Кабачок', category: 'Овощи' },
  { id: 'food-test-02', name: 'Цветная капуста', category: 'Овощи' },
  { id: 'food-test-03', name: 'Брокколи', category: 'Овощи' },
  { id: 'food-test-04', name: 'Морковь', category: 'Овощи' },
  { id: 'food-test-05', name: 'Тыква', category: 'Овощи' },
  { id: 'food-test-06', name: 'Картофель', category: 'Овощи' },
  { id: 'food-test-07', name: 'Яблоко', category: 'Фрукты' },
  { id: 'food-test-08', name: 'Груша', category: 'Фрукты' },
  { id: 'food-test-09', name: 'Банан', category: 'Фрукты' },
  { id: 'food-test-10', name: 'Чернослив', category: 'Фрукты' },
  { id: 'food-test-11', name: 'Абрикос', category: 'Фрукты' },
  { id: 'food-test-12', name: 'Гречневая каша', category: 'Каши' },
  { id: 'food-test-13', name: 'Рисовая каша', category: 'Каши' },
  { id: 'food-test-14', name: 'Овсяная каша', category: 'Каши' },
  { id: 'food-test-15', name: 'Кукурузная каша', category: 'Каши' },
  { id: 'food-test-16', name: 'Индейка', category: 'Мясо и рыба' },
  { id: 'food-test-17', name: 'Кролик', category: 'Мясо и рыба' },
  { id: 'food-test-18', name: 'Курица', category: 'Мясо и рыба' },
  { id: 'food-test-19', name: 'Говядина', category: 'Мясо и рыба' },
  { id: 'food-test-20', name: 'Треска', category: 'Мясо и рыба' },
  { id: 'food-test-21', name: 'Творог', category: 'Молочное' },
  { id: 'food-test-22', name: 'Кефир', category: 'Молочное' },
  { id: 'food-test-23', name: 'Йогурт детский', category: 'Молочное' },
  { id: 'food-test-24', name: 'Сыр', category: 'Молочное' },
  { id: 'food-test-25', name: 'Желток', category: 'Другое' },
  { id: 'food-test-26', name: 'Детское печенье', category: 'Другое' },
]

/** Досыпает в базу продукты из тестового списка, которых ещё нет. */
export async function ensureFoodsSeeded(): Promise<void> {
  await foods.ensureSeeded(TEST_FOODS)
}
