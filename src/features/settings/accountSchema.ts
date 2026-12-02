import { z } from 'zod'

/**
 * Форма входа и регистрации. Пароль — минимум 6 символов: столько требует
 * сервер Supabase, короче он отклонит ещё до проверки.
 */
export const accountFormSchema = z.object({
  email: z.string().trim().min(1, 'Введите email').pipe(z.email('Не похоже на email')),
  password: z.string().min(6, 'Пароль — минимум 6 символов'),
})

export type AccountFormValues = z.infer<typeof accountFormSchema>
