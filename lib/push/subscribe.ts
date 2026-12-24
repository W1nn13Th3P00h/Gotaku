import type { SupabaseClient } from '@supabase/supabase-js'

import { urlBase64ToUint8Array } from '@/lib/push/vapid'
import { createClient } from '@/lib/supabase/client'

/**
 * Client, pas pur (accès navigateur + Supabase) — voir
 * `contracts/settings-screen.md`. Appelée uniquement depuis le gestionnaire de
 * clic du bouton « activer les notifications » (FR-003) : ni au montage, ni au
 * chargement de la page.
 */
export type SubscribeResult = { ok: true } | { ok: false; reason: 'permission_denied' | 'unsupported' }

/** Refus RLS de Postgres : ici, l'endpoint est déjà rattaché à un autre compte. */
const RLS_VIOLATION = '42501'

async function currentSubscription(): Promise<PushSubscription | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return null
  }
  const registration = await navigator.serviceWorker.getRegistration()
  return (await registration?.pushManager.getSubscription()) ?? null
}

/**
 * La permission vaut pour l'appareil, l'abonnement pour un compte : seul ce dernier
 * dit si le compte connecté recevra ses rappels ici. La RLS masque l'abonnement d'un
 * autre compte.
 */
export async function isSubscribedToPush(): Promise<boolean> {
  const subscription = await currentSubscription()
  if (!subscription) return false

  const { data, error } = await createClient()
    .from('push_subscriptions')
    .select('id')
    .eq('endpoint', subscription.endpoint)
    .maybeSingle()
  if (error) throw error

  return data !== null
}

/**
 * À appeler avant la déconnexion, tant que la session permet la suppression. Si
 * celle-ci échoue, le désabonnement du navigateur suffit : l'envoi suivant reçoit un
 * 404/410 et purge la ligne.
 */
export async function unsubscribeFromPush(): Promise<void> {
  const subscription = await currentSubscription()
  if (!subscription) return

  await Promise.allSettled([
    createClient().from('push_subscriptions').delete().eq('endpoint', subscription.endpoint),
    subscription.unsubscribe(),
  ])
}

export async function subscribeToPush(): Promise<SubscribeResult> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { ok: false, reason: 'unsupported' }
  }

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    return { ok: false, reason: 'permission_denied' }
  }

  const registration = await navigator.serviceWorker.ready

  const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  if (!vapidPublicKey) {
    throw new Error(
      "Variable d'environnement manquante : NEXT_PUBLIC_VAPID_PUBLIC_KEY. Voir quickstart.md § Pré-requis.",
    )
  }

  const subscribe = () =>
    registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    })

  const supabase = createClient()
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser()
  if (userError) throw userError
  if (!user) throw new Error('subscribeToPush appelée sans utilisateur authentifié')

  const pushSubscription = await subscribe()
  let { error } = await saveSubscription(supabase, user.id, pushSubscription)

  if (error?.code === RLS_VIOLATION) {
    // Appareil resté abonné pour un autre compte (session expirée sans déconnexion) :
    // un nouvel endpoint, et l'ancien sera purgé au prochain envoi.
    await pushSubscription.unsubscribe()
    ;({ error } = await saveSubscription(supabase, user.id, await subscribe()))
  }
  if (error) throw error

  return { ok: true }
}

function saveSubscription(supabase: SupabaseClient, userId: string, subscription: PushSubscription) {
  const { p256dh, auth } = subscription.toJSON().keys ?? {}
  if (!p256dh || !auth) {
    throw new Error('abonnement Web Push sans clés p256dh/auth')
  }

  return supabase.from('push_subscriptions').upsert(
    {
      user_id: userId,
      endpoint: subscription.endpoint,
      p256dh,
      auth,
      user_agent: navigator.userAgent,
    },
    { onConflict: 'endpoint' },
  )
}
