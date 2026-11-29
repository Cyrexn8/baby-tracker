import { feedings, foodTrials, foods } from '../../lib/repositories'
import { useLive } from '../../lib/hooks/useLive'

/** Каталог продуктов — по алфавиту. */
export function useFoodsCatalog() {
  const { data, loading, error } = useLive(() => foods.listAll(), [])
  return { foods: data ?? [], loading, error }
}

/** Все кормления ребёнка — из них собираются пробованные продукты. */
export function useChildFeedings(childId: string | null | undefined) {
  const { data, loading, error } = useLive(
    () => (childId ? feedings.listByChild(childId) : []),
    [childId],
  )
  return { feedings: data ?? [], loading, error }
}

/** Ручные отметки «уже пробовал» — без записи кормления. */
export function useFoodTrials(childId: string | null | undefined) {
  const { data, loading, error } = useLive(
    () => (childId ? foodTrials.listByChild(childId) : []),
    [childId],
  )
  return { trials: data ?? [], loading, error }
}
