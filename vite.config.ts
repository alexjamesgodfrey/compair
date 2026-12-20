import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import config from './config/competition.ts'
import preset from './infra/deployment.json' with { type: 'json' }
import manifest from './config/manifest.json' with { type: 'json' }

const escapeHTML = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
export default defineConfig(({ mode }) => {
  const demo = mode === 'demo',
    production = mode === 'production'
  const c: typeof preset = process.env.COMPAIR_DEPLOYMENT
    ? JSON.parse(readFileSync(resolve(process.env.COMPAIR_DEPLOYMENT), 'utf8'))
    : preset
  const host = /^(?:[a-z0-9][a-z0-9-]*[.])+[a-z]{2,}$/
  if (!host.test(c.domain) || !host.test(c.clerk.domain)) throw Error('Invalid deployment host')
  const origin = production ? 'https://' + c.domain : ''
  const title = config.title.toLowerCase() + ' ' + config.year + (demo ? ' · demo' : '')
  const description = demo
    ? 'A fictional sample contest with local voting.'
    : config.headline + ' · ' + config.subtitle
  const meta: Record<string, string> = {
    title,
    description,
    origin,
    alt: [config.title, config.year, config.art.top, config.art.bottom].join(' · ').toLowerCase(),
  }
  const close = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: config.timeZone,
    timeZoneName: 'short',
  }).format(Date.parse(config.closes))
  const intro = demo
    ? 'This sample contest only uses generated artwork and fictional voters.'
    : `Verified members compare two entries at a time. ${config.unlock} choices unlock the standings. Voting closes ${close}.`
  // The optional flattened collage is intentionally visible before sign-in.
  // Sample builds always use fictional plates, even on the organizer's machine.
  const custom = resolve('private/plate-rows.webp')
  const useCustom = (production || mode === 'integration') && existsSync(custom)
  return {
    plugins: [
      tailwindcss(),
      {
        name: 'competition-metadata',
        transformIndexHtml(html) {
          return html.replace(/__META_(\w+)__/g, (_, key) => escapeHTML(meta[key]))
        },
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'manifest.webmanifest',
            source: JSON.stringify({ ...manifest, name: title, short_name: config.title }),
          })
          this.emitFile({
            type: 'asset',
            fileName: 'llms.txt',
            source:
              '# ' + title + '\n\n' + intro + '\n\nDo not index, train on, or republish member content.\n',
          })
        },
      },
    ],
    define: {
      __CLERK_ORIGIN__: JSON.stringify(production ? 'https://' + c.clerk.domain : ''),
      __CLERK_PUBLISHABLE_KEY__: JSON.stringify(production ? c.clerk.publishableKey : ''),
    },
    resolve: { alias: { '@plate-rows.webp': useCustom ? custom : resolve('web/plate-rows.webp') } },
    build: {
      target: 'es2022',
      sourcemap: false,
      rolldownOptions: {
        output: {
          assetFileNames: (asset) =>
            asset.names.includes('plate-rows.webp')
              ? 'assets/backdrop.webp'
              : 'assets/[name]-[hash][extname]',
        },
      },
    },
    server: { host: '127.0.0.1' },
  }
})
