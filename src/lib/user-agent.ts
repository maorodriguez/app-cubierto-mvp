// Operating system and browser of a `User-Agent`, as names from a fixed list (null when not recognized). No versions.
// The order matters: most browsers also say "Chrome" or "Safari", iOS says "like Mac OS X" and Android says "Linux".
// Safari on iPad identifies itself as a Mac by default, so those show as macOS.
const SYSTEMS: [RegExp, string][] = [
  [/\biPad\b/, 'iPadOS'],
  [/\b(iPhone|iPod)\b/, 'iOS'],
  [/\bAndroid\b/, 'Android'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bWindows\b/, 'Windows'],
  [/\b(Macintosh|Mac OS X)\b/, 'macOS'],
  [/\bLinux\b/, 'Linux'],
]

const BROWSERS: [RegExp, string][] = [
  [/\b(Edg|EdgA|EdgiOS|Edge)\//, 'Edge'],
  [/\b(OPR|OPT|OPiOS|Opera)\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\b(Firefox|FxiOS)\//, 'Firefox'],
  [/\b(Chrome|CriOS)\//, 'Chrome'],
  [/\b(Macintosh|iPad|iPhone|iPod)\b.*\bVersion\/.*\bSafari\//, 'Safari'],
]

export const USER_AGENT_MAX = 512

export function readUserAgent(header: string | undefined): { os: string | null; browser: string | null } {
  const ua = (header ?? '').slice(0, USER_AGENT_MAX)
  const name = (list: [RegExp, string][]) => list.find(([pattern]) => pattern.test(ua))?.[1] ?? null
  return { os: name(SYSTEMS), browser: name(BROWSERS) }
}
