// Start the protected staging and production releases for one tested commit.
// This holds no deployment credential. It can only dispatch Release on main.
import { execFileSync } from 'node:child_process'
import { valid } from './spec.ts'

export type Release = { id: number; display_title: string; created_at: string }
export const title = (stage: string, sha: string) => 'Release ' + stage + ' deploy @ ' + sha

// Dispatch does not return a run, so find the one that appeared afterwards.
export const started = (runs: Release[], stage: string, sha: string, known: Set<number>) =>
  runs.find((run) => run.display_title === title(stage, sha) && !known.has(run.id))

export function lastReleased(runs: Release[]) {
  const run = runs
    .filter((r) => /^Release production deploy @ [0-9a-f]{40}$/.test(r.display_title))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
  return run?.display_title.slice(-40)
}

// The code release never changes the database. New code must wait for the
// owner to apply its migration. An unreadable comparison also stops here.
export function needsMigration(comparison: { status: string; files?: { filename: string }[] }) {
  valid(['ahead', 'identical'].includes(comparison.status), 'Production is not an ancestor of this commit.')
  const files = comparison.files ?? []
  valid(files.length < 300, 'Too many changes to compare. Release this commit manually.')
  return files.some((f) => f.filename.startsWith('migrations/'))
}

if (import.meta.main) {
  const repo = process.env.GITHUB_REPOSITORY,
    sha = process.env.COMPAIR_REF_SHA
  valid(repo && sha && /^[0-9a-f]{40}$/.test(sha), 'Unexpected release target.')
  const gh = (...args: string[]) => execFileSync('gh', args, { encoding: 'utf8' })
  const api = (path: string) => JSON.parse(gh('api', 'repos/' + repo + '/' + path))
  const wait = (seconds: number) => new Promise((r) => setTimeout(r, seconds * 1000))
  const current = () => api('commits/main').sha === sha
  const releases = (query = ''): Release[] =>
    api('actions/workflows/release.yml/runs?branch=main&per_page=100' + query).workflow_runs

  const release = async (stage: string) => {
    if (!current()) {
      console.log('::notice::A newer commit is on main. Its own deploy will release it.')
      return false
    }
    const known = new Set(releases('&head_sha=' + sha).map((r) => r.id))
    gh(
      ...['workflow', 'run', 'release.yml', '-R', repo, '--ref', 'main'],
      ...['-f', 'stage=' + stage, '-f', 'commit=' + sha, '-f', 'operation=deploy']
    )
    let run: Release | undefined
    for (let i = 0; !run; i++) {
      valid(i < 24, 'The ' + stage + ' release did not start.')
      await wait(5)
      run = started(releases('&head_sha=' + sha), stage, sha, known)
    }
    console.log(stage, 'https://github.com/' + repo + '/actions/runs/' + run.id)
    for (;;) {
      await wait(15)
      const { status, conclusion } = api('actions/runs/' + run.id)
      if (status !== 'completed') continue
      valid(conclusion === 'success', 'The ' + stage + ' release finished with ' + conclusion + '.')
      return true
    }
  }

  const live = lastReleased(releases('&status=success'))
  valid(live, 'No earlier production release found. Release this commit manually.')
  const migration = needsMigration(api('compare/' + live + '...' + sha))
  if (await release('staging')) {
    valid(
      !migration,
      'This includes a database migration. Apply it, then run Release for production manually.'
    )
    if (await release('production')) console.log('Live', sha)
  }
}
