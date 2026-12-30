// VIP customer badge: used in the customer list, in reservations and in the form suggestions.
export function VipBadge({ id }: { id?: number | string }) {
  return (
    <span className="rounded-full bg-alerta/15 px-2 py-0.5 text-xs font-medium text-alerta" data-testid={id === undefined ? 'vip-badge' : `vip-${id}`}>
      VIP
    </span>
  )
}
