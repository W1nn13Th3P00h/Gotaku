import { Page } from '@/components/ui/page'

/**
 * Squelette affiché dès le tap, le temps que la page serveur réponde. Placé à la
 * racine, il couvre toutes les routes : les écrans sont assez proches (titre puis
 * cartes) pour partager un seul gabarit.
 */
export default function Loading() {
  return (
    <Page>
      <div role="status" className="flex flex-col gap-4 motion-safe:animate-pulse">
        <span className="sr-only">Chargement…</span>
        <div className="mt-11 h-8 w-40 rounded-lg bg-subtle" />
        <div className="mt-4 h-24 rounded-xl bg-subtle" />
        <div className="h-24 rounded-xl bg-subtle" />
        <div className="h-24 rounded-xl bg-subtle" />
      </div>
    </Page>
  )
}
