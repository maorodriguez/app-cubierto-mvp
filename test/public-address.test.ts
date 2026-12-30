import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { publicBaseUrl, publicAddress } from '../src/server/public-address.ts'

const env = (APP_URL?: string, NODE_ENV?: string) => ({ APP_URL, NODE_ENV }) as NodeJS.ProcessEnv

test('a public https address is the base, without spaces, final slashes or final dot', () => {
  for (const [given, base] of [
    ['https://app.example.com', 'https://app.example.com'],
    ['  https://app.example.com/  ', 'https://app.example.com'],
    ['https://app.example.com///', 'https://app.example.com'],
    ['HTTPS://App.Example.COM', 'https://app.example.com'],
    ['Https://app.example.com.', 'https://app.example.com'],
    ['https://café.example.com', 'https://xn--caf-dma.example.com'],
    ['https://qr-check.cubierto.zzqrcheck', 'https://qr-check.cubierto.zzqrcheck'],
  ]) assert.equal(publicBaseUrl(env(given)), base, given)
})

test('everything else is refused', () => {
  const refused = [
    undefined, '', '   ', 'no-es-url', 'app.example.com', 'http://app.example.com', 'http://localhost:3000', 'ftp://app.example.com', 'javascript:alert(1)',
    // the text must start with https://, which `URL` does not require
    'https:app.example.com', 'https:/app.example.com', 'https:\\\\app.example.com', 'https:\\/app.example.com', 'https:///app.example.com',
    // a written port, `?` or `#`, which `URL` hides
    'https://app.example.com:443', 'https://app.example.com:', 'https://app.example.com:/', 'https://app.example.com:8443', 'https://app.example.com?', 'https://app.example.com#',
    'https://app.example.com?x=1', 'https://app.example.com#x', 'https://app.example.com/?', 'https://host:443', 'https://host?', 'https://host#',
    'https://user@app.example.com', 'https://@app.example.com', 'https://u:p@app.example.com', 'https://app.example.com/path', 'https://app.example.com\\', 'https://app.example.com/a/..',
    'https://localhost', 'https://localhost.', 'https://caja', 'https://app.localhost', 'https://app.local', 'https://app.local.', 'https://intranet', 'https://app.internal', 'https://app.home.arpa',
    'https://app.test', 'https://app.example', 'https://app.invalid', 'https://..', 'https://app..example.com',
    'https://192.168.1.5', 'https://10.0.0.1', 'https://169.254.0.1', 'https://127.0.0.1', 'https://127.0.0.1.', 'https://127.1', 'https://2130706433', 'https://0x7f.1', 'https://8.8.8.8',
    'https://[::1]', 'https://[::ffff:10.0.0.1]', 'https://[2001:db8::1]', 'https://app example.com',
    // judged on the host as `URL` reads it, not as it is typed
    'https://LOCALHOST', 'https://app.LOCAL', 'https://app%2elocal', 'https://app。local', 'https://１２７.０.０.１', 'https://.example.com', 'https://app.example.com：443',
  ]
  for (const given of refused) assert.equal(publicBaseUrl(env(given)), null, String(given))
})

test('the host must be a host name: labels of letters, digits and inner hyphens', () => {
  for (const given of [
    'https://a;b.example.com', 'https://a&b.example.com', 'https://a"b.example.com', "https://a'b.example.com", 'https://a*b.example.com', 'https://a_b.example.com',
    'https://a$b.example.com', 'https://a(b).example.com', 'https://a+b.example.com', 'https://a=b.example.com', 'https://a,b.example.com', 'https://a!b.example.com',
    'https://a`b.example.com', 'https://a{b}.example.com', 'https://a~b.example.com', 'https://a%3bb.example.com', 'https://-app.example.com', 'https://app-.example.com',
    'https://app.-example.com', 'https://app.example.com-',
  ]) assert.equal(publicBaseUrl(env(given)), null, given)
  for (const [given, base] of [
    ['https://my-app.2.example.com', 'https://my-app.2.example.com'],
    ['https://ab--c.example.com', 'https://ab--c.example.com'],
    ['https://пример.рф', 'https://xn--e1afmkfd.xn--p1ai'],
  ]) assert.equal(publicBaseUrl(env(given)), base, given)
})

test('a name of a local network is refused', () => {
  for (const given of [
    'https://app.lan', 'https://app.localdomain', 'https://localhost.localdomain', 'https://app.home', 'https://app.corp', 'https://app.intranet',
    'https://app.private', 'https://fritz.box', 'https://App.LAN.',
  ]) assert.equal(publicBaseUrl(env(given)), null, given)
  for (const host of ['app.lan.example.com', 'home.example.com', 'app.mybox']) assert.equal(publicBaseUrl(env(`https://${host}`)), `https://${host}`, host)
})

