import { createFileRoute, Outlet, useNavigate, useRouterState } from '@tanstack/react-router'
import { guard } from '../components/route-guard'
import { Tabs } from '../components/tabs'
import { surveysSearchSchema } from '../lib/route-search'
import { SURVEYS_CAPABILITY } from '../lib/permissions'
import { useT } from '../i18n/react'

// The surveys module: its tabs stay mounted, with their focus, while the screen under them loads (as in /metrics).
export const Route = createFileRoute('/_app/surveys')({
  beforeLoad: guard(SURVEYS_CAPABILITY),
  validateSearch: surveysSearchSchema,
  component: SurveysModule,
})

// Both tabs share the address of the module; changing tab starts with blank criteria.
function SurveysModule() {
  const { t } = useT()
  const navigate = useNavigate({ from: Route.fullPath })
  const loaded = Route.useSearch()
  // The tab follows the address, which is ahead of the screen while its load runs. On the way out it is another screen's.
  const view = useRouterState({ select: (s) => (s.location.pathname === Route.fullPath ? surveysSearchSchema.parse(s.location.search) : loaded).view ?? 'list' })
  return (
    <div className="mx-auto max-w-[86rem] space-y-4 p-4">
      <Tabs
        variant="segmented"
        label={t('surveys.tabs')}
        value={view}
        onChange={(v) => void navigate({ search: v === 'metrics' ? { view: v } : {} })}
        items={(['list', 'metrics'] as const).map((v) => ({ value: v, label: t(`surveys.tab.${v}`), id: `surveys-tab-${v}`, controls: 'surveys-panel', testId: `surveys-tab-${v}` }))}
      />
      <div role="tabpanel" id="surveys-panel" aria-labelledby={`surveys-tab-${view}`} className="space-y-4">
        <Outlet />
      </div>
    </div>
  )
}
