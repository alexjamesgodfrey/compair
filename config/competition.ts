import raw from './competition.json' with { type: 'json' }

export function validate(settings: typeof raw) {
  const { art, ranking: r } = settings
  const valid = (ok: boolean, message: string) => {
    if (!ok) throw Error(message)
  }
  valid(typeof settings.requirePrivateConsent === 'boolean', 'Choose the private consent policy.')
  valid(
    Number.isInteger(settings.year) && settings.year >= 2000 && settings.year <= 9999,
    'Invalid contest year.'
  )
  for (const value of [settings.opens, settings.closes]) {
    valid(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value) && Number.isFinite(Date.parse(value)),
      'Use UTC instants for the season.'
    )
  }
  valid(Date.parse(settings.opens) < Date.parse(settings.closes), 'Invalid contest dates.')
  new Intl.DateTimeFormat('en', { timeZone: settings.timeZone })
  for (const value of [
    settings.title,
    settings.headline,
    settings.ballotHeadline,
    settings.subtitle,
    settings.privateLabel,
    art.label,
    art.top,
    art.bottom,
  ]) {
    valid(
      !!value.trim() && value.length <= 220 && !/[\r\n<>]/.test(value),
      'Use plain text for contest labels.'
    )
  }
  valid(
    [art.ink, art.accent].every((c) => /^#[a-f0-9]{6}$/i.test(c)),
    'Use hex colors for plate artwork.'
  )
  valid(
    [settings.unlock, r.provisionalGames, r.provisionalVoters, r.exploreEvery].every(
      (x) => Number.isSafeInteger(x) && x >= 1
    ),
    'Use positive whole numbers for counts.'
  )
  valid(
    Number.isFinite(r.base) &&
      [
        r.priorSD,
        r.scale,
        r.tolerance,
        r.tiePoints,
        r.finalHours,
        r.boundaryWeight,
        r.finalBoundaryWeight,
      ].every((x) => Number.isFinite(x) && x > 0),
    'Invalid model parameters.'
  )
  valid(
    r.tolerance >= 1e-12 && r.tolerance <= 1e-3 && r.priorSD >= 0.1 && r.priorSD <= 10,
    'Check solver tolerance and prior.'
  )
  return { ...settings, subtitle: settings.subtitle.replaceAll('{unlock}', String(settings.unlock)) }
}
export default validate(raw)
