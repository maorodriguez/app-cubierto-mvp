// The server's clock as this device can best tell it, from the last answer on. No device clock is right alone: `Date.now()`
// follows corrections made to it, and `performance.now()` stands still while some devices sleep. So each reading moves on by
// `performance.now()`, unless the device clock moved more than a second further: then the device slept (or was set forward,
// which only the next server answer undoes). Before the first stamp there is only the device clock: the screen does not draw with
// it (`usePlan`).
let server = 0
let mono = 0
let wall = 0
let latest = -Infinity
let corrections = 0
let gapAtAnswer = 0
let aheadAtAnswer = 0
const gap = () => Date.now() - performance.now()

function now(): number {
  if (latest === -Infinity) return Date.now()
  const [m, w] = [performance.now(), Date.now()]
  server += w - wall > m - mono + 1000 ? w - wall : m - mono
  mono = m
  wall = w
  return Math.round(server)
}

// A stamp just asked for: it replaces the estimate, in either direction.
function answered(stamp: number): void {
  if (Math.abs(stamp - now()) > 1000) corrections++
  server = latest = stamp
  mono = performance.now()
  wall = Date.now()
  gapAtAnswer = gap()
  aheadAtAnswer = stamp - wall
}

export const serverClock = {
  now,
  answered,
  heard: () => latest !== -Infinity,
  // How many stamps have moved the clock by more than a second: what was decided with it is decided again.
  corrections: () => corrections,
  // The stamp of a loaded plan, which can be an old one from the router cache: only a newer one than already heard counts.
  // shortcut: after the server's clock is stepped back, loaded plans are ignored until a `getPlan()` answer.
  loaded: (stamp: number) => void (stamp > latest && answered(stamp)),
  // Since the last answer the two device clocks have parted (a correction, a sleep), or this clock has moved from the device's
  // (set forward and back again): ask the server. Reading it here also takes a correction in before a sleep can hide it.
  drifted: () => Math.abs(now() - Date.now() - aheadAtAnswer) > 1000 || Math.abs(gap() - gapAtAnswer) > 1000,
}
