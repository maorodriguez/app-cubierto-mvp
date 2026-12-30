import { useEffect, useRef, useState } from 'react'
import type { SurveysSearch } from '../../lib/route-search'
import { surveyPeriod } from '../../lib/surveys'

// The dates of a range being typed (null: no range is chosen); they reach the URL once they make one. As in the search box
// (useSearchText), only dates that did not come from here replace what is typed, so a check answered late never puts an older date or
// period back.
export function useRangeDraft(search: SurveysSearch, today: string) {
  const datesOf = (criteria: SurveysSearch) => {
    const period = surveyPeriod(criteria, today)
    return period.range ? { from: period.from, to: period.to } : null
  }
  const [range, setRange] = useState(() => datesOf(search))
  // Read through a ref too: a text typed before the dates is applied by a timer set before them.
  const typed = useRef(range)
  typed.current = range
  // The address's dates the boxes answer to, seen or written from here.
  const own = useRef(`${search.from} ${search.to}`)
  useEffect(() => {
    const dates = `${search.from} ${search.to}`
    if (dates === own.current) return
    own.current = dates
    setRange(datesOf(search))
  }, [search.from, search.to])
  const valid = () => !typed.current || !!datesOf(typed.current)
  return {
    range,
    setRange,
    valid,
    // Both dates make a range.
    complete: (dates: SurveysSearch) => !!datesOf(dates),
    // Written in the address from here.
    wrote: (criteria: SurveysSearch) => void (own.current = `${criteria.from} ${criteria.to}`),
    // Dates asked for and then not applied: the boxes go back to `criteria`. Dates that make no range were never asked for: they were
    // typed later, and stay.
    revert: (criteria: SurveysSearch) => valid() && setRange(datesOf(criteria)),
  }
}
