// Builds the committed bundle that GitHub runs, in dist-action/.
//
// ncc alone produces a bundle that cannot work, because TypeScript expects to
// run from its own package directory:
// - it reads __filename and __dirname, which do not exist in an ES module
// - it loads lib.*.d.ts from beside itself; without them Array, Map and Promise
//   resolve to nothing and breaking changes are reported as patches
import { execFileSync } from 'node:child_process'
import { copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'dist-action')
const require = createRequire(import.meta.url)

rmSync(out, { recursive: true, force: true })
execFileSync(
  process.execPath,
  [require.resolve('@vercel/ncc/dist/ncc/cli.js'), 'build', 'dist/main.js', '-o', 'dist-action', '--minify', '--no-source-map-register'],
  { cwd: root, stdio: 'inherit' },
)

const entry = join(out, 'index.js')
const banner = `import { fileURLToPath as __toPath } from 'node:url'
import { dirname as __toDir } from 'node:path'
const __filename = __toPath(import.meta.url)
const __dirname = __toDir(__filename)
`
writeFileSync(entry, banner + readFileSync(entry, 'utf-8'))

const typescriptLib = dirname(require.resolve('typescript'))
for (const file of readdirSync(typescriptLib)) {
  if (/^lib\..*\.?d\.ts$/.test(file)) copyFileSync(join(typescriptLib, file), join(out, file))
}
