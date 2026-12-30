import { QUIET_ZONE, qrMatrix } from '../../lib/qr'
import { useT } from '../../i18n/react'


// The survey link as a QR on the screen, dark on white in every theme and mode, quiet zone included.
export function SurveyQr({ text }: { text: string }) {
  const { t } = useT()
  let modules: boolean[][]
  try {
    modules = qrMatrix(text)
  } catch {
    return (
      <p role="alert" data-testid="survey-qr-failed" className="text-sm text-cancelada">
        {t('common.qrFailed')}
      </p>
    )
  }
  const side = modules.length + QUIET_ZONE * 2
  const dark = modules.flatMap((row, y) => row.map((on, x) => (on ? `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z` : ''))).join('')
  return (
    <svg viewBox={`0 0 ${side} ${side}`} role="img" aria-label={t('survey.dialog.qr')} data-testid="survey-qr" shapeRendering="crispEdges" className="mx-auto block aspect-square w-full max-w-80 forced-color-adjust-none">
      <rect width={side} height={side} className="fill-qr-light" />
      <path d={dark} className="fill-qr-dark" />
    </svg>
  )
}
