# Générateur de séance

Module pur, dans `lib/generator/`. Aucune dépendance à React, à Supabase, à `Date.now()`
ou à `Math.random()`. Tout ce dont il a besoin lui est passé en entrée, y compris l'instant
de référence et la seed. C'est ce qui le rend testable et ce qui rend une séance
reproductible.

## Contrat

```ts
type GeneratorInput = {
  targetDurationS: number;
  zones: ZoneCode[];              // non vide
  equipment: EquipmentCode[];     // vide = sans matériel
  goal?: 'mobility' | 'strength' | 'mixed'; // défaut 'mixed', aucun filtre
  excludedTypes?: ExerciseType[];
  requiredTypes?: ExerciseType[]; // au moins un exercice de chacun
  maxIntensity?: 1 | 2 | 3;
  preferNeglectedZones?: boolean; // défaut false
  toleranceS?: number;            // défaut TOLERANCE_S (15) ; étape 5 uniquement
  priorityZones?: ZoneCode[];     // zones de la région prioritaire ; défaut absent, voir étape 3
};

type GeneratorContext = {
  catalog: Exercise[];                        // exercices actifs uniquement
  lastPerformed: Map<ExerciseId, Date>;       // absent = jamais réalisé
  zoneVolume30d: Map<ZoneCode, number>;       // secondes travaillées sur 30 jours
  now: Date;
  seed: number;
};

type GeneratorResult =
  | { ok: true; items: SessionItem[]; totalDurationS: number; coverage: ZoneCoverage[] }
  | { ok: false; reason: FailureReason; detail: FailureDetail };
```

## Constantes

```
TRANSITION_S        = 10    // temps mort compté après chaque exercice
FRESHNESS_WINDOW_D  = 14    // saturation de la fraîcheur
FRESHNESS_FLOOR     = 0.1   // aucun exercice n'est jamais définitivement exclu
NEVER_DONE_BONUS    = 1.2   // léger avantage aux exercices jamais réalisés
NOISE_MIN           = 0.85
NOISE_MAX           = 1.15
ZONE_NEED_FLOOR     = 0.05  // une zone déjà servie garde un poids résiduel
TOLERANCE_S         = 15    // écart accepté sur la durée totale finale, valeur par
                             // défaut de `input.toleranceS` (voir étape 5)
VARIATION_PROBABILITY = 0.3  // proba qu'une séance reçoive l'exercice bonus
VARIATION_BUDGET_SHARE = 0.15 // part du budget total réservée au slot bonus
TYPE_ORDER          = [massage, active_stretch, passive_stretch, muscle_activation]
POSITION_ORDER      = [standing, wall, hanging, seated, quadruped, side_lying, supine, prone]
```

`TYPE_ORDER` place le massage en ouverture, l'activation en clôture, ce qui correspond à
une séance qui précède un entraînement. C'est une constante, pas une règle en dur dans le
code, elle doit pouvoir être réordonnée en un seul endroit.

## Étape 1, filtrage

Un exercice est candidat s'il vérifie toutes les conditions suivantes :

- `active` vrai
- son matériel requis est entièrement inclus dans le matériel disponible
- au moins une de ses zones appartient aux zones demandées
- son type n'est pas dans `excludedTypes`
- son intensité est inférieure ou égale à `maxIntensity`
- il convient à l'objectif `goal` :
  - `strength` : `is_strength` vrai
  - `mobility` : tout sauf le renfo pur, c'est-à-dire `is_strength` vrai et type
    `muscle_activation`. Un étirement marqué renfo reste candidat
  - `mixed` ou absent : aucune contrainte

L'inclusion du matériel est stricte. Un exercice réclamant un élastique et un rouleau
n'est candidat que si les deux sont disponibles.

## Étape 2, coût temps

```
cost(e) = e.duration_target_s * (e.symmetry === 'asymmetric' ? 2 : 1) + TRANSITION_S
```

Le budget initial vaut `targetDurationS`. Le dernier `TRANSITION_S` d'une séance est du
temps réellement consommé entre deux exercices, il reste compté, l'écart final est absorbé
par l'ajustement de l'étape 5.

## Étape 2 bis, exercice de variation (bonus)

Insérée entre l'étape 2 (coût) et l'étape 3 (pondération normale). Elle offre, de
façon occasionnelle, un exercice hors des zones demandées, pour casser la routine
sans jamais mettre en péril la durée cible ni faire échouer une séance qui aurait
réussi sans elle.

Les trois échecs (`EMPTY_CATALOG`, `BUDGET_TOO_SMALL`, `ZONES_UNSERVABLE`) sont
tranchés avant cette étape, sur le budget total et les zones demandées, sans tenir
compte du bonus. Le bonus ne peut donc jamais provoquer un échec qui n'existerait
pas sans lui.

