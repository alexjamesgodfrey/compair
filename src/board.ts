import config from '../config/competition.ts'
import { namedAvatars } from './avatar.ts'
import { enc, many, one, requireThat, sql } from './core.ts'
import { reactionGlyphs, rebuild, summary } from './ledger.ts'
import { fit, flags, loser, sensitivity, sigmoid } from './model.ts'
import type { Score, Vote } from './model.ts'
import type { Member, Season, Snapshot } from './types.ts'
export async function catalog(db: D1Database, y: number) {
  const rows = await many<{
    id: string
    label: string
    region: string
    shot: string
    owner: string
    reactions: string
  }>(
    db,
    `SELECT e.id,e.label,e.region,s.id AS shot,u.owner,u.reactions
 FROM entries e JOIN shots s ON s.entry=e.id JOIN uploads u ON s.upload=u.id WHERE e.year=? AND e.live=1 AND s.approved=1 ORDER BY e.id,s.ordinal,s.id`,
    y
  )
  const cards: Record<string, { id: string; label: string; region: string; shots: string[] }> = {}
  for (const x of rows) {
    const v = (cards[x.id] ??= { id: x.id, label: x.label, region: x.region, shots: [] })
    v.shots.push(x.shot)
  }
  return { cards, rows }
}
type DirectoryEntry = Pick<Member, 'id' | 'alias' | 'credits'>
export const directory = (db: D1Database, year: number) =>
  many<DirectoryEntry>(
    db,
    `SELECT p.id,p.alias,p.credits FROM people p JOIN memberships m ON m.person=p.id
     WHERE m.year=? AND (p.consent=1 OR p.invited=1) ORDER BY p.id`,
    year
  )

// Photo credit has three settings. 0 is the default and shows a member's plates
// to the original group. 1 shows them to every voter and -1 to nobody else.
export const contributes = (m: Pick<Member, 'credits'>, viewer: Member) =>
  m.credits === 1 || (m.credits === 0 && !!viewer.originals)

// A rename or credit preference can change without a new vote. Never send
// the directory, person IDs or uncredited names in the version response.
export async function directoryVersion(members: DirectoryEntry[]) {
  const data = JSON.stringify(members.map(({ id, alias, credits }) => [id, alias, credits]))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(data)))
  return btoa(String.fromCharCode(...digest))
}

