import { isUtf8 } from 'node:buffer'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateRawSync } from 'node:zlib'

const root = fileURLToPath(new URL('.', import.meta.url))
const site = [
  'index.html', 'home.css', 'docs/reading-path.svg',
  'app/brand.js', 'app/wordmark.svg', 'app/favicon.svg',
  'app/index.html', 'app/weave.css', 'app/weave.js', 'app/markdown.js', 'app/graph.js'
]

// Each new source file needs a deliberate entry. Never walk the working tree.
const sources = [
  ...site,
  'docs/why-knot.svg', 'README.md', 'README.en.md', 'docs/发布.md', 'start.mjs', 'app/common.mjs', 'app/chatgpt.mjs', 'build-pages.mjs',
  '.gitignore', '.github/workflows/pages.yml',
  'docs/架构.md', 'docs/实验手册.md',
  'app/serve.mjs', 'app/providers.mjs', 'app/deepseek.mjs', 'app/document-text.swift',
  'app/research.mjs', 'app/files.mjs', 'app/webpages.mjs', 'app/robotics.json',
  'app/test-answer-links.mjs', 'app/test-chat.mjs', 'app/test-deepseek.mjs',
  'app/test-files.mjs', 'app/test-markdown.mjs', 'app/test-networks.mjs',
  'app/test-providers.mjs', 'app/test-reading-tones.mjs', 'app/test-webpages.mjs',
  'app/使用说明.md', 'app/desktop/icon.swift', 'app/desktop/Info.plist',
  'app/desktop/main.swift', 'app/desktop/build.command'
]

function readSource(name) {
  const parts = name.split('/')
  let path = root
  for (const [index, part] of parts.entries()) {
    if (!part || part === '.' || part === '..' || /[\\:]/.test(part)) {
      throw new Error('Invalid source path: ' + name)
    }
    path = join(path, part)
    const stat = lstatSync(path)
    const final = index === parts.length - 1
    if (stat.isSymbolicLink() || !(final ? stat.isFile() : stat.isDirectory())) {
      throw new Error('Refusing symlink or unexpected file type: ' + name)
    }
  }
  const data = readFileSync(path)
  if (!isUtf8(data) || data.includes(0)) throw new Error('Expected UTF-8 text: ' + name)
  // Catch common accidental pastes without logging the matching text.
  const sensitive = /\b(?:sk-|gh[pousr]_|github_pat_)[a-zA-Z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\beyJ[\w-]{20,}\.[\w-]{20,}\.[\w-]+|(?:\/(?:Users|home)\/|[A-Za-z]:\\Users\\)[^/\\\s]+[/\\]/
  if (sensitive.test(data.toString())) throw new Error('Review possible private content: ' + name)
  return data
}

// Small deterministic ZIP32 archive. Explicit UTF-8 flags preserve Chinese names
// across unzip tools. Only the desktop build script needs an executable bit.
function sourceZip(files) {
  const entries = [], directory = []
  let offset = 0
  for (const [name, data] of files) {
    const filename = Buffer.from('WhyKnot/' + name)
    const compressed = deflateRawSync(data, {level: 9})
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // ZIP 2.0
    local.writeUInt16LE(0x800, 6) // UTF-8
    local.writeUInt16LE(8, 8) // DEFLATE
    local.writeUInt16LE(0x21, 12) // 1980-01-01
    local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(filename.length, 26)
    entries.push(local, filename, compressed)

    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50, 0)
    record.writeUInt16LE(0x0314, 4) // UNIX, ZIP 2.0
    local.copy(record, 6, 4)
    const mode = name === 'app/desktop/build.command' ? 0o100755 : 0o100644
    record.writeUInt32LE(mode * 65536, 38)
    record.writeUInt32LE(offset, 42)
    directory.push(record, filename)
    offset += local.length + filename.length + compressed.length
  }
  const central = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.size, 8)
  end.writeUInt16LE(files.size, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...entries, central, end])
}

const files = new Map(sources.map(name => [name, readSource(name)]))
const output = join(root, 'dist')
const previous = lstatSync(output, {throwIfNoEntry: false})
if (previous && !previous.isDirectory()) throw new Error('Expected a real directory at dist/')
const stage = mkdtempSync(join(root, '.pages-'))
try {
  mkdirSync(join(stage, 'app'))
  mkdirSync(join(stage, 'docs'))
  for (const name of site) writeFileSync(join(stage, name), files.get(name))
  writeFileSync(join(stage, 'WhyKnot-source.zip'), sourceZip(files))
  // Replace the entire generated directory so stale artifacts cannot go live.
  if (previous) rmSync(output, {recursive: true})
  renameSync(stage, output)
  console.log('dist/ ready · %d site files · %d archived sources', site.length, files.size)
} finally {
  rmSync(stage, {recursive: true, force: true})
}
