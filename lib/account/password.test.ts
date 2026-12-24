import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { changePassword, validatePassword } from '@/lib/account/password'

const valid = { current: 'provisoire', next: 'nouveau-secret', confirmation: 'nouveau-secret' }

function fakeSupabase(signInCode?: string, updateCode?: string) {
  const signInWithPassword = vi.fn(async () => ({ error: signInCode ? { code: signInCode } : null }))
  const updateUser = vi.fn(async () => ({ error: updateCode ? { code: updateCode } : null }))
  const client = { auth: { signInWithPassword, updateUser } } as unknown as SupabaseClient
  return { client, updateUser }
}

describe('validatePassword', () => {
  it.each([
    [{ ...valid, current: '' }, 'MISSING_CURRENT'],
    [{ ...valid, next: 'court', confirmation: 'court' }, 'TOO_SHORT'],
    [{ ...valid, confirmation: 'autre-secret' }, 'MISMATCH'],
    [{ ...valid, current: valid.next }, 'UNCHANGED'],
    [valid, null],
  ])('%o donne %s', (input, expected) => {
    expect(validatePassword(input)).toBe(expected)
  })
})

describe('changePassword', () => {
  it('ne modifie rien si le mot de passe actuel est faux', async () => {
    const { client, updateUser } = fakeSupabase('invalid_credentials')
    expect(await changePassword(client, 'a@example.com', valid)).toEqual({
      ok: false,
      reason: 'WRONG_CURRENT',
    })
    expect(updateUser).not.toHaveBeenCalled()
  })

  it('enregistre le nouveau mot de passe', async () => {
    const { client, updateUser } = fakeSupabase()
    expect(await changePassword(client, 'a@example.com', valid)).toEqual({ ok: true })
    expect(updateUser).toHaveBeenCalledWith({
      password: valid.next,
      current_password: valid.current,
    })
  })

  it('signale un mot de passe refusé par Supabase', async () => {
    const { client } = fakeSupabase(undefined, 'weak_password')
    expect(await changePassword(client, 'a@example.com', valid)).toEqual({
      ok: false,
      reason: 'REJECTED',
    })
  })
})
