import config from '../config/competition.ts'
import type { Score } from './model.ts'

// Votes cast on a plate decide how much it counts. Every garage also starts
// with 40 imaginary votes at the base rating, about ten typical plates, so a
// couple of lucky uploads cannot outrank a deep collection.
export const anchor = 40
export function garage(plates: Pick<Score, 'score' | 'games'>[]) {
  let weight = anchor,
    sum = anchor * config.ranking.base
  for (const p of plates) {
    weight += p.games
    sum += p.games * p.score
  }
  return sum / weight
}
