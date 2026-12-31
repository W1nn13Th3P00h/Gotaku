import { getReminders } from '@/lib/push/queries'
import { getUserSettings } from '@/lib/settings/queries'
import { createClient } from '@/lib/supabase/server'

import { SettingsScreen } from '@/app/settings/settings-screen'

// Les rappels et les réglages dépendent de l'utilisateur connecté (RLS) : jamais de
// réponse mise en cache d'un précédent visiteur.
export const dynamic = 'force-dynamic'

export const metadata = { title: 'Réglages — Gokaku' }

export default async function SettingsPage() {
  const supabase = await createClient()
  const [{ data: auth }, reminders, settings] = await Promise.all([
    supabase.auth.getClaims(),
    getReminders(supabase),
    getUserSettings(supabase),
  ])

  return (
    <SettingsScreen
      email={auth?.claims.email ?? ''}
      reminders={reminders}
      availableEquipment={settings.availableEquipment}
      practices={settings.practices}
      mainPractice={settings.mainPractice}
      majorDeficitFocus={settings.majorDeficitFocus}
    />
  )
}
