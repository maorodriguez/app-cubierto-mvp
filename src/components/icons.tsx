import type { ReactNode, SVGProps } from 'react'

// A single style: 1.5px stroke, 24x24, no fill.
function Svg({ children, ...props }: SVGProps<SVGSVGElement> & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  )
}

type P = SVGProps<SVGSVGElement>

export const IconReservations = (p: P) => (
  <Svg {...p}><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></Svg>
)
export const IconChevronLeft = (p: P) => (
  <Svg {...p}><path d="M14.5 6 8.5 12l6 6" /></Svg>
)
export const IconChevronRight = (p: P) => (
  <Svg {...p}><path d="m9.5 6 6 6-6 6" /></Svg>
)
export const IconCalendar = (p: P) => (
  <Svg {...p}><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2" /></Svg>
)
export const IconCustomers = (p: P) => (
  <Svg {...p}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.4c2 .8 3.5 2.6 3.5 5.6" /></Svg>
)
export const IconEvents = (p: P) => (
  <Svg {...p}><path d="m12 3 2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z" /></Svg>
)
export const IconMetrics = (p: P) => (
  <Svg {...p}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></Svg>
)
export const IconSurveys = (p: P) => (
  <Svg {...p}><rect x="4" y="3.5" width="16" height="17" rx="3" /><path d="m8.5 9 1.5 1.5L13 7.5M8.5 15h7" /></Svg>
)
export const IconSettings = (p: P) => (
  <Svg {...p}><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></Svg>
)
export const IconUpdates = (p: P) => (
  <Svg {...p}><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" /></Svg>
)
export const IconFullscreen = (p: P) => (
  <Svg {...p}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></Svg>
)
export const IconExitFullscreen = (p: P) => (
  <Svg {...p}><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></Svg>
)
export const IconPower = (p: P) => (
  <Svg {...p}><path d="M12 3v8M6.4 6.6a8 8 0 1 0 11.2 0" /></Svg>
)
export const IconBell = (p: P) => (
  <Svg {...p}><path d="M6 17V11a6 6 0 1 1 12 0v6l1.5 2h-15zM10 21h4" /></Svg>
)
export const IconSearch = (p: P) => (
  <Svg {...p}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></Svg>
)
export const IconClose = (p: P) => (
  <Svg {...p}><path d="M6 6l12 12M18 6 6 18" /></Svg>
)
export const IconTrash = (p: P) => (
  <Svg {...p}><path d="M4 7h16M9 7V4.5h6V7M6.5 7l.8 12.5h9.4L17.5 7" /></Svg>
)
export const IconMore = (p: P) => (
  <Svg {...p}><circle cx="5.5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="18.5" cy="12" r="1" /></Svg>
)
export const IconLock = (p: P) => (
  <Svg {...p}><rect x="5" y="10.5" width="14" height="9.5" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></Svg>
)
export const IconAlert = (p: P) => (
  <Svg {...p}><path d="M12 4.5 3.5 19h17L12 4.5Z" /><path d="M12 10v4M12 16.5v.01" /></Svg>
)
