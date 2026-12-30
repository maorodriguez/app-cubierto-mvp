import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'

export default defineConfig({
  // DOCS_BASE=/docs is set by the Dockerfile and by the local app build; unset for a standalone preview.
  base: process.env.DOCS_BASE || undefined,
  integrations: [
    starlight({
      title: 'Cubierto',
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/maorodriguez/app-cubierto-mvp' }],
      // Pages link to each other relatively, and the app serves /docs/x without redirecting to /docs/x/: add the slash here.
      head: [{ tag: 'script', content: "if(!/(\\/|\\.html)$/.test(location.pathname))location.replace(location.pathname+'/'+location.search+location.hash)" }],
      // Spanish is the root locale (no URL prefix). To add English: add `en: { label: 'English' }` here, put the pages in
      // src/content/docs/en/ with the same file names add `translations: { en: '…' }` to the group labels, and add
      // one `../` to the image paths of those pages (they sit one folder deeper).
      locales: { root: { label: 'Español', lang: 'es' } },
      sidebar: [
        { slug: 'introduccion' },
        { slug: 'demo' },
        { slug: 'tecnologias' },
        { slug: 'instalacion' },
        {
          label: 'Uso general',
          items: [
            { slug: 'uso/primeros-pasos' },
            { slug: 'uso/reservas' },
            { slug: 'uso/mesas' },
            { slug: 'uso/clientes' },
            { slug: 'uso/eventos' },
            { slug: 'uso/encuestas' },
            { slug: 'uso/metricas' },
            { slug: 'uso/configuracion' },
            { slug: 'uso/pagina-publica' },
          ],
        },
        {
          label: 'Uso por rol',
          items: [{ slug: 'roles' }, { slug: 'roles/host' }, { slug: 'roles/administrador' }, { slug: 'roles/super-administrador' }],
        },
      ],
    }),
  ],
})
