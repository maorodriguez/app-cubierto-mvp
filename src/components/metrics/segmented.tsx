type Props<T extends string> = { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; testId: string }

// Group of mutually exclusive buttons (segment, unit, status): aria-pressed marks the active one.
export function Segmented<T extends string>({ label, value, options, onChange, testId }: Props<T>) {
  return (
    <div role="group" aria-label={label} data-testid={testId} className="flex flex-wrap gap-1 rounded-control bg-background p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          data-testid={`${testId}-${o.value}`}
          onClick={() => onChange(o.value)}
          className={`touch-target flex-auto rounded-[8px] px-3 text-sm font-medium whitespace-nowrap ${o.value === value ? 'bg-primary text-on-primary' : 'text-ink hover:bg-ink/5'}`}
        >
          {o.value === value && <span aria-hidden="true">✓ </span>}
          {o.label}
        </button>
      ))}
    </div>
  )
}
