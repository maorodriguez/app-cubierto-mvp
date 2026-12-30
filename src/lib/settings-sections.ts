// Which settings section is being read: the last one whose top has reached `offset` (the line under the sticky bars).
// Before the first reaches it, the first one counts; with no sections there is none. At the bottom of the page the last
// one counts even if the page cannot scroll far enough to bring its top up to the line.
export function currentSection(sections: { id: string; top: number }[], offset: number, atBottom = false): string | null {
  if (sections.length === 0) return null
  if (atBottom) return sections[sections.length - 1].id
  let current = sections[0].id
  for (const s of sections) if (s.top <= offset) current = s.id
  return current
}