test('a name that only resolves inside a network, or to whatever address it spells, is refused', () => {
  for (const domain of ['intra', 'svc', 'ts.net', 'localnet', 'mshome.net', 'arpa', 'home.arpa', 'nip.io', 'sslip.io', 'localtest.me']) {
    // with a label in front even where the domain alone has no dot
    const names = [`app.${domain}`, `a.b.${domain}`, `app.${domain}.`, `App.${domain.toUpperCase()}`, ...(domain.includes('.') ? [domain, `${domain}.`, domain.toUpperCase()] : [])]
    for (const host of names) assert.equal(publicBaseUrl(env(`https://${host}`)), null, host)
  }
  for (const host of ['192.168.1.5.nip.io', '127-0-0-1.sslip.io', 'caja.tail1234.ts.net']) assert.equal(publicBaseUrl(env(`https://${host}`)), null, host)
  for (const host of [
    'mynip.io.example.com', 'notnip.io', 'nip.io.example.com', 'mysslip.io', 'notlocaltest.me', 'localtest.me.example.com', 'bits.net', 'ts.net.example.com',
    'mymshome.net', 'intra.example.com', 'svc.example.com', 'arpa.example.com', 'app.localnet.example.com', 'app.myintra', 'app.mysvc',
  ]) assert.equal(publicBaseUrl(env(`https://${host}`)), `https://${host}`, host)
})

test('whitespace and control characters are refused inside the address, and only trimmed around it', () => {
  for (const c of ['\t', '\n', '\r', '\v', '\f', ' ', '\u0001', '\u007f', '\u0085', '\u00a0', '\ufeff']) {
    for (const given of [`https://app.exa${c}mple.com`, `https:${c}//app.example.com`, `https://app.example.com${c}/`, `https://app.example.com/${c}/`]) {
      assert.equal(publicBaseUrl(env(given)), null, JSON.stringify(given))
    }
  }
  for (const c of ['\u0001', '\u001f', '\u007f', '\u0085']) {
    for (const given of [`${c}https://app.example.com`, `https://app.example.com${c}`]) assert.equal(publicBaseUrl(env(given)), null, JSON.stringify(given))
  }
  assert.equal(publicBaseUrl(env(' \t\r\nhttps://app.example.com/\r\n\t ')), 'https://app.example.com')
})

test('a public https address is all it takes, whatever NODE_ENV says', () => {
  for (const mode of [undefined, 'production', 'development', 'test']) assert.equal(publicBaseUrl(env('https://app.example.com', mode)), 'https://app.example.com', String(mode))
})

test('the blocked answer carries nothing but that', () => {
  assert.deepEqual(publicAddress(env('http://app.example.com')), { available: false })
  assert.deepEqual(publicAddress(env('https://app.example.com')), { available: true, address: 'https://app.example.com' })
})

test('only the public address rule and the mailer read APP_URL', () => {
  const readers = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && /env\??(\.APP_URL|\[['"]APP_URL)/.test(readFileSync(`src/${f}`, 'utf8')))
  assert.deepEqual(readers.sort(), ['server/mailer.ts', 'server/public-address.ts'])
})

test('a leftover APP_URL_FINAL changes nothing: it neither blocks a public address nor lets a local one through', () => {
  for (const APP_URL_FINAL of ['', '0', '1', 'false', 'true']) {
    const old = (APP_URL: string) => publicAddress({ APP_URL, APP_URL_FINAL } as NodeJS.ProcessEnv)
    assert.deepEqual(old('https://app.example.com'), { available: true, address: 'https://app.example.com' }, APP_URL_FINAL)
    for (const local of ['http://app.example.com', 'https://localhost', 'https://192.168.1.5', 'https://app.example.com:8443']) assert.deepEqual(old(local), { available: false }, `${APP_URL_FINAL} ${local}`)
  }
})

test('nothing an install is made from asks for APP_URL_FINAL, and the deployment notes say printed codes keep their address', () => {
  const under = (dir: string) => (readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.(tsx?|md)$/.test(f)).map((f) => `${dir}/${f}`)
  // docs/ is listed flat: its sub-folders hold no install instructions
  const notes = readdirSync('docs').filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)
  const files = ['.env.example', 'README.md', ...notes, ...under('docs-site/src/content'), ...under('src'), ...under('server')]
  assert.deepEqual(files.filter((f) => readFileSync(f, 'utf8').includes('APP_URL_FINAL')), [])
  for (const f of ['README.md', 'docs/stack.md']) assert.match(readFileSync(f, 'utf8'), /Printed QR codes keep the `APP_URL` they were made with/, f)
})

test('a public name that leads back to this machine, and the other names of a local network, are refused', () => {
  const domains = [
    'localdomain4', 'localdomain6', 'workgroup', 'homenet', 'onion', 'alt', 'local-ip.sh', 'traefik.me', 'localtest.dev', 'lvh.me', 'lacolhost.com', 'localho.st', 'localhost.direct',
    'localhost.tv', 'local.gd', 'lcl.host', 'l0pb.me', 'local.sisteminha.com',
    'ddev.site', 'lndo.site', 'loopback.world', 'local-ip.co', 'backname.io', 'ip.es.io',
  ]
  for (const domain of domains) {
    for (const host of [`app.${domain}`, `a.b.${domain}.`, `App.${domain.toUpperCase()}`, ...(domain.includes('.') ? [domain] : [])]) assert.equal(publicBaseUrl(env(`https://${host}`)), null, host)
  }
  for (const host of ['localhost4.localdomain4', 'localhost6.localdomain6']) assert.equal(publicBaseUrl(env(`https://${host}`)), null, host)
  for (const host of ['notlvh.me', 'lvh.me.example.com', 'mylocal.gd', 'onion.example.com', 'app.alternative', 'sisteminha.com', 'myddev.site', 'mylndo.site', 'myloopback.world', 'local-ip.com', 'mybackname.io', 'myip.es.io']) assert.equal(publicBaseUrl(env(`https://${host}`)), `https://${host}`, host)
})
