import type { Score } from '../src/model.ts'

// Every rated plate has equal weight. The spread across these point estimates
// is distinct from the model's uncertainty about any individual estimate.
export function distribution(scores: Score[]) {
  const plates = scores
    .filter((s) => s.games > 0 && Number.isFinite(s.score))
    .sort((a, b) => a.score - b.score || a.id.localeCompare(b.id))
  const n = plates.length
  if (!n) return null
  const low = plates[0].score,
    high = plates[n - 1].score
  const mean = low + plates.reduce((sum, p) => sum + (p.score - low), 0) / n
  const sd = Math.sqrt(plates.reduce((sum, p) => sum + (p.score - mean) ** 2, 0) / n)
  const median = (plates[Math.floor((n - 1) / 2)].score + plates[Math.floor(n / 2)].score) / 2
  const draws = plates.reduce((sum, p) => sum + p.draws, 0) / 2
  const spread = sd > 1e-8
  // Use whole subdivisions of a standard deviation so the shading agrees
  // with the inclusive counts at each band boundary, even for exact ties.
  const furthest = spread ? Math.max(high - mean, mean - low) / sd : 0
  const step =
    Math.max(1, Math.ceil(furthest / 20)) /
    Math.max(1, Math.min(6, Math.round(Math.sqrt(n) / 3), Math.floor(21 / (furthest + 0.15))))
  const half = Math.ceil(Math.max(3.1, furthest + 0.1) / step)
  const extent = spread ? half * step : 0
  const radius = spread ? sd * extent : 1
  const start = mean - radius,
    width = radius * 2
  const fraction = (value: number) => (value - start) / width
  const z = (value: number) => (spread ? (value - mean) / sd : null)

  // The normal density and the bars share a scale
  // (plates per bin), so real peaks are allowed to extend above the fit.
  const size = spread ? 2 * half : 1
  const counts = Array<number>(size).fill(0)
  const bins = plates.map((p) => {
    if (!spread) return 0
    const offset = Math.max(0, Math.ceil((Math.abs(p.score - mean) - 1e-8) / (sd * step)) - 1)
    return p.score < mean ? half - 1 - offset : half + offset
  })
  for (const bin of bins) counts[bin]++
  const peak = spread ? (n * width) / size / (sd * Math.sqrt(2 * Math.PI)) : 0
  const height = Math.max(...counts, peak)
  const curve = (x: number) => (peak * Math.exp(-0.5 * ((2 * x - 1) * extent) ** 2)) / height
  const bands = [1, 2, 3].map((k) => ({
    k,
    low: mean - k * sd,
    high: mean + k * sd,
    count: plates.filter((p) => Math.abs(p.score - mean) <= k * sd + 1e-8).length,
  }))
  // Empirical midrank. Identical ratings get the same percentile, and
  // keyboard navigation still visits every plate in a tie.
  const percentiles = Array<number>(n)
  for (let i = 0; i < n;) {
    let end = i + 1
    while (end < n && plates[end].score - plates[i].score < 1e-8) end++
    percentiles.fill((100 * (i + (end - i) / 2)) / n, i, end)
    i = end
  }
  const nearest = (x: number) => {
    const value = start + x * width
    let lo = 0,
      hi = n - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (plates[mid].score < value) lo = mid + 1
      else hi = mid
    }
    return lo && value - plates[lo - 1].score < plates[lo].score - value ? lo - 1 : lo
  }
  return {
    plates,
    mean,
    median,
    sd,
    draws,
    spread,
    extent,
    fraction,
    z,
    counts,
    bins,
    height,
    curve,
    bands,
    percentiles,
    nearest,
  }
}

export type Distribution = NonNullable<ReturnType<typeof distribution>>
