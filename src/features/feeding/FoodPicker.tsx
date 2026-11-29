import { useEffect, useRef, useState, type ComponentPropsWithRef, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Food } from '../../lib/db/schema'
import { normalizeFoodName } from '../../lib/repositories'
import { Input } from '../../components/ui/Input'
import { foodEmoji } from './foodEmoji'
import { cn } from '../../lib/cn'

export interface FoodPickerProps extends ComponentPropsWithRef<'input'> {
  /** Каталог продуктов: то, что показываем в списке. */
  foods: Food[]
  /** Выбор продукта из списка: подставляет название в поле. */
  onPick: (name: string) => void
}

/**
 * Поле «Блюдо» со списком продуктов: открывается при фокусе и по стрелке,
 * сужается по мере ввода, листается колесом или пальцем. Выбор закрывает
 * список и оставляет поле заполненным; своё название можно вписать руками.
 */
export function FoodPicker({ foods, onPick, className, onKeyDown, onFocus, onBlur, ...inputProps }: FoodPickerProps) {
  const [open, setOpen] = useState(false)
  const wrapperRef = useRef<HTMLDivElement>(null)

  const query = normalizeFoodName(String(inputProps.value ?? ''))
  const matches =
    query === '' ? foods : foods.filter((food) => normalizeFoodName(food.name).includes(query))

  // Клик или тап мимо поля и списка закрывает список.
  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: globalThis.MouseEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [open])

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && open) {
      // Закрываем только список: Esc не должен закрыть всю панель формы.
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
    onKeyDown?.(event)
  }

  const handleFocus = (event: FocusEvent<HTMLInputElement>) => {
    onFocus?.(event)
    setOpen(true)
  }

  // React onBlur всплывает: ловим уход фокуса со всей обёртки — поля, стрелки и списка.
  const handleWrapperBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!wrapperRef.current?.contains(event.relatedTarget as Node)) setOpen(false)
  }

  // Кнопки списка не отбирают фокус у поля: иначе клик по варианту упирался бы в blur.
  const keepFocus = (event: MouseEvent) => event.preventDefault()

  return (
    <div ref={wrapperRef} className="relative" onBlur={handleWrapperBlur}>
      <Input
        {...inputProps}
        className={cn(className, 'pr-10')}
        onFocus={handleFocus}
        onBlur={onBlur}
        onKeyDown={handleKeyDown}
      />
      <button
        type="button"
        aria-label={open ? 'Скрыть список продуктов' : 'Показать список продуктов'}
        onMouseDown={keepFocus}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
        className="absolute top-1/2 right-1 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-muted"
      >
        <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-1.5 rounded-xl bg-surface p-1.5 inset-ring-1 inset-ring-line shadow-lg">
          <ul aria-label="Список продуктов" className="max-h-56 overflow-y-auto overscroll-contain">
            {matches.map((food) => (
              <li key={food.id}>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => {
                    onPick(food.name)
                    setOpen(false)
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-base hover:bg-primary-soft"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {/* Значок — украшение: скринридер читает только название. */}
                    <span aria-hidden="true" className="shrink-0">
                      {foodEmoji(food.name, food.category)}
                    </span>
                    <span className="truncate font-medium">{food.name}</span>
                  </span>
                  {food.category && <span className="shrink-0 text-xs text-fg-muted">{food.category}</span>}
                </button>
              </li>
            ))}
            {matches.length === 0 && (
              <li className="px-3 py-2 text-sm text-fg-muted">Не нашлось — впишите своё название</li>
            )}
          </ul>
        </div>
      )}
    </div>
  )
}
