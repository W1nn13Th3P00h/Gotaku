'use client'

import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, FormMessage, inputClasses } from '@/components/ui/field'
import { Section } from '@/components/ui/page'
import { MIN_PASSWORD_LENGTH, changePassword, type PasswordError } from '@/lib/account/password'
import { unsubscribeFromPush } from '@/lib/push/subscribe'
import { createClient } from '@/lib/supabase/client'

const ERROR_MESSAGES: Record<PasswordError, string> = {
  MISSING_CURRENT: 'Saisis ton mot de passe actuel.',
  TOO_SHORT: `Le nouveau mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`,
  MISMATCH: 'Les deux saisies du nouveau mot de passe diffèrent.',
  UNCHANGED: "Le nouveau mot de passe est identique à l'actuel.",
  WRONG_CURRENT: 'Mot de passe actuel incorrect.',
  REJECTED: 'Mot de passe trop faible, choisis-en un autre.',
}

/** Au-delà, la déconnexion part quand même : elle ne doit jamais rester bloquée. */
const UNSUBSCRIBE_TIMEOUT_MS = 3000

type State = { kind: 'idle' | 'saving' | 'saved' } | { kind: 'error'; message: string }

export function AccountSection({ email }: { email: string }) {
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [signingOut, setSigningOut] = useState(false)

  async function handlePasswordSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formElement = event.currentTarget
    const form = new FormData(formElement)
    setState({ kind: 'saving' })

    try {
      const result = await changePassword(createClient(), email, {
        current: String(form.get('current') ?? ''),
        next: String(form.get('next') ?? ''),
        confirmation: String(form.get('confirmation') ?? ''),
      })
      if (!result.ok) {
        setState({ kind: 'error', message: ERROR_MESSAGES[result.reason] })
        return
      }
      formElement.reset()
      setState({ kind: 'saved' })
    } catch {
      setState({ kind: 'error', message: 'Changement impossible, réessaie.' })
    }
  }

  async function handleSignOut(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formElement = event.currentTarget
    setSigningOut(true)
    // Sans ça, cet appareil continuerait à recevoir les rappels du compte quitté.
    await Promise.race([
      unsubscribeFromPush().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, UNSUBSCRIBE_TIMEOUT_MS)),
    ])
    // `submit()` ne redéclenche pas `onSubmit`.
    formElement.submit()
  }

  return (
    <Section title="Compte" className="mt-8">
      <Card>
        <p className="text-sm text-muted">Connecté avec {email}</p>

        <form onSubmit={handlePasswordSubmit} className="mt-4 flex flex-col gap-4">
          {/* Permet au gestionnaire de mots de passe de mettre à jour le bon compte. */}
          <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
          <Field label="Mot de passe actuel">
            <input
              name="current"
              type="password"
              autoComplete="current-password"
              required
              className={inputClasses}
            />
          </Field>
          <Field label="Nouveau mot de passe" hint={`${MIN_PASSWORD_LENGTH} caractères minimum.`}>
            <input
              name="next"
              type="password"
              autoComplete="new-password"
              required
              className={inputClasses}
            />
          </Field>
          <Field label="Confirmer le nouveau mot de passe">
            <input
              name="confirmation"
              type="password"
              autoComplete="new-password"
              required
              className={inputClasses}
            />
          </Field>
          {state.kind === 'error' ? <FormMessage kind="error">{state.message}</FormMessage> : null}
          {state.kind === 'saved' ? (
            <FormMessage kind="success">Mot de passe modifié.</FormMessage>
          ) : null}
          <Button type="submit" block disabled={state.kind === 'saving'}>
            {state.kind === 'saving' ? 'Modification…' : 'Changer le mot de passe'}
          </Button>
        </form>
      </Card>

      <form action="/auth/signout" method="post" onSubmit={handleSignOut} className="mt-4">
        <Button type="submit" block disabled={signingOut}>
          {signingOut ? 'Déconnexion…' : 'Se déconnecter'}
        </Button>
      </form>
    </Section>
  )
}
