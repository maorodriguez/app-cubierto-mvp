import { encode } from 'uqr'

// The modules of the QR of `text` at error correction M, without margin; `true` is dark. Throws when the text does not fit.
// The only importer of `uqr`: the survey dialog and the restaurant's QR card draw their own image from it.
export const qrMatrix = (text: string): boolean[][] => encode(text, { ecc: 'M', border: 0 }).data
export const QUIET_ZONE = 4 // modules around a drawn QR
// What a code holds: the address with the marker of a visit that came from scanning (docs/public-page.md).
export const qrAddress = (address: string): string => `${address}?src=qr`