```
actif = rng.uniform() < VARIATION_PROBABILITY
```

Le rng est consommé pour ce tirage même quand le bonus s'annule ensuite : on ne
revient jamais en arrière sur sa consommation, c'est la condition du déterminisme.

Si actif, les zones éligibles sont les zones du référentiel qui ne sont pas dans
`input.zones`, restreintes à celles ayant au moins un candidat filtrable avec les
mêmes règles que l'étape 1, sauf la contrainte de zone (objectif `goal` respecté,
matériel disponible inclus strictement, type pas dans `excludedTypes`, intensité inférieure ou égale à
`maxIntensity`, `active` vrai). Si cet ensemble est vide, le bonus s'annule
silencieusement : pas d'échec, pas de dégradation visible.

Une zone bonus est ensuite tirée parmi les zones éligibles, roue de la fortune,
même mécanique que le reste du générateur :

```
weight(z) = 1 / (zoneVolume30d(z) + VARIATION_ZONE_EPSILON)
```

Une zone jamais travaillée (volume nul) obtient ainsi le poids le plus élevé, ce
qui est le comportement recherché, plutôt qu'une division par zéro.

Les candidats bonus sont les exercices filtrés sur cette zone tirée, mêmes règles
que l'étape 1, la zone remplacée par la zone bonus. Leur poids reprend la
fraîcheur et le bruit de l'étape 3, mais jamais le besoin de zone, qui n'a pas de
sens hors des zones demandées (équivalent à le fixer à 1) :

```
weight(e) = freshness(e) * noise
```

Le budget du slot bonus est plafonné :

```
slot = min(VARIATION_BUDGET_SHARE * targetDurationS, remaining)
```

où `remaining` est le budget total intact à ce stade, avant toute sélection. Un
tirage pondéré retient un candidat bonus parmi ceux dont `cost(e) <= slot`. Si
aucun candidat n'entre dans ce budget, le bonus s'annule silencieusement.

Un candidat bonus retenu est ajouté à `selected`, retiré du catalogue candidat
pour la suite, et son coût est déduit de `remaining`. L'étape 4 (sélection
normale) s'exécute ensuite sur ce budget réduit et ce catalogue restreint : les
autres exercices de la zone bonus restent disponibles pour la suite, mais en
pratique ils ne seront candidats à rien d'autre puisque leur zone n'est pas
demandée.

L'exercice bonus n'est marqué nulle part : c'est un `SessionItem` comme un autre
pour l'ajustement fin (étape 5) et l'ordonnancement (étape 6). Il n'apparaît pas
dans la couverture retournée (étape 7), qui n'itère que sur `input.zones` — sa
zone n'en fait par construction jamais partie.

## Étape 3, pondération

Trois facteurs multiplicatifs, évalués à chaque tour de boucle.

Fraîcheur, qui casse la routine :

```
daysSince = (now - lastPerformed(e)) / 1 jour
freshness(e) = lastPerformed(e) === undefined
  ? NEVER_DONE_BONUS
  : clamp(daysSince / FRESHNESS_WINDOW_D, FRESHNESS_FLOOR, 1)
```

Besoin de zone, qui équilibre la couverture. Pour chaque zone demandée, une part cible de
budget est calculée : `targetShare`. C'est ce calcul que `priorityZones` modifie ; tout le
reste (deficit, zoneNeed) est inchangé et continue de raisonner en part de budget, quelle
que soit la façon dont ces parts ont été réparties.

```
targetShare(z)   = part de budget visée pour z
allocatedShare(z)= budget déjà attribué aux exercices retenus dont z est une zone
deficit(z)       = max(targetShare(z) - allocatedShare(z), 0)
zoneNeed(e)      = max over z in (zones(e) ∩ Z) of deficit(z), floored at ZONE_NEED_FLOOR
```

Une zone secondaire compte autant qu'une zone primaire dans le calcul du déficit. C'est
volontaire : un exercice qui touche trois zones demandées doit être avantagé.

### Calcul de `targetShare`, priorité de région

`input.priorityZones`, quand fourni et non vide, porte les zones de la région prioritaire
(la première région choisie côté interface, `app/generateur/generator-screen.tsx`). Le
calcul se fait en deux groupes plutôt qu'un seul :

```
P = priorityZones ∩ zones     // zones prioritaires effectivement demandées
S = zones \ P                 // zones secondaires
```

Si `P` est vide, ou si `S` est vide (une seule région sélectionnée, ou `priorityZones`
couvre déjà toute la demande), le calcul retombe sur un groupe unique et se comporte
exactement comme en l'absence de `priorityZones` : c'est le cas par défaut,
rétrocompatible.

Si `P` et `S` sont tous deux non vides, chaque groupe reçoit une enveloppe fixe avant
répartition interne :

```
enveloppe(P) = 0.5
enveloppe(S) = 0.5
```

