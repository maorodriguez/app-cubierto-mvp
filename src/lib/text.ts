// Lowercase and without accents, for searches ("petest" finds "Pétest").
export const normalize = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export const matches = (haystack: string, query: string) => normalize(haystack).includes(normalize(query.trim()))

export function initials(email: string): string {
  const name = email.split('@')[0].split(/[._-]+/).filter(Boolean)
  return (name.length > 1 ? name[0][0] + name[1][0] : (name[0] ?? '?').slice(0, 2)).toUpperCase()
}
