// The pages for diners, under /r: Spanish, default look and no way into the application (docs/public-page.md).
export const isPublicPath = (pathname: string): boolean => pathname === '/r' || pathname.startsWith('/r/')
// Where the not-found page sends people: the start of the area the URL belongs to.
// Does this URL belong to the platform panel? One rule for the page's language/look scope and for its way back.
export const isPlatformPath = (pathname: string): boolean => pathname === '/platform' || pathname.startsWith('/platform/')
export const notFoundTarget = (pathname: string): '/platform' | '/' => (isPlatformPath(pathname) ? '/platform' : '/')
// Where a screen's address with capitals in its path is sent, or null to leave it: the router matches in any case, the app compares
// lower case paths. A percent-escaped letter is that letter, so it is written out first. The query stays as typed. So do other
// escapes, the server routes, which answer directly, and the casing of the pages for diners, part of their address (docs/public-page.md).
export const lowerCaseAddress = (address: string): string | null => {
  const { pathname, search } = new URL(address)
  const written = pathname.replace(/%(4[1-9a-f]|5[\da]|6[1-9a-f]|7[\da])/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
  const lower = written.replace(/(%[\da-f]{2})|[A-Z]+/gi, (text, escape?: string) => escape ?? text.toLowerCase())
  if (/^\/(api\/|healthz\/?$)/.test(lower)) return null
  const to = isPublicPath(lower) ? written : lower
  return to === pathname ? null : to.replace(/^\/+/, '/') + search // never `//host`
}
