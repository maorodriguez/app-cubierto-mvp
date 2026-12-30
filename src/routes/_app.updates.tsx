import { guard } from '../components/route-guard'
import { createFileRoute } from '@tanstack/react-router'
import { Updates } from '../components/updates'

export const Route = createFileRoute('/_app/updates')({
  beforeLoad: guard('extras'),
  component: Updates,
})