export async function results(db: D1Database, s: Season) {
  const snap = await rebuild(db, s.year)
  const [cat, votes, members, version, owners] = await Promise.all([
    catalog(db, s.year),
    many<Vote>(
      db,
      `SELECT v.id,v.voter,v.at,v.a,v.b,v.winner,v.duration,v.probability,v.aid,
    r.after_a-r.before_a AS delta_a,r.after_b-r.before_b AS delta_b FROM live_votes v LEFT JOIN rating_receipts r ON r.event=v.id WHERE v.year=? ORDER BY v.id`,
      s.year
    ),
    directory(db, s.year),
    one<{ n: number }>(db, 'SELECT count(*) n FROM snapshots WHERE year=? AND final=1', s.year),
    many<DirectoryEntry>(
      db,
      `SELECT id,alias,credits FROM people WHERE id IN (SELECT u.owner FROM uploads u
       JOIN shots t ON t.upload=u.id JOIN entries e ON e.id=t.entry WHERE u.year=? AND t.approved=1 AND e.live=1)`,
      s.year
    ),
  ])
  const ids: number[] = JSON.parse(snap.active_ids)
  requireThat(
    ids.length === votes.length && votes.every((v, i) => v.id === ids[i]),
    409,
    'New votes arrived. Refreshing the standings.'
  )
  const scores: Score[] = JSON.parse(snap.scores)
  for (const x of scores) x.draws ??= 0
  // An organizer can add plates between decisions. Preserve the immutable
  // standings and show new plates as unseen until the next ledger refit.
  const scored = new Set(scores.map((x) => x.id))
  const additions = Object.keys(cat.cards).filter((id) => !scored.has(id))
  if (additions.length) scores.push(...fit(additions, []).scores)
  const aliases = new Map(members.map((p) => [p.id, p.alias]))
  const split = scores
    .filter(
      (x) =>
        x.voters >= config.ranking.provisionalVoters && x.games - x.draws >= config.ranking.provisionalGames
    )
    .map((x) => ({ ...x, split: 1 - Math.abs((2 * x.wins) / (x.games - x.draws) - 1) }))
    .sort((a, b) => b.split - a.split || b.games - a.games)
  return { snap, cat, votes, aliases, members, owners, scores, split, revision: version?.n || 0 }
}
export type Results = Awaited<ReturnType<typeof results>>
function contributors(r: Results, viewer: Member) {
  const lookup = new Map(r.scores.map((x) => [x.id, x]))
  return r.owners
    .filter((m) => contributes(m, viewer))
    .map((m) => {
      const entries = [...new Set(r.cat.rows.filter((x) => x.owner === m.id).map((x) => x.id))]
        .map((id) => lookup.get(id)!)
        .filter((x) => x?.games)
      return {
        alias: m.alias,
        count: entries.length,
        mean: entries.reduce((n, e) => n + e.score, 0) / Math.max(1, entries.length),
      }
    })
    .filter((x) => x.count)
    .sort((a, b) => b.mean - a.mean)
}
// Compare a voter with a refit that leaves out every choice they made.
export function agreement(r: Results, mine: (v: Vote) => boolean) {
  const ref = fit(
    Object.keys(r.cat.cards),
    r.votes.filter((v) => !mine(v)),
    [],
    false
  ).scores
  const lookup = new Map(ref.map((x) => [x.id, x]))
  let agree = 0,
    decided = 0
  for (const v of r.votes) {
    if (v.winner === null || !mine(v)) continue
    const win = lookup.get(v.winner)!,
      loss = lookup.get(loser(v))!
    if (!win.games || !loss.games || Math.abs(win.score - loss.score) < config.ranking.tiePoints) continue
    decided++
    if (win.score > loss.score) agree++
  }
  return { agree, decided }
}
export async function publicBoard(db: D1Database, r: Results, viewer: Member) {
  const stats = contributors(r, viewer)
  return {
    year: r.snap.year,
    snapshot: r.snap.id,
    directory: await directoryVersion(r.members),
    created: r.snap.created,
    version: r.snap.version,
    watermark: r.snap.cutoff,
    final: !!r.snap.final,
    revision: r.revision,
    meta: JSON.parse(r.snap.meta),
    total: r.votes.length,
    seen: r.scores.filter((x) => x.games > 0).length,
    covered: r.scores.filter((x) => x.games >= config.ranking.provisionalGames).length,
    scores: r.scores,
    cards: r.cat.cards,
    contributors: stats,
    avatars: await namedAvatars(
      db,
      viewer,
      stats.map((c) => c.alias)
    ),
    divisive: r.split.slice(0, 5),
    voters: new Set(r.votes.map((x) => x.voter)).size,
  }
}
export function publicVote(v: Vote, r: Results) {
  return {
    id: v.id,
    alias: r.aliases.get(v.voter) ?? 'Driver',
    at: v.at,
    draw: v.winner === null,
    first: v.a,
    second: v.b,
    firstChange: v.delta_a,
    secondChange: v.delta_b,
    winner: v.winner,
    loser: v.winner === null ? null : loser(v),
    winnerChange: v.winner === null ? null : v.winner === v.a ? v.delta_a : v.delta_b,
    loserChange: v.winner === null ? null : v.winner === v.a ? v.delta_b : v.delta_a,
    chance: v.winner === null ? null : v.winner === v.a ? v.probability : 1 - v.probability,
  }
}
export async function activity(db: D1Database, r: Results, view: string, me: Member, memberVote = 0) {
  // A vote already visible to the viewer can anchor their filter without
  // persisting a name or depending on the order in which members join.
  const firstVotes = new Map<string, number>()
  for (const v of r.votes) {
    const name = r.aliases.get(v.voter) ?? 'Driver'
    if (!firstVotes.has(name)) firstVotes.set(name, v.id)
    if (v.id === memberVote) view = name
  }
  const names = [...firstVotes.keys()].sort()
  if (!firstVotes.has(view)) view = ''
  const member = view || me.alias,
    group = r.votes.filter((v) => r.aliases.get(v.voter) === member)
  const both = [...new Set(group.flatMap((v) => [v.a, v.b]))]
  const personal = fit(both, group, [], false).scores
  const picks = personal
    .filter((x) => x.wins > 0)
    .map((x) => ({ id: x.id, games: x.games, wins: x.wins, tier: Math.round(x.s * 2) }))
  const { agree, decided } = agreement(r, (v) => r.aliases.get(v.voter) === member)
  return {
    names,
    avatars: await namedAvatars(db, me, names),
    filter: view,
    memberVotes: names.map((n) => firstVotes.get(n)),
    member,
    picks,
    agree,
    decided,
    count: group.length,
    events: (view ? group : r.votes)
      .slice()
      .reverse()
      .map((v) => publicVote(v, r)),
  }
}
export async function detail(db: D1Database, s: Season, r: Results, id: string, viewer: Member) {
  const entry = r.scores.find((x) => x.id === id)
  requireThat(entry, 404, 'Plate unavailable.')
  const related = r.votes.filter((x) => x.a === id || x.b === id)
  const opponents = [...new Set(related.map((v) => (v.a === id ? v.b : v.a)))].map((o) => {
    const games = related.filter((v) => v.a === o || v.b === o)
    return {
      id: o,
      chance: sigmoid(entry.s - r.scores.find((x) => x.id === o)!.s),
      wins: games.filter((v) => v.winner === id).length,
      draws: games.filter((v) => v.winner === null).length,
      games: games.length,
    }
  })
  const history = await many<{ at: number; score: number; id: string; cutoff: number }>(
    db,
    `SELECT s.created AS at,s.id,s.cutoff,json_extract(h.ratings,?) AS score
 FROM rating_history h JOIN snapshots s ON s.id=h.snapshot
 WHERE h.year=? AND score IS NOT NULL AND (h.cutoff<? OR (h.cutoff=? AND h.final<=?))
 ORDER BY h.cutoff,h.final`,
    '$."' + id + '"',
    s.year,
    r.snap.cutoff,
    r.snap.cutoff,
    r.snap.final
  )
  const timeline = await many(
    db,
    `SELECT r.at,r.emoji,r.action,sh.ordinal AS shot FROM reaction_events r JOIN shots sh ON sh.upload=r.upload
 WHERE sh.entry=? AND sh.approved=1 ORDER BY r.at,sh.ordinal,r.ordinal`,
    id
  )
  return {
    entry,
    opponents,
    history,
    timeline,
    reactions: r.cat.rows
      .filter((x) => x.id === id)
      .map((x) => reactionGlyphs(x.reactions).join(' '))
      .filter(Boolean),
    avatars: await namedAvatars(
      db,
      viewer,
      related.flatMap((v) => r.aliases.get(v.voter) ?? [])
    ),
    votes: related.reverse().map((v) => publicVote(v, r)),
  }
}
export async function signals(db: D1Database, y: number, r: Results, viewer: Member) {
  const peers = await many<{ voter: string; peers: number }>(
    db,
    'SELECT a.voter,count(DISTINCT b.voter) peers FROM signals a JOIN signals b ON a.net=b.net AND a.year=b.year AND a.voter<>b.voter WHERE a.year=? AND a.expires>? AND b.expires>? GROUP BY a.voter',
    y,
    Date.now(),
    Date.now()
  )
  const voters = [...new Set(r.votes.map((v) => v.voter))]
  const pictures = await namedAvatars(
    db,
    viewer,
    voters.flatMap((id) => r.aliases.get(id) ?? [])
  )
  return voters.map((id) => {
    const influence = sensitivity(Object.keys(r.cat.cards), r.votes, r.scores, id)
    const notes = flags(r.votes, id)
    if (influence.maxPoints >= 120) notes.push('Large rating change when removed')
    return {
      id,
      alias: r.aliases.get(id),
      avatar: pictures[r.aliases.get(id) ?? ''],
      notes,
      peers: peers.find((p) => p.voter === id)?.peers || 0,
      influence,
    }
  })
}
const cell = (x: unknown) => {
  const s = String(x ?? '')
  return '"' + (/^[\s]*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"'
}
export function toCSV(rows: Record<string, unknown>[]) {
  const heads = Object.keys(rows[0] || {})
  return [heads, ...rows.map((r) => heads.map((k) => r[k]))]
    .map((row) => row.map(cell).join(','))
    .join('\r\n')
}
export async function exportData(db: D1Database, s: Season, r: Results, format: string) {
  const shots = await many<{
    entry: string
    id: string
    source_id: number
    owner: string
    uploaded: string
    box: string
    ordinal: number
  }>(
    db,
    'SELECT s.entry,s.id,u.source_id,u.owner,u.uploaded,s.box,s.ordinal FROM shots s JOIN uploads u ON u.id=s.upload WHERE u.year=? AND s.approved=1 ORDER BY s.ordinal',
    s.year
  )
  const sequence = r.scores.flatMap((score, i) =>
    shots
      .filter((x) => x.entry === score.id)
      .map((x) => ({
        position: i + 1,
        rank: score.rank || 'unranked',
        plate: r.cat.cards[score.id].label,
        region: r.cat.cards[score.id].region,
        score: score.score,
        uncertainty: score.sd,
        votes: score.games,
        wins: score.wins,
        draws: score.draws,
        losses: score.games - score.wins - score.draws,
        distinct: score.voters,
        source: x.source_id,
        shot: x.id,
        alternate: x.ordinal,
        uploaded: x.uploaded,
        uploader: x.owner,
        box: x.box,
      }))
  )
  if (format === 'csv')
    return new Response(toCSV(sequence), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="plates-' + s.year + '.csv"',
      },
    })
  const [events, history, audit, uploads, reactions, receipts] = await db.batch<Record<string, unknown>>([
    sql(db, 'SELECT * FROM events WHERE year=? ORDER BY id', s.year),
    sql(
      db,
      'SELECT id,cutoff,previous,version,created,final FROM snapshots WHERE year=? ORDER BY cutoff,final',
      s.year
    ),
    sql(db, 'SELECT * FROM audit WHERE year=?', s.year),
    sql(db, 'SELECT * FROM uploads WHERE year=?', s.year),
    sql(
      db,
      'SELECT r.* FROM reaction_events r JOIN uploads u ON r.upload=u.id WHERE u.year=? ORDER BY r.at',
      s.year
    ),
    sql(
      db,
      'SELECT r.* FROM rating_receipts r JOIN events e ON e.id=r.event WHERE e.year=? AND e.id<=? ORDER BY r.event',
      s.year,
      r.snap.cutoff
    ),
  ])
  return new Response(
    JSON.stringify({
      season: s.year,
      closes: s.closes,
      sequence,
      snapshot: r.snap,
      summary: summary(r.scores, r.votes.length),
      events: events.results.filter(
        (e) => Number(e.id) <= r.snap.cutoff || e.kind === 'assign' || e.kind === 'skip'
      ),
      history: history.results,
      audit: audit.results,
      uploads: uploads.results,
      reactions: reactions.results,
      receipts: receipts.results,
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': 'attachment; filename="plates-' + s.year + '.json"',
      },
    }
  )
}
