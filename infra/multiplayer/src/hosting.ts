import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chapterCatalogue, findChapter } from '../../../src/chapters/registry'
import { hostingConfiguration } from './hostingConfig'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const dist = join(root, 'dist')
const action = process.argv[2]
if (action !== 'check' && action !== 'manifest' && action !== 'notices') throw new Error('Choose check, manifest or notices.')

const browserPackages = ['react', 'react-dom', 'scheduler', 'phaser', 'eventemitter3', 'lucide-react',
  '@fontsource/outfit', '@fontsource/press-start-2p']

function writeNotices() {
  const license = (directory: string) => {
    const files = readdirSync(directory).filter(file => /^(licen[cs]e|notice|copying)(?:\.(txt|md))?$/i.test(file))
    if (!files.some(file => /^licen[cs]e|^copying/i.test(file))) throw new Error('Missing bundled dependency license.')
    return files.sort().map(file => readFileSync(join(directory, file), 'utf8').trim()).join('\n\n')
  }
  const packages = browserPackages.map(name => {
    const directory = join(root, 'node_modules', name)
    const { version } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
    return `${name} ${version}\n\n${license(directory)}`
  })
  const feather = readFileSync(fileURLToPath(new URL('../notices/feather-MIT.txt', import.meta.url)), 'utf8').trim()
  const project = readFileSync(join(root, 'LICENSE'), 'utf8').trim()
  writeFileSync(join(dist, 'THIRD-PARTY-NOTICES.txt'),
    [`ShieldQuest project terms\n\n${project}`, ...packages, `Feather portions of Lucide\n\n${feather}`]
      .join('\n\n--------------------\n\n')
      .concat('\n'))
}

if (action === 'notices') writeNotices()
else {
  if (['.env', '.env.local', '.env.production', '.env.production.local'].some(file => existsSync(join(root, file))))
    throw new Error('Set hosted settings through the branch environment. Remove local Vite env files from this checkout.')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const release = hostingConfiguration(process.env, { commit: git('rev-parse', 'HEAD'), dirty: !!git('status', '--porcelain') })
  const pinnedNode = readFileSync(join(root, '.nvmrc'), 'utf8').trim()
  if (process.versions.node !== pinnedNode) throw new Error('Use the Node.js version pinned in .nvmrc for hosted builds.')
  if (action === 'manifest') {
    const scripts = readdirSync(join(dist, 'assets')).filter(name => name.endsWith('.js'))
    if (!scripts.some(name => readFileSync(join(dist, 'assets', name), 'utf8').includes(release.endpoint)))
      throw new Error('The public build does not contain the verified staging or production endpoint.')
    const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    writeNotices()
    const chapters = chapterCatalogue.flatMap(item => {
      const chapter = findChapter(item.id)
      return chapter ? [{ id: chapter.id, revision: chapter.multiplayer.contentRevision }] : []
    })
    const checksums: Record<string, string> = {}
    for (const entry of files) {
      const path = join(entry.parentPath, entry.name)
      const asset = path.slice(dist.length + 1).replaceAll('\\', '/')
      if (asset !== 'release.json' && asset !== 'THIRD-PARTY-NOTICES.txt')
        checksums[asset] = createHash('sha256').update(readFileSync(path)).digest('hex')
    }
    const notices = 'THIRD-PARTY-NOTICES.txt'
    checksums[notices] = createHash('sha256').update(readFileSync(join(dist, notices))).digest('hex')
    writeFileSync(join(dist, 'release.json'), JSON.stringify({ ...release, node: pinnedNode, chapters, sha256: checksums }, null, 2) + '\n')
  }
}
