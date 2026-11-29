import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router'
import { buttonStyles } from '../ui/Button'

export interface PageHeaderProps {
  title: string
  description?: string
  /** Кнопки справа от заголовка. */
  actions?: ReactNode
  /**
   * Адрес кнопки «назад» слева от заголовка — для разделов вне нижней навигации.
   * Пишите фиксированный адрес раздела, откуда приходят: history.back() после
   * прямого захода по ссылке выведет из приложения.
   */
  backTo?: string
}

/** Заголовок страницы: название, пояснение и действия. */
export function PageHeader({ title, description, actions, backTo }: PageHeaderProps) {
  return (
    <header className="mb-4 flex items-start justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2">
        {backTo && (
          <Link
            to={backTo}
            aria-label="Назад"
            title="Назад"
            className={buttonStyles({ variant: 'ghost', size: 'icon-sm' })}
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </Link>
        )}
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-bold tracking-tight">{title}</h1>
          {description && <p className="mt-1 text-sm text-fg-muted">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  )
}
