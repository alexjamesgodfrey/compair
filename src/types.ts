export interface Env {
  DB: D1Database
  MEDIA: R2Bucket
  PHONE_KEY: string
  NETWORK_KEY: string
  ARCHIVE_KEY: string
  CLERK_SECRET_KEY: string
  CLERK_URL: string
  ORIGIN: string
}
export type Season = {
  year: number
  opens: number
  closes: number
  enrollment: number
  active: number
  current_snapshot: string | null
}
export type Member = {
  id: string
  alias: string
  role: string
  invited: number
  consent: number
  credits: number
  joined: number | null
  originals?: number
}
export type Assignment = {
  id: number
  year: number
  voter: string
  a: string
  b: string
  aid: string
  at: number
  expires: number
  policy: string
  probability: number
  predicted_by: string | null
  fit_through: number
  model: string
}
export type Snapshot = {
  id: string
  year: number
  created: number
  cutoff: number
  previous: string | null
  final: number
  scores: string
  meta: string
  active_ids: string
  version: string
}
export type Catalog = { id: string; label: string; region: string; shots: string[] }
export type Ledger = {
  id: number
  kind: string
  voter: string
  aid: string
  at: number
  a: string
  b: string
  winner: string | null
  duration: number
  probability: number
  policy: string
  actor: string | null
  reason: string | null
}
