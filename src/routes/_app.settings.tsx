import { guard } from '../components/route-guard'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { currentSection } from '../lib/settings-sections'
import { Tabs } from '../components/tabs'
import { sectionScroll } from '../components/config-conflict'
import { settingsSearchSchema } from '../lib/route-search'
import { ExceptionsEditor } from '../components/config/exceptions-editor'
import { LimitsEditor } from '../components/config/limits-editor'
import { RotationRulesEditor } from '../components/config/rotation-rules-editor'
import { ZoneHoursEditor } from '../components/config/zone-hours-editor'
import { RulesEditor } from '../components/config/rules-editor'
import { ScheduleEditor } from '../components/config/schedule-editor'
import { PublicPageEditor } from '../components/config/public-page-editor'
import { TrackingView } from '../components/config/tracking-view'
import { SessionsView } from '../components/config/sessions-view'
import { ScheduleKind } from '../lib/stored-values'
import { useT } from '../i18n/react'
import { getConfig, getExceptions, getLimits, getPublicProfile, getRotationRules, getTracking, getZoneHours } from '../server/api'

const TABS = [
  { key: 'information', label: 'settings.tab.information' },
  { key: 'tracking', label: 'settings.tab.tracking' },
  { key: 'sessions', label: 'settings.tab.sessions' },
] as const

// The Información tab is long (eight editors): a row of links jumps to each one.
const SECTIONS = [
  { id: 'sec-public', label: 'settings.jump.public' },
  { id: 'sec-service', label: 'settings.jump.service' },
  { id: 'sec-bookings', label: 'settings.jump.bookings' },
  { id: 'sec-rules', label: 'settings.jump.rules' },
  { id: 'sec-rotation', label: 'settings.jump.rotation' },
  { id: 'sec-zones', label: 'settings.jump.zones' },
  { id: 'sec-exceptions', label: 'settings.jump.exceptions' },
  { id: 'sec-limits', label: 'settings.jump.limits' },
] as const

const getInformation = async () => {
  const [rules, exceptions, limits, zoneHours, rotation, publicProfile] = await Promise.all([getConfig(), getExceptions(), getLimits(), getZoneHours(), getRotationRules(), getPublicProfile()])
  return { tab: 'information' as const, rules, exceptions, limits, zoneHours, rotation, publicProfile }
}

export const Route = createFileRoute('/_app/settings')({
  beforeLoad: guard('settings'),
  // The tab lives in the URL; an unknown value falls back to the information tab.
  validateSearch: settingsSearchSchema,
  loaderDeps: ({ search }) => ({ tab: search.tab ?? 'information' }),
  loader: {
    // The editors stay locked until router.invalidate() resolves. A jump link pressed meanwhile starts a load that replaces that one:
    // in the background it would resolve at once, with the old data still on screen.
    staleReloadMode: 'blocking',
    handler: async ({ deps }) => {
      // The sessions tab loads its own data: a failed loader would replace the whole page, tabs included.
      if (deps.tab === 'sessions') return { tab: 'sessions' as const }
      return deps.tab === 'information' ? await getInformation() : { tab: 'tracking' as const, tracking: await getTracking() }
    },
  },
  component: SettingsPage,
})

// A section counts as "being read" just under where a jump leaves it: the anchors' scroll margin, which follows the top bar's height.
const readingLine = (anchor: Element) => parseFloat(getComputedStyle(anchor).scrollMarginTop) + 8
const PAGE_END_ID = 'settings-end'