Dans chaque groupe, la répartition interne suit exactement la même règle qu'un groupe
unique aujourd'hui : égale par défaut, ou pondérée par l'inverse du volume travaillé sur
30 jours (normalisé au sein du groupe, pas globalement) si `preferNeglectedZones` est
vrai.

```
# égalité (préférNeglectedZones faux)
targetShare(z) = enveloppe(groupe(z)) / |groupe(z)|

# pondéré par la fraîcheur du volume (preferNeglectedZones vrai)
w(z)           = 1 / (zoneVolume30d(z) + ZONE_VOLUME_EPSILON_S)
targetShare(z) = enveloppe(groupe(z)) * w(z) / Σ w(z') pour z' dans groupe(z)
```

Une seule région sélectionnée (`S` vide) : elle reçoit l'enveloppe complète, 1.0,
répartie également (ou pondérée) entre ses zones — comportement inchangé de ce cas, pas
de régression sur les séances à une seule région.

`computeTargetShares()` reste une fonction pure de `lib/generator/weighting.ts` : elle ne
fait que produire la carte `ZoneCode -> targetShare`, le reste de l'algorithme (deficit,
zoneNeed, sélection) ne sait pas qu'une priorité existe.

Bruit, pour que deux séances aux mêmes paramètres diffèrent :

```
noise = rng.uniform(NOISE_MIN, NOISE_MAX)
```

Poids final :

```
weight(e) = freshness(e) * zoneNeed(e) * noise
```

Le générateur utilisé est un PRNG déterministe seedé (mulberry32 suffit), jamais
`Math.random()`.

## Étape 4, sélection

```
selected = []
remaining = targetDurationS

# 1. satisfaire requiredTypes en priorité
for t in requiredTypes:
    pool = candidats de type t, cost <= remaining
    if pool vide: continue   # signalé dans le résultat, non bloquant
    pick = tirage pondéré(pool)
    selected.push(pick); remaining -= cost(pick); retirer pick du catalogue

# 2. remplir le budget
loop:
    pool = candidats restants avec cost(e) <= remaining
    if pool vide: break
    pick = tirage pondéré(pool)
    selected.push(pick); remaining -= cost(pick); retirer pick du catalogue
    recalculer les allocatedShare
```

Tirage pondéré : roue de la fortune sur la somme des poids, sans remise. Un exercice retenu
ne peut jamais réapparaître dans la même séance.

## Étape 5, ajustement fin de la durée

À la sortie de la boucle, `remaining` est positif et inférieur au coût du plus petit
candidat restant. C'est cet écart que l'ajustement absorbe, en jouant dans la plage
autorisée de chaque exercice retenu.

Le seuil utilisé est `input.toleranceS` si fourni, sinon `TOLERANCE_S`. C'est un champ
optionnel de `GeneratorInput` : tout appelant qui ne le fournit pas garde exactement le
comportement d'avant son introduction (rétrocompatible). Il n'agit que sur cette étape,
jamais sur la correction du budget des étapes 1 à 4.

```
tolerance = input.toleranceS ?? TOLERANCE_S

if remaining > tolerance:
    flex(i)  = (duration_max_s(i) - duration_target_s(i)) * (per_side(i) ? 2 : 1)
    total    = somme des flex
    si total > 0: répartir min(remaining, total) au prorata de flex(i),
                  arrondi à 5 secondes, sans dépasser duration_max_s
```

Le cas symétrique existe aussi. Si un ajout manuel ou un remplacement fait dépasser la
durée cible, on rétracte vers les minimums au prorata de
`duration_target_s - duration_min_s`, et seulement si cela ne suffit pas, on retire
l'exercice de plus faible poids.

Sur un exercice asymétrique, l'ajustement s'applique à la durée par côté, et pèse donc le
double dans le budget.

## Étape 6, ordonnancement

La séance reste une liste plate. L'ordre est déterministe une fois la sélection faite.

Tri par clé composite : rang du type dans `TYPE_ORDER`, puis rang de la position dans
`POSITION_ORDER`, puis intensité croissante, puis slug pour la stabilité. La position n'est
jamais exposée à l'utilisateur, elle ne sert qu'ici.

Puis une seule correction : l'exercice d'intensité la plus faible parmi les exercices
retenus est promu en première position, les autres conservant leur ordre relatif. En cas
d'égalité, le slug tranche. Cela garantit une ouverture douce sans avoir besoin d'un second
axe de tagging, l'intensité suffit.

Le regroupement par position évite de se relever entre chaque exercice. Les deux côtés d'un
exercice asymétrique sont consécutifs par construction, puisqu'un exercice asymétrique
produit un seul `session_item` avec `per_side` vrai, développé en deux phases par le
lecteur d'exécution.

## Étape 7, couverture retournée

