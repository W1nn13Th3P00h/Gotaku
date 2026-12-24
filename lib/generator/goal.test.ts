import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { bankSchema } from '@/lib/bank/schema'
import { filterCandidates } from '@/lib/generator/filter'
import { generateSession } from '@/lib/generator/generate'
import { replaceExercise } from '@/lib/generator/replace'
import type { Exercise, GeneratorContext, GeneratorInput } from '@/lib/generator/types'
import type { ZoneCode } from '@/lib/referentials'

/** Objectif de séance (`docs/generator.md`, étape 1), vérifié sur la banque réelle. */

const catalog: Exercise[] = bankSchema
  .parse(JSON.parse(readFileSync(resolve(process.cwd(), 'data/exercises.json'), 'utf8')))
  .map((e) => ({ ...e, id: e.slug, active: true, intensity: e.intensity as 1 | 2 | 3 }))
const byId = new Map(catalog.map((e) => [e.id, e]))

const LEGS: ZoneCode[] = ['quads', 'glutes', 'hamstrings', 'calves']
const TRAIL: ZoneCode[] = [
  'calves', 'shins', 'post_shins', 'ankles', 'hamstrings', 'quads', 'it_bands', 'glutes', 'hip_flexors',
]

function context(seed: number): GeneratorContext {
  return {
    catalog,
    lastPerformed: new Map(),
    zoneVolume30d: new Map(),
    now: new Date('2026-12-24T12:00:00Z'),
    seed,
  }
}

function generate(input: Partial<GeneratorInput>, seed: number): Exercise[] {
  const result = generateSession(
    { targetDurationS: 900, zones: LEGS, equipment: [], ...input },
    context(seed),
  )
  if (!result.ok) throw new Error(`échec inattendu : ${JSON.stringify(result.detail)}`)
  return result.items.map((i) => byId.get(i.exerciseId)!)
}

const isPureStrength = (e: Exercise) => e.is_strength && e.type === 'muscle_activation'

describe('objectif de séance', () => {
  it('strength ne retient que du renfo, bonus compris, sur 200 générations', () => {
    for (let seed = 0; seed < 200; seed++) {
      expect(generate({ goal: 'strength' }, seed).every((e) => e.is_strength)).toBe(true)
    }
  })

  it('mobility ne retient jamais de renfo pur, bonus compris, sur 200 générations', () => {
    for (let seed = 0; seed < 200; seed++) {
      expect(generate({ goal: 'mobility' }, seed).some(isPureStrength)).toBe(false)
    }
  })

  it('un étirement marqué renfo sert les deux objectifs', () => {
    for (const goal of ['mobility', 'strength'] as const) {
      const slugs = filterCandidates(catalog, { zones: ['adductors'], equipment: [], goal }).map((e) => e.slug)
      expect(slugs).toContain('cossack-squat')
    }
  })

  it('objectif absent et mixed donnent la même séance', () => {
    expect(generate({ goal: 'mixed' }, 7)).toEqual(generate({}, 7))
  })

  it('le renfo sans matériel couvre toutes les zones du trail en 20 minutes', () => {
    const zones = new Set(
      filterCandidates(catalog, { zones: TRAIL, equipment: [], goal: 'strength' }).flatMap((e) => e.zones),
    )
    expect(TRAIL.filter((z) => !zones.has(z))).toEqual([])
    expect(generate({ goal: 'strength', zones: TRAIL, targetDurationS: 1200 }, 1).length).toBeGreaterThan(0)
  })

  it('le remplacement respecte l’objectif et trouve un substitut à la chaise', () => {
    const chair = byId.get('pause-wall-squat')!
    for (let seed = 0; seed < 50; seed++) {
      const result = replaceExercise({
        currentItems: [{ exercise: chair, durationS: chair.duration_target_s }],
        indexToReplace: 0,
        catalog,
        availableEquipment: [],
        requestedZones: LEGS,
        goal: 'strength',
        sessionTargetDurationS: 900,
        context: context(seed),
      })
      expect(result.ok && result.exercise.is_strength).toBe(true)
    }
  })
})
