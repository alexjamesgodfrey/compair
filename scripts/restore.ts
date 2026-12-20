// Recovery is deliberately offline. This command has no remote write path.
import { DatabaseSync } from 'node:sqlite'
import type { SQLInputValue } from 'node:sqlite'
import { createDecipheriv, createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { openSync, closeSync, readFileSync, writeFileSync, unlinkSync, readdirSync, lstatSync } from 'node:fs'
import { resolve, join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { strict as assert } from 'node:assert'
import { tables, mutable, version } from '../src/backup.ts'
import { fit, MODEL, previousModel } from '../src/model.ts'
import type { Vote, Score } from '../src/model.ts'
import { votesQuery, idsQuery } from '../src/ledger.ts'

type RecordRow = Record<string, SQLInputValue>
const migrations = fileURLToPath(new URL('../migrations/', import.meta.url))
export function restoreArchive(
  db: DatabaseSync,
  id: string,
  read: (name: string) => Uint8Array,
  secret: string,
  reviewAccess?: (grants: RecordRow[]) => void
) {
  assert.match(id, /^\d{4}-\d{2}-\d{2}-[a-f0-9-]{36}$/)
  assert(secret, 'An archive key is required.')
  assert.equal(
    db.prepare("SELECT count(*) n FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").get()?.n,
    0,
    'Restore requires an empty database.'
  )
  const key = createHash('sha256').update(secret).digest()
  const decrypt = (name: string) => {
    const data = read(name)
    const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
    cipher.setAAD(Buffer.from(id + '/' + name))
    cipher.setAuthTag(data.subarray(-16))
    return JSON.parse(
      gunzipSync(Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]), {
        maxOutputLength: 64 * 1024 * 1024,
      }).toString()
    )
  }
  const index = decrypt('manifest.enc')
  assert(
    index.id === id && index.version === version && Number.isSafeInteger(index.parts) && index.parts >= 1
  )
  // Early v2 archives predate draws, replays and avatars. Only accept
  // their precise old schema, never a partial modern archive.
  const legacy = !Object.hasOwn(index.counts, 'avatars')
  const extension = ['avatars', 'original_members', 'replay_queue', 'replay_holds']
  const included = tables.filter((t) => !legacy || !extension.includes(t))
  assert.deepEqual(Object.keys(index.counts).sort(), included.slice().sort())
  db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;')
  try {
    for (const f of readdirSync(migrations)
      .filter((x) => x.endsWith('.sql'))
      .sort())
      db.exec(readFileSync(join(migrations, f), 'utf8'))
    const triggers = db
      .prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY rowid")
      .all()
    for (const t of triggers) db.exec('DROP TRIGGER "' + t.name + '"')
    db.exec('DELETE FROM seasons')
    // A queued replay can reference an event in a later authenticated log page.
    db.exec('PRAGMA defer_foreign_keys=ON')
    for (let i = 0; i < index.parts; i++) {
      const block: Record<string, RecordRow[]> = decrypt(String(i) + '.enc')
      if (i === 0)
        assert.deepEqual(
          Object.keys(block),
          mutable.filter((t) => included.includes(t))
        )
      for (const [name, rows] of Object.entries(block)) {
        assert(included.includes(name) && Array.isArray(rows))
        const fields = db
          .prepare('PRAGMA table_info(' + name + ')')
          .all()
          .map((r) => String(r.name))
        const insert = db.prepare('INSERT INTO ' + name + ' VALUES(' + fields.map(() => '?').join(',') + ')')
        for (const row of rows) {
          if (legacy && name === 'events') {
            row.is_draw = 0
            row.replay_of = null
          }
          assert.deepEqual(Object.keys(row).sort(), fields.slice().sort())
          insert.run(...fields.map((field) => row[field]))
        }
      }
    }
    if (legacy) db.exec('INSERT INTO avatars(person) SELECT id FROM people')
    for (const t of triggers) db.exec(String(t.sql))
    for (const name of included)
      assert.equal(
        db.prepare('SELECT count(*) n FROM ' + name).get()?.n,
        index.counts[name],
        'Invalid count for ' + name
      )
    for (const table of ['holds', 'replay_holds'])
      db.prepare(
        'DELETE FROM ' +
          table +
          ' WHERE expires<=? OR year IN (SELECT year FROM seasons WHERE active=0 OR closes<=?)'
      ).run(Date.now(), Date.now())
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
    assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
    assert.equal(
      db
        .prepare(
          'SELECT count(*) n FROM snapshots s LEFT JOIN rating_history r ON r.snapshot=s.id WHERE r.snapshot IS NULL'
        )
        .get()?.n,
      0
    )
    let checked = 0,
      stale = 0
    for (const season of db.prepare('SELECT * FROM seasons').all()) {
      if (!season.current_snapshot) continue
      const prior = db
        .prepare('SELECT * FROM snapshots WHERE year=? AND id=?')
        .get(season.year, season.current_snapshot)
      assert(prior, 'A season references a missing snapshot.')
      const ids = db
        .prepare(idsQuery)
        .all(season.year)
        .map((x) => String(x.id))
      const active = db.prepare(votesQuery).all(season.year)
      const history: number[] = JSON.parse(String(prior.active_ids))
      if (JSON.stringify(history) !== JSON.stringify(active.map((x) => x.id))) stale++
      // A snapshot may legitimately lag a just-committed choice. Replay the
      // exact original subset instead of modifying the archive to catch up.
      const votes = db
        .prepare(
          "SELECT * FROM events WHERE year=? AND kind='choice' AND id IN (SELECT value FROM json_each(?)) ORDER BY id"
        )
        .all(season.year, prior.active_ids)
      assert.deepEqual(
        votes.map((x) => x.id),
        history
      )
      if (prior.version === MODEL || prior.version === previousModel) {
        const original: Score[] = JSON.parse(String(prior.scores))
        const byId = new Map(original.map((s) => [s.id, s]))
        const catalog = new Set(ids)
        assert.equal(original.length, byId.size)
        // A contest can gain entries between the last vote and the backup.
        // Verify the exact published field. fit rejects any missing participant.
        assert(
          original.every((s) => catalog.has(s.id)),
          'Unknown plate in saved standings.'
        )
        const scores = fit([...byId.keys()], votes as unknown as Vote[]).scores
        assert(
          scores.every((s) => {
            const stored = byId.get(s.id)
            return (
              stored &&
              s.rank === stored.rank &&
              s.games === stored.games &&
              s.wins === stored.wins &&
              s.draws === (stored.draws ?? 0) &&
              Math.abs(s.score - stored.score) < 1e-6
            )
          }),
          'Use the model configuration from the archived release.'
        )
        checked++
      }
    }
    if (reviewAccess) {
      const grants = index.accessReview ?? []
      assert(Array.isArray(grants))
      for (const g of grants) {
        assert.deepEqual(Object.keys(g).sort(), [
          'account',
          'granted',
          'identity_hash',
          'permission',
          'person',
          'revoked',
          'year',
        ])
        assert(['records', 'publish'].includes(g.permission))
      }
      reviewAccess(grants)
    }
    db.exec('COMMIT')
    return { counts: index.counts, checked, stale }
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

export function restoreDirectory(directory: string, destination: string, key: string, accessReview?: string) {
  const root = resolve(directory),
    output = resolve(destination)
  const fd = openSync(output, 'wx', 0o600)
  closeSync(fd)
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(output)
    return restoreArchive(
      db,
      basename(root),
      (file) => {
        const path = join(root, file)
        assert(lstatSync(path).isFile())
        return readFileSync(path)
      },
      key,
      accessReview
        ? (grants) =>
            writeFileSync(accessReview, JSON.stringify(grants, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
        : undefined
    )
  } catch (error) {
    db?.close()
    db = undefined
    unlinkSync(output)
    throw error
  } finally {
    db?.close()
  }
}
if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      directory: { type: 'string' },
      output: { type: 'string' },
      'key-file': { type: 'string' },
      'access-review': { type: 'string' },
    },
  })
  const key = values['key-file'] ? readFileSync(values['key-file'], 'utf8').trim() : process.env.ARCHIVE_KEY
  if (!values.directory || !values.output || !key)
    throw Error('Pass --directory, --output and --key-file (or set ARCHIVE_KEY).')
  console.log(
    'Local database restored',
    restoreDirectory(values.directory, values.output, key, values['access-review'])
  )
}
