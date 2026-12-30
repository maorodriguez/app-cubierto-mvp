import { cloneElement, createElement, useId } from 'react'

// The control the field wraps: a DOM element (input, select, textarea), because `id`, `aria-invalid` and `aria-describedby` must reach the
// element the label points at.
export type Control = React.ReactElement<React.HTMLAttributes<HTMLElement>, string>

type Props = {
  label: React.ReactNode
  error?: string
  errorTestId?: string
  hint?: React.ReactNode
  hintClassName?: string
  className?: string
  // Kept as data-field on the wrapper: browser scripts locate a field by it.
  field?: string
  children: Control
}

// A labelled control with its error: the <label> holds only the visible text and points at the control with htmlFor (so the
// accessible name is the visible text, WCAG 2.5.3); the error and the hint are siblings linked with aria-describedby, and the control
// carries aria-invalid while there is an error. The control keeps its own id, aria-describedby and aria-invalid when it has them.
// It is a .ts file (createElement, no JSX) so that node:test can load it and render it with react-dom/server.
export function Field({ label, error, errorTestId, hint, hintClassName = 'text-xs font-normal text-muted', className = 'grid gap-1', field, children }: Props) {
  const auto = useId()
  if (typeof children.type !== 'string') {
    const message = 'Field needs a single DOM control (input, select or textarea) as its child: a component would not forward id and aria-* props'
    // A programming mistake: loud in development and in tests, but never a blank screen for a user in production, where the control is
    // shown as it is (the label and the visible error stay, only the programmatic links are missing).
    if (process.env.NODE_ENV !== 'production') throw new Error(message)
    console.error(message)
    return createElement('div', { className, 'data-field': field }, createElement('label', null, label), children, error ? createElement('p', { role: 'alert', 'data-testid': errorTestId, className: 'text-xs font-normal text-cancelada' }, error) : null)
  }
  const id = children.props.id ?? auto
  const errorId = `${id}-error`
  const hintId = `${id}-hint`
  const describedBy = [children.props['aria-describedby'], hint ? hintId : undefined, error ? errorId : undefined].filter(Boolean).join(' ')
  return createElement(
    'div',
    { className, 'data-field': field },
    createElement('label', { htmlFor: id }, label),
    cloneElement(children, { id, 'aria-invalid': error ? true : children.props['aria-invalid'], 'aria-describedby': describedBy || undefined }),
    hint ? createElement('p', { id: hintId, className: hintClassName }, hint) : null,
    error ? createElement('p', { id: errorId, role: 'alert', 'data-testid': errorTestId, className: 'text-xs font-normal text-cancelada' }, error) : null,
  )
}
