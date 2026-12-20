// This runs from protected main before dependency installation. The production
// environment contains the optional account ID, never a public login string.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { valid } from './spec.ts'

export function productionActor(e: NodeJS.ProcessEnv) {
  const id = e.GITHUB_ACTOR_ID
  valid(
    e.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
      e.GITHUB_REF === 'refs/heads/main' &&
      e.GITHUB_REF_PROTECTED === 'true' &&
      e.GITHUB_RUN_ATTEMPT === '1' &&
      e.GITHUB_ACTOR &&
      e.GITHUB_ACTOR === e.GITHUB_TRIGGERING_ACTOR &&
      id &&
      /^[1-9][0-9]+$/.test(id) &&
      (id === e.GITHUB_REPOSITORY_OWNER_ID || id === e.COMPAIR_DEPLOYER_ID),
    'Production requires a fresh dispatch by an authorized releaser on protected main.'
  )
}

type Run = {
  head_branch: string
  head_sha: string
  head_repository: { full_name: string } | null
  path: string
  event: string
  status: string
  conclusion: string
  display_title: string
}

export function requireStaging(runs: Run[], repo: string, sha: string) {
  valid(
    /^[0-9a-f]{40}$/.test(sha) &&
      runs.some(
        (run) =>
          run.head_repository?.full_name === repo &&
          run.head_branch === 'main' &&
          run.head_sha === sha &&
          run.path === '.github/workflows/release.yml' &&
          run.event === 'workflow_dispatch' &&
          run.status === 'completed' &&
          run.conclusion === 'success' &&
          run.display_title === 'Release staging deploy @ ' + sha
      ),
    'Deploy this exact main commit to staging successfully before production.'
  )
}

if (import.meta.main) {
  const e = process.env
  productionActor(e)
  const repo = e.GITHUB_REPOSITORY,
    sha = e.GITHUB_SHA
  valid(
    repo &&
      repo === e.COMPAIR_REPOSITORY &&
      sha &&
      sha === e.COMPAIR_REF_SHA &&
      /^[0-9a-f]{40}$/.test(sha) &&
      e.GITHUB_OUTPUT,
    'Unexpected release target.'
  )
  const url =
    'repos/' +
    repo +
    '/actions/workflows/release.yml/runs?branch=main&event=workflow_dispatch&head_sha=' +
    sha +
    '&status=success&per_page=100'
  const history = JSON.parse(
    execFileSync(
      'gh',
      [
        'api',
        url,
        '--jq',
        '.workflow_runs | map({head_branch,head_sha,head_repository:{full_name:.head_repository.full_name},path,event,status,conclusion,display_title})',
      ],
      { encoding: 'utf8' }
    )
  )
  requireStaging(history, repo, sha)
  appendFileSync(e.GITHUB_OUTPUT, 'staged=' + sha + '\n')
  console.log('Production actor and staging deployment verified.')
}