Le résultat expose, pour chaque zone demandée, le nombre d'exercices retenus la touchant et
les secondes allouées. Deux usages : l'affichage de l'aperçu, et l'avertissement quand une
zone demandée n'a reçu aucun exercice.

## Échecs

Le générateur ne rend jamais une séance dégradée en silence. Trois motifs d'échec, chacun
accompagné du détail permettant à l'interface de proposer une sortie.

`EMPTY_CATALOG` : aucun candidat ne survit au filtrage. Le détail précise la cause
dominante, matériel ou zones, en recalculant le filtrage sans chacune des contraintes. Le
message doit dire ce qu'il faut relâcher.

`BUDGET_TOO_SMALL` : le coût du plus petit candidat dépasse le budget. Le détail donne la
durée minimale viable.

`ZONES_UNSERVABLE` : le budget ne permet pas de servir toutes les zones demandées avec au
moins un exercice. Le détail donne le nombre de zones servables et la liste des zones qui
seraient écartées. Ce n'est pas un échec bloquant si l'utilisateur accepte, l'interface
propose alors soit d'allonger la durée, soit de laisser le générateur retenir les zones les
plus délaissées de l'historique, ce qui revient à relancer avec `preferNeglectedZones` à
vrai et une liste de zones réduite.

Ordre de dégradation, jamais l'inverse : on relâche la couverture des zones avant de
relâcher le matériel. Un exercice réclamant une barre absente est inutilisable, un exercice
sur une zone voisine reste utile.

## Remplacement d'un exercice

Fonction séparée, même module. Elle reçoit la séance courante, l'index à remplacer et le
contexte. Le substitut est tiré parmi les candidats qui partagent le type de l'exercice
remplacé, partagent au moins sa zone primaire, ne figurent pas déjà dans la séance, et dont
le coût est compris dans une fenêtre de plus ou moins 15 pour cent du coût remplacé. Le
tirage réutilise la même pondération. À défaut de candidat, la contrainte de zone primaire
est élargie à l'ensemble des zones de l'exercice remplacé, puis la fenêtre de coût est
élargie à 30 pour cent. Si rien ne convient, la fonction le dit, l'interface ne propose pas
un remplacement impossible.

L'objectif `goal` de la séance s'applique aussi au substitut. Avec `strength`, il remplace
la contrainte de type : tout exercice marqué renfo est un substitut valable, sinon la
chaise (`passive_stretch`) n'en aurait aucun.

## Tests obligatoires

Le générateur est testé avant tout branchement à l'interface.

- déterminisme, seed identique et contexte identique donnent le même résultat exact
- variabilité, deux seeds différentes donnent des sélections différentes sur un catalogue
  suffisamment fourni
- respect du budget, durée totale dans la tolérance sur 200 générations aléatoires
- matériel, aucun exercice retenu ne réclame un matériel absent, sur 200 générations
- objectif, `strength` ne retient que des exercices marqués renfo, bonus et remplacement
  compris, `mobility` ne retient jamais de renfo pur, sur 200 générations
- fraîcheur, un exercice réalisé hier est retenu significativement moins souvent qu'un
  exercice réalisé il y a un mois, sur 500 tirages
- couverture, huit zones demandées avec un budget large donnent au moins un exercice par
  zone
- `ZONES_UNSERVABLE` déclenché par huit zones sur dix minutes
- `BUDGET_TOO_SMALL` déclenché par une minute demandée
- `EMPTY_CATALOG` déclenché par une zone sans exercice disponible, avec le bon motif
  dominant
- ordonnancement, le premier exercice est d'intensité minimale parmi les retenus, et l'ordre
  relatif des suivants est conservé
- ajustement, la durée totale reste dans la tolérance et aucune durée ne sort de sa plage
- variation, déterminisme : seed et contexte identiques donnent la même décision d'activation,
  la même zone bonus si activé, le même exercice bonus si un candidat existe
- variation, variabilité : sur un catalogue suffisamment fourni, deux seeds différentes
  donnent parfois une activation différente ou une zone bonus différente
- variation, la zone bonus retenue n'est jamais une zone de `input.zones`, vérifié sur
  plusieurs tirages et seeds
- variation, aucune zone exotique éligible (toutes les zones du référentiel sont dans
  `input.zones`) ne déclenche aucun bonus, et le résultat reste un succès normal
- variation, un slot bonus trop petit pour le moindre candidat bonus disponible annule le
  bonus sans dégrader le résultat, la durée totale restant dans la tolérance
- variation, un budget proche du seuil `BUDGET_TOO_SMALL` ne bascule jamais dans cet échec ni
  dans `ZONES_UNSERVABLE` à cause du bonus, sur des seeds où le bonus se serait activé
- variation, la couverture retournée (étape 7) pour les zones de `input.zones` est identique
  que le bonus soit présent ou non
