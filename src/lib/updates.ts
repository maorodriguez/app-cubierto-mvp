// What the "Updates" screen announces. Only features already built; the owner approves every text before a merge (docs/shell.md).
import type { TextKey } from '../i18n/core.ts'

export const SECTIONS = [
  { id: 'new', titleKey: 'updates.section.new', emptyKey: 'updates.empty.section' },
  { id: 'improved', titleKey: 'updates.section.improved', emptyKey: 'updates.empty.section' },
  { id: 'other_services', titleKey: 'updates.section.otherServices', emptyKey: 'updates.empty.integrations' },
] as const satisfies readonly { id: string; titleKey: TextKey; emptyKey: TextKey }[]

export type SectionId = (typeof SECTIONS)[number]['id']

export type Entry = { id: string; section: SectionId; titleKey: TextKey; textKey: TextKey }

export const ENTRIES: readonly Entry[] = [
  { id: 'surveys', section: 'new', titleKey: 'updates.surveys.title', textKey: 'updates.surveys.text' },
  { id: 'public_page', section: 'new', titleKey: 'updates.publicPage.title', textKey: 'updates.publicPage.text' },
  { id: 'qr_metrics', section: 'new', titleKey: 'updates.qrMetrics.title', textKey: 'updates.qrMetrics.text' },
  { id: 'own_password', section: 'new', titleKey: 'updates.ownPassword.title', textKey: 'updates.ownPassword.text' },
  { id: 'events', section: 'new', titleKey: 'updates.events.title', textKey: 'updates.events.text' },
  { id: 'sessions', section: 'new', titleKey: 'updates.sessions.title', textKey: 'updates.sessions.text' },
  { id: 'timeline', section: 'new', titleKey: 'updates.timeline.title', textKey: 'updates.timeline.text' },
  { id: 'blacklist', section: 'new', titleKey: 'updates.blacklist.title', textKey: 'updates.blacklist.text' },
  { id: 'tags', section: 'new', titleKey: 'updates.tags.title', textKey: 'updates.tags.text' },
  { id: 'csv_export', section: 'new', titleKey: 'updates.csvExport.title', textKey: 'updates.csvExport.text' },
  { id: 'capacity_limits', section: 'new', titleKey: 'updates.capacityLimits.title', textKey: 'updates.capacityLimits.text' },
  { id: 'schedule_exceptions', section: 'new', titleKey: 'updates.scheduleExceptions.title', textKey: 'updates.scheduleExceptions.text' },
  { id: 'metrics', section: 'new', titleKey: 'updates.metrics.title', textKey: 'updates.metrics.text' },
  { id: 'language_appearance', section: 'new', titleKey: 'updates.languageAppearance.title', textKey: 'updates.languageAppearance.text' },
  { id: 'walk_in_picker', section: 'improved', titleKey: 'updates.walkInPicker.title', textKey: 'updates.walkInPicker.text' },
  { id: 'panel', section: 'improved', titleKey: 'updates.panel.title', textKey: 'updates.panel.text' },
  { id: 'metrics_csv', section: 'improved', titleKey: 'updates.metricsCsv.title', textKey: 'updates.metricsCsv.text' },
  { id: 'last_change', section: 'improved', titleKey: 'updates.lastChange.title', textKey: 'updates.lastChange.text' },
  { id: 'search_vip', section: 'improved', titleKey: 'updates.searchVip.title', textKey: 'updates.searchVip.text' },
  { id: 'table_cancelled', section: 'improved', titleKey: 'updates.tableCancelled.title', textKey: 'updates.tableCancelled.text' },
  { id: 'blacklist_count', section: 'improved', titleKey: 'updates.blacklistCount.title', textKey: 'updates.blacklistCount.text' },
  { id: 'stale_actions', section: 'improved', titleKey: 'updates.staleActions.title', textKey: 'updates.staleActions.text' },
  { id: 'move_table', section: 'improved', titleKey: 'updates.moveTable.title', textKey: 'updates.moveTable.text' },
  { id: 'block_ranges', section: 'improved', titleKey: 'updates.blockRanges.title', textKey: 'updates.blockRanges.text' },
  { id: 'rotation_rules', section: 'improved', titleKey: 'updates.rotationRules.title', textKey: 'updates.rotationRules.text' },
  { id: 'zone_hours', section: 'improved', titleKey: 'updates.zoneHours.title', textKey: 'updates.zoneHours.text' },
  { id: 'undo', section: 'improved', titleKey: 'updates.undo.title', textKey: 'updates.undo.text' },
]
