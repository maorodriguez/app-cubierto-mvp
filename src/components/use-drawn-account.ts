import { useLayoutEffect } from 'react'
import { drawAccount, isOtherAccount, reloadScreen } from '../lib/screen-account'

// For the layouts of the signed-in screens. True when another account signed in meanwhile: the layout then draws nothing and the
// document loads again, which drops the notifications, the live channel and the router's cached screens of the last one.
export function useDrawnAccount(account: string) {
  const other = isOtherAccount(account)
  // A layout effect: the account is stated before any screen's own effect asks for something.
  useLayoutEffect(() => {
    if (other) reloadScreen()
    else drawAccount(account)
  }, [other, account])
  return other
}
