// Distribution of navigation destinations in the bottom bar: up to `tabCount` visible and the rest under "Más".
export const TAB_COUNT = 5

export function splitNav<T>(items: readonly T[], tabCount = TAB_COUNT): { tabs: T[]; more: T[] } {
  return { tabs: items.slice(0, tabCount), more: items.slice(tabCount) }
}
