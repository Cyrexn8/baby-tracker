/**
 * Код приглашения в семью: 8 символов без похожих (0/O, 1/I/L) —
 * код диктуют по телефону. Алфавит совпадает с проверкой в supabase/schema.sql.
 */

export const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export const INVITE_CODE_PATTERN = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/

/** Новый код из 8 символов через crypto.getRandomValues. */
export function generateInviteCode(): string {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  // В алфавите 32 знака — степень двойки, поэтому остаток от деления
  // случайного байта не даёт перекоса: все символы равновероятны.
  let code = ''
  for (const byte of bytes) code += INVITE_ALPHABET[byte % INVITE_ALPHABET.length]
  return code
}

/** Код из поля ввода: верхний регистр, только буквы и цифры (« abcd-efg1 » → «ABCDEFG1»). */
export function normalizeInviteCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** Для показа: «ABCD-EFG1». */
export function formatInviteCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`
}
