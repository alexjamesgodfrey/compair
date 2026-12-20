// Emit SQL for a reviewed migration. Only an empty, uninitialized season
// can be adjusted in place. Existing seasons retain their data and access.
import config from '../config/competition.ts'
export function seasonSQL(c) {
  const opens = Date.parse(c.opens),
    closes = Date.parse(c.closes)
  if (![opens, closes, c.year].every(Number.isSafeInteger) || opens >= closes) throw Error('Invalid season')
  return `INSERT INTO seasons(year,opens,closes,enrollment,active) VALUES(${c.year},${opens},${closes},0,1)
ON CONFLICT(year) DO UPDATE SET opens=excluded.opens, closes=excluded.closes, active=1
WHERE seasons.current_snapshot IS NULL AND seasons.enrollment=0
AND NOT EXISTS(SELECT 1 FROM memberships WHERE year=seasons.year)
AND NOT EXISTS(SELECT 1 FROM uploads WHERE year=seasons.year)
AND NOT EXISTS(SELECT 1 FROM events WHERE year=seasons.year);
SELECT year,opens,closes,enrollment,active FROM seasons WHERE year=${c.year};`
}
if (import.meta.main) console.log(seasonSQL(config))
