import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

execSync('pnpm run build', { cwd: new URL('.', import.meta.url), stdio: 'inherit' })

const path = new URL('./dist/manifest.json', import.meta.url)
const manifest = JSON.parse(readFileSync(path, 'utf8'))
manifest.name = 'Omnisearch JA'
writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n')
