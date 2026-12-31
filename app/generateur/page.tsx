import { loadGeneratorData } from '@/lib/bank/catalog'
import { getMobilityFocusZones, getPracticeZones } from '@/lib/personalization/queries'
import { getUserSettings } from '@/lib/settings/queries'
import { createClient } from '@/lib/supabase/server'

import { GeneratorScreen } from '@/app/generateur/generator-screen'

// Le catalogue, l'historique et les réglages dépendent de l'utilisateur connecté
// (RLS) et doivent refléter la banque et les réglages à l'instant du tap, jamais
// une réponse mise en cache d'un précédent visiteur ou d'une précédente génération.
export const dynamic = 'force-dynamic'

export default async function GeneratorPage() {
  const supabase = await createClient()

  const [{ catalog, history }, settings, practiceZones, mobilityFocusZones] = await Promise.all([
    loadGeneratorData(supabase),
    getUserSettings(supabase),
    getPracticeZones(supabase),
    getMobilityFocusZones(supabase),
  ])

  // Props RSC : uniquement des types sérialisables simples (chaînes, nombres),
  // les `Map`/`Date` du module `lib/bank/catalog.ts` sont reconstruites côté client.
  const lastPerformed = Object.fromEntries(
    [...history.lastPerformed].map(([id, date]) => [id, date.toISOString()]),
  )
  const zoneVolume30d = Object.fromEntries(history.zoneVolume30d)

  return (
    <GeneratorScreen
      catalog={catalog}
      lastPerformed={lastPerformed}
      zoneVolume30d={zoneVolume30d}
      availableEquipment={settings.availableEquipment}
      practices={settings.practices}
      mainPractice={settings.mainPractice}
      majorDeficitFocus={settings.majorDeficitFocus}
      practiceZones={practiceZones}
      mobilityFocusZones={mobilityFocusZones}
    />
  )
}