// Sticky row of links; the one for the section being read gets aria-current.
function JumpRow() {
  const { t } = useT()
  const [current, setCurrent] = useState<string | null>(SECTIONS[0].id)
  useEffect(() => {
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter((el): el is HTMLElement => el !== null)
    const end = document.getElementById(PAGE_END_ID)
    let atBottom = false
    const update = () => setCurrent(currentSection(els.map((el) => ({ id: el.id, top: el.getBoundingClientRect().top })), readingLine(els[0]), atBottom))
    // Many thresholds so the callback fires as each section crosses the reading line.
    const observer = new IntersectionObserver(update, { rootMargin: `-${readingLine(els[0])}px 0px -60% 0px`, threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] })
    els.forEach((el) => observer.observe(el))
    // A sentinel under the last editor: when it is visible the page cannot scroll further, so the last section counts.
    const bottom = new IntersectionObserver((entries) => {
      atBottom = entries[entries.length - 1].isIntersecting
      update()
    })
    if (end) bottom.observe(end)
    update()
    return () => {
      observer.disconnect()
      bottom.disconnect()
    }
  }, [])
  return (
    <nav aria-label={t('settings.jump.label')} className="sticky top-[var(--topbar-height,4rem)] z-[5] -mx-4 flex flex-nowrap gap-2 overflow-x-auto bg-background px-4 py-2 [@media(max-height:22rem)]:static" data-testid="settings-jump">
      {SECTIONS.map((s) => (
        <a
          key={s.id}
          href={`#${s.id}`}
          onClick={() => setCurrent(s.id)}
          aria-current={current === s.id ? 'true' : undefined}
          className={`touch-target inline-flex shrink-0 items-center rounded-full px-4 text-sm text-ink ${current === s.id ? 'bg-primary text-on-primary' : 'bg-surface hover:bg-ink/5'}`}
        >
          {t(s.label)}
        </a>
      ))}
    </nav>
  )
}

function SettingsPage() {
  const { t } = useT()
  const data = Route.useLoaderData()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      <Tabs
        label={t('settings.tabs.label')}
        value={data.tab}
        onChange={(tab) => navigate({ search: { tab: tab === 'information' ? undefined : tab }, replace: true })}
        items={TABS.map((tab) => ({ value: tab.key, testId: `tab-${tab.key}`, label: t(tab.label) }))}
      />

      {data.tab === 'information' ? (
        // No data-driven `key`: after saving, the editor already contains what was saved and keeps its "Guardado" notice.
        <div className="space-y-4">
          <JumpRow />
          <div id="sec-public" className={sectionScroll}>
            <PublicPageEditor profile={data.publicProfile} timezone={data.rules.timezone} />
          </div>
          <div id="sec-service" className={sectionScroll}>
            <ScheduleEditor
              kind={ScheduleKind.service}
              title={t('settings.schedule.service.title')}
              description={t('settings.schedule.service.description')}
              week={data.rules.service}
              stamps={data.rules.stamps.service}
              timezone={data.rules.timezone}
            />
          </div>
          <div id="sec-bookings" className={sectionScroll}>
            <ScheduleEditor
              kind={ScheduleKind.bookings}
              title={t('settings.schedule.bookings.title')}
              description={t('settings.schedule.bookings.description')}
              week={data.rules.bookings}
              stamps={data.rules.stamps.bookings}
              timezone={data.rules.timezone}
            />
          </div>
          <div id="sec-rules" className={sectionScroll}>
            <RulesEditor rules={data.rules} stamps={data.rules.stamps.rules} timezone={data.rules.timezone} />
          </div>
          <div id="sec-rotation" className={sectionScroll}>
            <RotationRulesEditor items={data.rotation.items} zones={data.rotation.zones} timezone={data.rules.timezone} />
          </div>
          <div id="sec-zones" className={sectionScroll}>
            <ZoneHoursEditor items={data.zoneHours.items} zones={data.zoneHours.zones} timezone={data.rules.timezone} />
          </div>
          <div id="sec-exceptions" className={sectionScroll}>
            <ExceptionsEditor today={data.exceptions.today} items={data.exceptions.items} version={data.exceptions.version} />
          </div>
          <div id="sec-limits" className={sectionScroll}>
            <LimitsEditor today={data.limits.today} items={data.limits.items} zones={data.limits.zones} version={data.limits.version} />
          </div>
          <div id={PAGE_END_ID} aria-hidden="true" className="h-px" />
        </div>
      ) : data.tab === 'sessions' ? (
        <SessionsView />
      ) : (
        <TrackingView timezone={data.tracking.timezone} changes={data.tracking.changes} blocks={data.tracking.blocks} />
      )}
    </div>
  )
}
