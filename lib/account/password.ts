import type { SupabaseClient } from '@supabase/supabase-js'

/** Changement de mot de passe depuis les réglages, l'actuel étant exigé. */

export const MIN_PASSWORD_LENGTH = 8

export type PasswordInput = { current: string; next: string; confirmation: string }

export type PasswordError =
  | 'MISSING_CURRENT'
  | 'TOO_SHORT'
  | 'MISMATCH'
  | 'UNCHANGED'
  | 'WRONG_CURRENT'
  | 'REJECTED'

export type ChangePasswordResult = { ok: true } | { ok: false; reason: PasswordError }

export function validatePassword(input: PasswordInput): PasswordError | null {
  if (!input.current) return 'MISSING_CURRENT'
  if (input.next.length < MIN_PASSWORD_LENGTH) return 'TOO_SHORT'
  if (input.next !== input.confirmation) return 'MISMATCH'
  if (input.next === input.current) return 'UNCHANGED'
  return null
}

/**
 * `updateUser` ne vérifie l'ancien mot de passe que si le projet Supabase est
 * configuré pour : la reconnexion le garantit quel que soit ce réglage.
 */
export async function changePassword(
  supabase: SupabaseClient,
  email: string,
  input: PasswordInput,
): Promise<ChangePasswordResult> {
  const invalid = validatePassword(input)
  if (invalid) return { ok: false, reason: invalid }

  const { error: signInError } = await supabase.auth.signInWithPassword({
    email,
    password: input.current,
  })
  if (signInError) {
    if (signInError.code === 'invalid_credentials') return { ok: false, reason: 'WRONG_CURRENT' }
    throw signInError
  }

  const { error } = await supabase.auth.updateUser({
    password: input.next,
    current_password: input.current,
  })
  if (error) {
    if (error.code === 'weak_password') return { ok: false, reason: 'REJECTED' }
    if (error.code === 'same_password') return { ok: false, reason: 'UNCHANGED' }
    throw error
  }

  return { ok: true }
}
