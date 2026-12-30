import type { recovery as es } from '../es/recovery.ts'

export const recovery: Record<keyof typeof es, string> = {
  'recovery.email.subject': 'Reset your password',
  'recovery.email.body': 'Hello,\n\nWe received a request to change the password of your account at {restaurant}.\n\nOpen this link to choose a new one (it is valid for 1 hour and can be used only once):\n\n{link}\n\nIf it was not you, ignore this message: your password does not change.',
  'error.recovery.invalidLink': 'The link is not valid or has expired. Ask for a new one.',
  'error.recovery.throttled': 'Too many requests. Try again in {minutes} min.',
  'recovery.link': 'Forgot your password?',
  'recovery.forgot.title': 'Reset your password',
  'recovery.forgot.intro': 'Enter your account email and we will send you a link to choose a new password.',
  'recovery.forgot.submit': 'Send link',
  'recovery.forgot.sent': 'If the email belongs to an active account, we sent you a link. It is valid for 1 hour.',
  'recovery.back': 'Back to sign in',
  'recovery.reset.title': 'Choose a new password',
  'recovery.reset.password': 'New password',
  'recovery.reset.confirm': 'Repeat the password',
  'recovery.reset.mismatch': 'The passwords do not match.',
  'recovery.reset.submit': 'Change password',
  'recovery.reset.done': 'Your password was changed. You can sign in now.',
  'recovery.reset.invalid': 'The link is not valid or has expired.',
  'recovery.reset.again': 'Ask for a new link',
}
