import type { Stamp } from './stamp.ts'

// What a section of the settings screen held when it was read: each stored row and when it was last written. Two reads differ
// when a row was added, written or removed in between.
export const versionOf = (rows: [key: string | number, at: number][]): string => rows.map(([key, at]) => `${key}:${at}`).sort().join(' ')

export const stampVersion = (stamps: Partial<Record<string | number, Stamp>>): string => versionOf(Object.entries(stamps).map(([key, s]) => [key, s!.at]))

// A section stored as one row: the time it was last saved, "0" before the first.
export const savedVersion = ({ last }: { last?: Stamp }): string => String(last?.at ?? 0)

export const rowVersion = (rows: { id: number; stamp?: Stamp }[]): string => versionOf(rows.map((r) => [r.id, r.stamp?.at ?? 0])) // listed rows always carry one
