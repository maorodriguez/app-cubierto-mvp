import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readUserAgent } from '../src/lib/user-agent.ts'

const WEBKIT = 'AppleWebKit/537.36 (KHTML, like Gecko)'
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K)'

const SAMPLES: [string | undefined, string | null, string | null][] = [
  [`${WIN} ${WEBKIT} Chrome/126.0.0.0 Safari/537.36`, 'Windows', 'Chrome'],
  [`${WIN} ${WEBKIT} Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0`, 'Windows', 'Edge'],
  [`${WIN} ${WEBKIT} Chrome/126.0.0.0 Safari/537.36 OPR/112.0.0.0`, 'Windows', 'Opera'],
  [`${WIN.replace(')', '; rv:128.0)')} Gecko/20100101 Firefox/128.0`, 'Windows', 'Firefox'],
  [`${MAC} AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15`, 'macOS', 'Safari'],
  [`${IPHONE} Version/17.5 Mobile/15E148 Safari/604.1`, 'iOS', 'Safari'],
  [`${IPHONE} CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1`, 'iOS', 'Chrome'],
  [`${IPHONE} FxiOS/127.0 Mobile/15E148 Safari/605.1.15`, 'iOS', 'Firefox'],
  [`${IPHONE} Version/17.0 EdgiOS/126.2592.56 Mobile/15E148 Safari/604.1`, 'iOS', 'Edge'],
  [`${IPHONE} Version/17.0 Mobile/15E148 Safari/604.1 OPT/4.8.0`, 'iOS', 'Opera'],
  [`${IPAD} Version/17.5 Mobile/15E148 Safari/604.1`, 'iPadOS', 'Safari'],
  [`${ANDROID} ${WEBKIT} Chrome/126.0.0.0 Mobile Safari/537.36`, 'Android', 'Chrome'],
  [`${ANDROID} ${WEBKIT} SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36`, 'Android', 'Samsung Internet'],
  [`${ANDROID} ${WEBKIT} Chrome/126.0.0.0 Mobile Safari/537.36 EdgA/126.0.0.0`, 'Android', 'Edge'],
  [`Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${WEBKIT} Chrome/126.0.0.0 Safari/537.36`, 'ChromeOS', 'Chrome'],
  ['Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0', 'Linux', 'Firefox'],
  [undefined, null, null],
  ['', null, null],
  ['curl/8.7.1', null, null],
  ['x'.repeat(10_000), null, null],
  [`${'x '.repeat(5_000)}Windows Chrome/1`, null, null], // only the first 512 characters are read
]

test('operating system and browser from real headers, null when not recognized', () => {
  for (const [header, os, browser] of SAMPLES) assert.deepEqual(readUserAgent(header), { os, browser }, String(header).slice(0, 160))
})
