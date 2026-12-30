import { useEffect, useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { QUIET_ZONE, qrMatrix } from '../../lib/qr'
import { useT } from '../../i18n/react'
import type { QrTarget } from '../../server/qr-scans'

const MIN_SIDE = 1000 // px of the file

// The PNG as a data URL: the preview and the download are this one image. Throws when it cannot be made.
// The colors come from the page's tokens, each named whole so that Tailwind keeps them in the built CSS.
function qrPng(text: string): string {
  const modules = qrMatrix(text)
  const style = getComputedStyle(document.documentElement)
  const dark = style.getPropertyValue('--color-qr-dark').trim()
  const light = style.getPropertyValue('--color-qr-light').trim()
  const scale = Math.ceil(MIN_SIDE / (modules.length + QUIET_ZONE * 2))
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = (modules.length + QUIET_ZONE * 2) * scale
  const paint = canvas.getContext('2d')
  if (!paint || !dark || !light) throw new Error('no image')
  paint.fillStyle = light
  paint.fillRect(0, 0, canvas.width, canvas.height)
  paint.fillStyle = dark
  modules.forEach((row, y) => row.forEach((on, x) => on && paint.fillRect((x + QUIET_ZONE) * scale, (y + QUIET_ZONE) * scale, scale, scale)))
  return canvas.toDataURL('image/png')
}

// The restaurant's QR (the "Métricas QR" tab). Both notes show when both apply: no public address and the public page off.
export function QrCard({ target }: { target: QrTarget }) {
  const { t } = useT()
  const noteId = useId()
  const address = target.available ? target.address : null
  const [image, setImage] = useState<{ url: string } | 'failed' | null>(null)
  useEffect(() => {
    if (!address) return setImage(null)
    try {
      setImage({ url: qrPng(address) })
    } catch {
      setImage('failed')
    }
  }, [address])

  return (
    <section aria-label={t('metrics.qr.title')} data-testid="qr-card" className="space-y-3 rounded-card bg-surface p-4">
      <h2 className="font-semibold">{t('metrics.qr.title')}</h2>
      {!target.pageOn && (
        <div data-testid="qr-page-off" className="text-sm">
          <p id={noteId}>{t(target.available && image !== 'failed' ? 'metrics.qr.pageOff' : 'metrics.qr.pageOffNoCode')}</p>
          <Link to="/settings" className="touch-target inline-flex items-center font-medium underline">
            {t('metrics.qr.pageOffLink')}
          </Link>
        </div>
      )}
      {!target.available ? (
        <p data-testid="qr-blocked" className="text-sm text-muted">{t('common.qrUnavailable')}</p>
      ) : (
        <>
          {image === 'failed' ? (
            <p role="alert" data-testid="qr-failed" className="text-sm text-cancelada">{t('common.qrFailed')}</p>
          ) : (
            // The space is reserved: the image is drawn once the page runs in the browser.
            <div className="aspect-square w-full max-w-64">{image && <img src={image.url} alt={t('metrics.qr.alt')} data-testid="qr-image" className="size-full [image-rendering:pixelated] forced-color-adjust-none" />}</div>
          )}
          <p data-testid="qr-address" className="break-all text-sm text-muted">{target.address}</p>
          {image !== null && image !== 'failed' && (
            <a href={image.url} download={`qr-${target.slug}.png`} aria-describedby={target.pageOn ? undefined : noteId} data-testid="qr-download" className="touch-target inline-flex items-center rounded-control bg-background px-4 text-sm font-medium text-ink hover:bg-ink/5">
              {t('metrics.qr.download')}
            </a>
          )}
        </>
      )}
    </section>
  )
}
