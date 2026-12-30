import { createElement } from 'react'
import { Field, type Control } from './field'

// The text field of the create and edit forms: its error carries the field's name as test id.
export function FormField({ name, text, error, children }: { name: string; text: string; error?: string; children: Control }) {
  return createElement(Field, { className: 'block space-y-1 text-sm font-medium', field: name, label: text, error, errorTestId: `error-${name}`, children })
}
