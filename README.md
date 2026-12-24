# Gokaku

Application privée, quelques comptes indépendants, d'accompagnement aux séances de mobilité et
d'étirements. Banque d'exercices taggée, générateur de séance sous contrainte de durée,
exécution guidée au timer, rappel push quotidien.

Périmètre, écrans et algorithme : voir `docs/`. `CLAUDE.md` porte les règles de travail.

## Mise en route

```bash
npm install
cp .env.example .env.local     # puis remplir les clés Supabase
npx supabase link --project-ref <ref-du-projet>
npx supabase db push --remote # applique les migrations
npm run seed                   # valide data/exercises.json et pousse en base
npm run dev
```

`.env.local` n'est pas versionné et ne doit jamais l'être.

## Authentification

Adresse et mot de passe, un compte par personne. Chaque compte a ses propres réglages,
rappels, séances, modèles et trophées, isolés par la RLS. La banque est commune.

L'application n'appelle jamais `signUp`. L'inscription publique doit être désactivée dans
Authentication > Sign In / Providers, sinon l'endpoint Supabase reste ouvert à tous.

Tout se gère dans Authentication > Users :

- **Ajouter un compte** : Add user, avec un mot de passe provisoire et « Auto Confirm
  User » coché. La personne le remplace ensuite dans Réglages > Compte.
- **Mot de passe oublié** : aucun parcours dans l'app, le réinitialiser côté Supabase.
- **Supprimer un compte** : efface aussi définitivement toutes ses données, en cascade.

## Commandes

| Commande | Effet |
| --- | --- |
| `npm run dev` | développement local |
| `npm run test` | tests unitaires |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run seed` | valide `data/exercises.json` et pousse en base |
| `npm run seed:check` | valide seulement, n'écrit rien |
| `npm run db:types` | régénère `types/database.ts` depuis le projet lié |
| `npx supabase db push --remote` | applique les migrations |

## Banque d'exercices

`data/exercises.json` est la source de vérité, versionnée. Aucune saisie par formulaire,
aucune édition depuis l'interface. Le `slug` est la clé d'idempotence du seed.

Un slug retiré du JSON n'est pas supprimé en base mais passé à `active = false` :
`session_items` référence les exercices, et l'historique ne se réécrit pas.

## Structure

```
app/                  routes Next.js (App Router)
lib/referentials.ts   référentiels fermés, miroir de docs/data-model.md
lib/bank/             schéma Zod de la banque et ses tests
lib/generator/        module pur du générateur (lot 2)
lib/supabase/         clients navigateur, serveur et proxy
proxy.ts              protection globale des routes
scripts/seed.ts       npm run seed
supabase/migrations/  schéma SQL
data/exercises.json   banque
docs/                 spécifications de référence
```
