import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createTestDb } from '@/lib/db/test-db'

/**
 * Étanchéité entre comptes : chaque requête est jouée sous le rôle `authenticated`,
 * RLS active, comme depuis l'application.
 */

const USER_TABLES = [
  'user_settings',
  'sessions',
  'session_items',
  'session_templates',
  'template_items',
  'reminders',
  'reminder_sends',
  'push_subscriptions',
  'user_trophies',
]

let db: PGlite
let alice: string
let bob: string

async function as<T>(userId: string, run: () => Promise<T>): Promise<T> {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId])
  await db.exec('set role authenticated')
  try {
    return await run()
  } finally {
    await db.exec('reset role')
  }
}

async function id(sql: string, params: unknown[] = []): Promise<string> {
  const { rows } = await db.query<{ id: string }>(sql, params)
  return rows[0]!.id
}

async function count(table: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from ${table}`)
  return rows[0]!.n
}

beforeAll(async () => {
  db = await createTestDb()
  // Droits que Supabase accorde par défaut et que PGlite n'a pas : sans eux, un refus
  // viendrait du GRANT manquant et non de la RLS.
  await db.exec(`
    grant usage on schema public, auth to authenticated;
    grant select, insert, update, delete on all tables in schema public to authenticated;
  `)

  alice = await id(`insert into auth.users (email) values ('alice@example.com') returning id`)
  bob = await id(`insert into auth.users (email) values ('bob@example.com') returning id`)

  const exercise = await id(
    `insert into exercises (slug, name, instructions, type, position, symmetry, intensity,
       duration_target_s, duration_min_s, duration_max_s)
     select 'test', 'Test', '{Tenir}', (enum_range(null::exercise_type))[1],
       (enum_range(null::body_position))[1], (enum_range(null::symmetry_type))[1], 1, 60, 30, 90
     returning id`,
  )
  await db.query(
    `insert into exercise_zones (exercise_id, zone_code, is_primary) values ($1, 'calves', true)`,
    [exercise],
  )

  // Écrit sous RLS : prouve aussi que chacun peut écrire ses propres données.
  await as(alice, async () => {
    await db.query(`insert into user_settings (user_id) values ($1)`, [alice])
    const session = await id(
      `insert into sessions (user_id, status, source, target_duration_s, actual_duration_s, seed, completed_at)
       values ($1, 'completed', 'manual', 600, 600, 1, now()) returning id`,
      [alice],
    )
    await db.query(
      `insert into session_items (session_id, exercise_id, ord, duration_s, status) values ($1, $2, 0, 60, 'done')`,
      [session, exercise],
    )
    const template = await id(
      `insert into session_templates (user_id, name) values ($1, 'Matin') returning id`,
      [alice],
    )
    await db.query(
      `insert into template_items (template_id, exercise_id, ord, duration_s) values ($1, $2, 0, 60)`,
      [template, exercise],
    )
    const reminder = await id(
      `insert into reminders (user_id, time_local, weekdays, timezone) values ($1, '07:00', '{1}', 'UTC') returning id`,
      [alice],
    )
    await db.query(`insert into reminder_sends (reminder_id, sent_on) values ($1, '2026-01-01')`, [
      reminder,
    ])
    await db.query(
      `insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, 'https://push/a', 'k', 'a')`,
      [alice],
    )
    await db.query(`insert into user_trophies (user_id, trophy_key) values ($1, 'test')`, [alice])
  })
}, 30_000)

afterAll(async () => {
  await db.close()
})

describe('isolation entre comptes', () => {
  it('active la RLS sur toutes les tables publiques', async () => {
    const { rows } = await db.query<{ relname: string }>(
      `select relname from pg_class
       where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`,
    )
    expect(rows).toEqual([])
  })

  it('couvre ici toute table portant un user_id', async () => {
    const { rows } = await db.query<{ table_name: string }>(
      `select table_name from information_schema.columns
       where table_schema = 'public' and column_name = 'user_id'`,
    )
    expect(USER_TABLES).toEqual(expect.arrayContaining(rows.map((r) => r.table_name)))
  })

  it.each(USER_TABLES)('%s : visible par son propriétaire seulement', async (table) => {
    expect(await as(alice, () => count(table))).toBe(1)
    expect(await as(bob, () => count(table))).toBe(0)
  })

  it.each(USER_TABLES)("%s : un autre compte ne peut rien supprimer", async (table) => {
    const result = await as(bob, () => db.query(`delete from ${table}`))
    expect(result.affectedRows ?? 0).toBe(0)
    expect(await count(table)).toBe(1)
  })

  it("refuse d'écrire au nom d'un autre compte ou dans sa séance", async () => {
    const session = await id(`select id from sessions`)
    const exercise = await id(`select id from exercises`)
    await as(bob, async () => {
      await expect(
        db.query(`insert into session_templates (user_id, name) values ($1, 'x')`, [alice]),
      ).rejects.toThrow(/row-level security/)
      await expect(
        db.query(
          `insert into session_items (session_id, exercise_id, ord, duration_s) values ($1, $2, 1, 60)`,
          [session, exercise],
        ),
      ).rejects.toThrow(/row-level security/)
    })
  })

  it("isole la fraîcheur, l'historique, les stats et les trophées", async () => {
    const read = async () => {
      const one = async (sql: string) => (await db.query<{ n: number }>(sql)).rows[0]!.n
      return {
        freshness: await one(`select count(*)::int as n from exercise_last_performed`),
        history: await one(
          `select max(total_volume_s)::int as n from session_history_summary(now() - interval '30 days')`,
        ),
        weekly: await one(`select sum(total_volume_s)::int as n from session_weekly_volume(4)`),
        trophies: await one(`select max(total_volume_s)::int as n from trophy_region_progress()`),
      }
    }
    const mine = await as(alice, read)
    expect(Object.values(mine).every((n) => n > 0)).toBe(true)
    expect(await as(bob, read)).toEqual({ freshness: 0, history: 0, weekly: 0, trophies: 0 })
  })

  it("renvoie 42501 si l'appareil est encore abonné pour un autre compte", async () => {
    // Code sur lequel `subscribeToPush` s'appuie pour demander un nouvel endpoint.
    await as(bob, () =>
      expect(
        db.query(
          `insert into push_subscriptions (user_id, endpoint, p256dh, auth)
           values ($1, 'https://push/a', 'k', 'b')
           on conflict (endpoint) do update set user_id = excluded.user_id`,
          [bob],
        ),
      ).rejects.toMatchObject({ code: '42501' }),
    )
  })
})
