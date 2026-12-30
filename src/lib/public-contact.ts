import { z } from 'zod'
import { zmsg } from '../i18n/core.ts'
import { CUSTOMER_EMAIL_MAX } from './reservations.ts'

// The contact details of the public page, as the form and the server check them. All optional; trimmed; empty removes.
export const PUBLIC_ADDRESS_MAX = 200
export const PUBLIC_PHONE_MAX = 40

const max = (n: number) => z.string().trim().max(n, zmsg('validation.maxChars', { max: n }))
// Kept as typed: only the shape and the number of digits are checked.
const isPhone = (v: string) => /^\+?[\d ()-]+$/.test(v) && /^(\D*\d){6,15}\D*$/.test(v)

export const publicContactSchema = z.object({
  address: max(PUBLIC_ADDRESS_MAX).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u, zmsg('validation.oneLine')),
  phone: max(PUBLIC_PHONE_MAX).refine((v) => !v || isPhone(v), zmsg('validation.publicPhone')),
  email: max(CUSTOMER_EMAIL_MAX).refine((v) => !v || z.email().safeParse(v).success, zmsg('validation.emailInvalid')),
})

export type PublicContact = z.infer<typeof publicContactSchema>
