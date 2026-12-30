import { createFileRoute, Outlet } from '@tanstack/react-router'

// The layout of the pages for diners (docs/public-page.md): one narrow column, no session check.
// Every public route sets `caseSensitive`: the router ignores case and the /r/** response headers do not.
export const Route = createFileRoute('/_public')({
  caseSensitive: true,
  component: PublicLayout,
})

function PublicLayout() {
  return (
    <main className="mx-auto min-h-screen max-w-md px-4 py-8">
      <Outlet />
    </main>
  )
}
