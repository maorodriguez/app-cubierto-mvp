export type TabItem<V extends string> = { value: V; label: string; testId?: string; id?: string; controls?: string }

// Both strips wrap onto a new row rather than widen the page or cut a label.
// `pill`: rounded-full strip (view and settings tabs). `segmented`: control-radius container that stretches on phones (customers).
const STYLES = {
  pill: {
    list: 'inline-flex flex-wrap gap-1 rounded-[26px] bg-surface p-1', // half of one row's height: a single row is still a full pill
    tab: 'touch-target rounded-full px-4 text-sm font-medium sm:px-5', // three settings tabs must fit at 375
    on: 'bg-primary text-on-primary',
    off: 'text-muted hover:text-ink',
  },
  segmented: {
    list: 'flex flex-wrap gap-1 rounded-control bg-surface p-1',
    tab: 'touch-target flex-auto rounded-[8px] px-4 text-sm font-medium sm:flex-none',
    on: 'bg-primary text-on-primary',
    off: 'text-ink hover:bg-ink/5',
  },
}

export function Tabs<V extends string>({
  items,
  value,
  onChange,
  label,
  variant = 'pill',
}: {
  items: TabItem<V>[]
  value: V
  onChange: (value: V) => void
  label: string
  variant?: keyof typeof STYLES
}) {
  const s = STYLES[variant]
  return (
    <div role="tablist" aria-label={label} className={s.list}>
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="tab"
          id={item.id}
          aria-selected={value === item.value}
          aria-controls={item.controls}
          data-testid={item.testId}
          onClick={() => (variant === 'segmented' ? value !== item.value && onChange(item.value) : onChange(item.value))}
          className={`${s.tab} ${value === item.value ? s.on : s.off}`}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
