import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { resolve } from 'path'
import { readFileSync } from 'fs'
import { createHash } from 'crypto'

const stripXSpreadsheetLessImport = {
  name: 'strip-x-spreadsheet-less-import',
  enforce: 'pre',
  transform(code, id) {
    if (!id.replace(/\\/g, '/').endsWith('x-data-spreadsheet/src/index.js')) {
      return null
    }

    return code.replace("import './index.less';", '')
  },
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const localFile = mode === 'dendroid-file'
  const localPwa = mode === 'dendroid-pwa'
  const local = localFile || localPwa
  const offline = {
    name: 'dendroid-offline',
    generateBundle(_, bundle) {
      const assets = [...new Set([...Object.keys(bundle).map(name => `./${name}`), './dendroid.html', './dendroid.webmanifest', './dendroid-icon.svg'])]
      const version = createHash('sha256').update(JSON.stringify(assets)).update(readFileSync(resolve(__dirname, 'dendroid.html'))).update(readFileSync(resolve(__dirname, 'src/standalone/dendroid/public/dendroid.webmanifest'))).update(readFileSync(resolve(__dirname, 'src/standalone/dendroid/public/dendroid-icon.svg'))).digest('hex').slice(0, 16)
      this.emitFile({ type: 'asset', fileName: 'dendroid-sw.js', source: `const PREFIX = 'dendroid-' + self.registration.scope + '-';\nconst CACHE = PREFIX + ${JSON.stringify(version)};\nconst ASSETS = ${JSON.stringify(assets)};\nself.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting())));\nself.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())));\nself.addEventListener('fetch', event => { if (event.request.method === 'GET') event.respondWith(caches.open(CACHE).then(cache => cache.match(event.request, { ignoreVary: true })).then(response => response || fetch(event.request))); });` })
    }
  }
  return {
  plugins: [stripXSpreadsheetLessImport, react(), ...(localFile ? [viteSingleFile()] : []), ...(localPwa ? [offline] : [])],
  define: { __DENDROID_PWA__: JSON.stringify(localPwa) },
  publicDir: localFile ? false : localPwa ? 'src/standalone/dendroid/public' : 'public',
  base: local ? './' : '/gitdox/ling4427/',
  build: {
    outDir: localFile ? 'dist-dendroid-file' : localPwa ? 'dist-dendroid-pwa' : 'dist',
    rollupOptions: {
      input: local ? resolve(__dirname, 'dendroid.html') : {
        main: resolve(__dirname, 'index.html'),
        demo: resolve(__dirname, 'demo.html'),
        spannotatorDemo: resolve(__dirname, 'spannotator-demo.html'),
        dendroid: resolve(__dirname, 'dendroid.html')
      }
    }
  }
  }
})
