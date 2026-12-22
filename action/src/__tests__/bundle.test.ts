import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// Runs the committed bundle the way GitHub does, against a local stand-in for
// the GitHub API and the npm registry. The other tests import the source, so
// they cannot see a bundle that fails to start or lacks TypeScript's lib files.

const BUNDLE = join(import.meta.dirname, '../../dist-action/index.js')
const TYPES: Record<string, string> = {
  '1.0.0': 'export declare function load(names: string[]): Promise<Map<string, number>>',
  '1.1.0': 'export declare function load(names: string[]): Promise<Map<string, string>>',
  '1.2.0': [
    'export declare function load(names: string[]): Promise<Map<string, string>>',
    'export declare function reset(): void',
  ].join('\n'),
}

let dir: string
let server: Server
let origin: string
let patch: string
let comments: string[]

function pack(version: string): Buffer {
  const root = join(dir, version)
  mkdirSync(join(root, 'package'), { recursive: true })
  writeFileSync(
    join(root, 'package/package.json'),
    JSON.stringify({ name: 'demo-pkg', version, types: 'index.d.ts' }),
  )
  writeFileSync(join(root, 'package/index.d.ts'), TYPES[version])
  execFileSync('tar', ['-czf', 'package.tgz', 'package'], { cwd: root })
  return readFileSync(join(root, 'package.tgz'))
}

async function runBundle(from: string, to: string) {
  patch = [
    '@@ -1,5 +1,5 @@',
    '     "node_modules/demo-pkg": {',
    `-      "version": "${from}",`,
    `+      "version": "${to}",`,
    `       "resolved": "https://registry.npmjs.org/demo-pkg/-/demo-pkg-${to}.tgz",`,
  ].join('\n')
  comments = []
  const output = join(dir, 'output')
  writeFileSync(output, '')
  const code = await new Promise<number>((resolve) => {
    const child = execFile(process.execPath, [BUNDLE], {
      cwd: dir,
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        TMPDIR: dir,
        GITHUB_API_URL: origin,
        GITHUB_EVENT_PATH: join(dir, 'event.json'),
        GITHUB_OUTPUT: output,
        GITHUB_REPOSITORY: 'owner/repo',
        'INPUT_GITHUB-TOKEN': 'test',
      },
    })
    child.on('close', (status) => resolve(status ?? 1))
  })
  return { code, outputs: readFileSync(output, 'utf-8') }
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'typediff-bundle-'))
  const tarballs = new Map(Object.keys(TYPES).map((version) => [version, pack(version)]))

  server = createServer((req, res) => {
    const json = (body: unknown) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(body))
    }
    const path = new URL(req.url ?? '/', origin).pathname
    if (path === '/repos/owner/repo/pulls/1/files') {
      json([{ filename: 'package-lock.json', patch }])
    } else if (path === '/repos/owner/repo/issues/1/comments' && req.method === 'GET') {
      json([])
    } else if (path === '/repos/owner/repo/issues/1/comments') {
      let body = ''
      req.on('data', (chunk) => { body += chunk })
      req.on('end', () => {
        comments.push(JSON.parse(body).body)
        json({ id: 1 })
      })
    } else if (path.startsWith('/tarballs/')) {
      res.end(tarballs.get(path.slice('/tarballs/'.length)))
    } else if (path.startsWith('/demo-pkg/')) {
      const version = path.slice('/demo-pkg/'.length)
      json({ name: 'demo-pkg', version, dist: { tarball: `${origin}/tarballs/${version}` } })
    } else {
      res.statusCode = 404
      res.end()
    }
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  writeFileSync(join(dir, '.npmrc'), `registry=${origin}\n`)
  writeFileSync(join(dir, 'event.json'), JSON.stringify({ pull_request: { number: 1 } }))
})

afterAll(async () => {
  await new Promise((resolve) => { server.close(resolve) })
  rmSync(dir, { recursive: true, force: true })
})

describe('committed action bundle', () => {
  it('fails a minor bump that breaks a type built from the standard library', async () => {
    const { code, outputs } = await runBundle('1.0.0', '1.1.0')
    expect(outputs).toMatch(/actual-semver<<.*\nmajor\n/)
    expect(outputs).toMatch(/result<<.*\nfail\n/)
    expect(comments).toHaveLength(1)
    expect(comments[0]).toContain('demo-pkg')
    expect(code).toBe(1)
  }, 60_000)

  it('passes a minor bump that only adds an export', async () => {
    const { code, outputs } = await runBundle('1.1.0', '1.2.0')
    expect(outputs).toMatch(/actual-semver<<.*\nminor\n/)
    expect(outputs).toMatch(/result<<.*\npass\n/)
    expect(code).toBe(0)
  }, 60_000)
})
