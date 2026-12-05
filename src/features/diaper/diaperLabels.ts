import type { DiaperType } from '../../lib/db/schema'
import { countLabel } from '../../lib/plural'

/** Типы, которые можно выбрать в форме, — в порядке кнопок быстрого добавления. */
export const DIAPER_TYPES = ['change', 'poop', 'both'] as const

export type SelectableDiaperType = (typeof DIAPER_TYPES)[number]

/**
 * Подписи типов со строчной буквы: они вставляются внутрь фраз
 * («Записано: покакал»), а не стоят сами по себе.
 */
export const DIAPER_TYPE_LABELS: Record<DiaperType, string> = {
  change: 'смена подгузника',
  poop: 'покакал',
  both: 'и то и другое',
  // Старый тип «пописал» остался в ранних записях: показываем его как обычную смену.
  pee: 'смена подгузника',
}

export function diaperTypeLabel(type: DiaperType): string {
  return DIAPER_TYPE_LABELS[type]
}

/** Старый тип «пописал» в форме выглядит как обычная смена подгузника. */
export function toSelectableType(type: DiaperType): SelectableDiaperType {
  return type === 'pee' ? 'change' : type
}

/** Подпись с заглавной буквы — для кнопок и строк списка, где она стоит сама по себе. */
export function diaperTypeTitle(type: DiaperType): string {
  const label = DIAPER_TYPE_LABELS[type]
  return label.charAt(0).toUpperCase() + label.slice(1)
}

/** «1 подгузник», «2 подгузника», «5 подгузников» — для заголовка раздела. */
export function diaperCountLabel(count: number): string {
  return countLabel(count, 'подгузник', 'подгузника', 'подгузников')
}
