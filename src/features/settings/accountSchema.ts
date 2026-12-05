import { z } from 'zod'

/** Email — общий для входа, регистрации и письма сброса пароля. */
export const emailSchema = z.string().trim().min(1, 'Введите email').pipe(z.email('Не похоже на email'))

/**
 * Форма входа и регистрации. Пароль — минимум 6 символов: столько требует
 * сервер Supabase, короче он отклонит ещё до проверки.
 */
export const accountFormSchema = z.object({
  email: emailSchema,
  password: z.string().min(6, 'Пароль — минимум 6 символов'),
})

export type AccountFormValues = z.infer<typeof accountFormSchema>

/** Форма «Забыли пароль?»: только email — ссылку для сброса пришлют на него. */
export const resetPasswordFormSchema = z.object({ email: emailSchema })

export type ResetPasswordFormValues = z.infer<typeof resetPasswordFormSchema>

/** Форма нового пароля: по ссылке из письма или по кнопке «Сменить пароль». */
export const newPasswordFormSchema = z.object({
  password: z.string().min(6, 'Пароль — минимум 6 символов'),
})

export type NewPasswordFormValues = z.infer<typeof newPasswordFormSchema>
