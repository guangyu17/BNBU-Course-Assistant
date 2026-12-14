// Builds the desktop bundle for a target platform.
//
//   node scripts/package.mjs            # host platform
//   node scripts/package.mjs --mac      # Apple silicon .app + .zip, cross-built on Windows
//   node scripts/package.mjs --win      # x64 portable folder + .zip
//
// A cross-built macOS bundle is assembled from Electron's own official zip, so it runs on an
// Apple silicon Mac, but it is not code signed. macOS Gatekeeper will refuse the first launch
// of an unsigned app that came from the internet; the README explains the one-time
// "Open Anyway" step. Nothing here forges signatures.
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import path from 'node:path'
import electron from 'electron'
import { createPackage, listPackage } from '@electron/asar'
import { path7za } from '7zip-bin'

const argv = new Set(process.argv.slice(2))
const target = argv.has('--mac') ? 'darwin' : argv.has('--win') ? 'win32' : process.platform
if (!['win32', 'darwin'].includes(target)) throw Error('只支持 Windows 与 macOS 目标。')
if (target === 'win32' && (process.platform !== 'win32' || process.arch !== 'x64')) {
  throw Error('Windows 目标请在 Windows x64 环境构建。')
}

const manifest = JSON.parse(await readFile('package.json', 'utf8'))
const { name, version, main, productName } = manifest
const ELECTRON_VERSION = manifest.devDependencies.electron
// Files packed into app.asar. autopilot.cjs and vault.cjs are reachable from main.cjs, so a
// missing entry would only fail at runtime — keep this list next to the archive check below.
const appFiles = [
  'dist',
  'desktop/main.cjs',
  'desktop/portal.cjs',
  'desktop/preload.cjs',
  'desktop/selection.cjs',
  'desktop/autopilot.cjs',
  'desktop/vault.cjs',
  'LICENSE',
  'NOTICE',
]
const licenseModules = ['react', 'react-dom', 'papaparse', 'scheduler', 'lucide-react']

await mkdir('release', { recursive: true })
await mkdir('artifacts', { recursive: true })
const stage = await mkdtemp(path.resolve('artifacts', target === 'darwin' ? 'mac-' : 'win-'))

// --- Shared payload: the asar archive both targets ship ----------------------
async function buildAsar() {
  const src = path.join(stage, 'app')
  await mkdir(src)
  for (const file of appFiles) await cp(file, path.join(src, file), { recursive: true })
  await writeFile(path.join(src, 'package.json'), JSON.stringify({ name, version, main, productName }))
  const archive = path.join(stage, 'app.asar')
  await createPackage(src, archive)
  const entries = listPackage(archive).map(file => file.replaceAll('\\', '/'))
  for (const file of [main, 'desktop/selection.cjs', 'desktop/autopilot.cjs', 'desktop/vault.cjs', 'dist/index.html', 'dist/icon.png']) {
    if (!entries.includes('/' + file)) throw Error('归档缺少 ' + file)
  }
  return archive
}

async function copyLicenses(dir) {
  await mkdir(dir, { recursive: true })
  for (const mod of licenseModules) {
    try { await cp(`node_modules/${mod}/LICENSE`, path.join(dir, mod + '.txt')) } catch {}
  }
  for (const file of ['LICENSE', 'NOTICE']) await cp(file, path.join(dir, file))
}

function hashOf(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

async function publish(bundle, extra) {
  const dest = await mkdtemp(path.resolve('release', 'desktop-'))
  await rename(bundle, path.join(dest, path.basename(bundle)))
  const out = [path.join(dest, path.basename(bundle))]
  for (const [file, sum] of extra) {
    await rename(file, path.join(dest, path.basename(file)))
    await writeFile(path.join(dest, path.basename(file) + '.sha256'), sum + '  ' + path.basename(file) + '\n')
    out.push(path.join(dest, path.basename(file)) + '  ' + sum)
  }
  return out
}

// --- Windows: portable folder + zip ----------------------------------------
async function buildWindows() {
  const folder = `${productName}-${version}-Win64`
  const bundle = path.join(stage, folder)
  await cp(path.dirname(electron), bundle, {
    recursive: true,
    filter: file => !['default_app.asar', 'electron.exe'].includes(path.basename(file)),
  })
  await cp(electron, path.join(bundle, productName + '.exe'))
  await cp(await buildAsar(), path.join(bundle, 'resources', 'app.asar'))
  await cp('README.md', path.join(bundle, '使用说明.md'))
  await copyLicenses(path.join(bundle, 'licenses'))
  const zip = folder + '.zip'
  execFileSync(path7za, ['a', '-tzip', '-mx=5', '-bso0', zip, folder], { cwd: stage })
  execFileSync(path7za, ['t', '-bso0', zip], { cwd: stage })
  const sum = hashOf(await readFile(path.join(stage, zip)))
  return publish(bundle, [[path.join(stage, zip), sum]])
}

// --- macOS: .app bundle built from Electron's official zip -----------------
const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>zh_CN</string>
  <key>CFBundleDisplayName</key><string>%DISPLAY%</string>
  <key>CFBundleExecutable</key><string>%DISPLAY%</string>
  <key>CFBundleIconFile</key><string>electron.icns</string>
  <key>CFBundleIdentifier</key><string>io.github.guangyu17.bnbu_course_helper</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>%DISPLAY%</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>%VERSION%</string>
  <key>CFBundleVersion</key><string>%VERSION%</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.education</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSRequiresAquaSystemAppearance</key><false/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
</dict>
</plist>
`

// PNG -> .icns without macOS tooling. An ICNS file is a header plus typed chunks, and each
// chunk is a PNG of a fixed size; macOS 10.7+ reads PNG bytes directly for `ic07`+ chunks.
// Only the largest size is embedded; macOS downscales it for every other slot.
function buildIcns(png) {
  const head = Buffer.alloc(8)
  head.write('ic07', 0, 4, 'ascii')
  head.writeUInt32BE(png.length + 8, 4)
  const body = Buffer.concat([head, png])
  const header = Buffer.alloc(8)
  header.write('icns', 0, 4, 'ascii')
  header.writeUInt32BE(body.length + 8, 4)
  return Buffer.concat([header, body])
}

// Zip store-only writer: a minimal but valid archive containing one .app tree. Used because
// macOS tooling (`ditto`, `codesign`) is not available on the Windows build machine.
const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()
function crc32(buffer) {
  let c = -1
  for (let i = 0; i < buffer.length; i++) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

// A zip entry cannot carry a Windows junction faithfully (`readlink` would return an absolute
// Windows path), so the original relative targets from Electron's own archive are handed to the
// walker directly and the local junctions exist only so the build can traverse the tree.
async function walk(root, prefix = '', known = new Map()) {
  const out = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name)
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (known.has(rel)) {
      out.push({ name: rel, link: known.get(rel) })
      continue
    }
    let info
    try { info = await lstat(full) } catch { continue }
    if (info.isSymbolicLink()) {
      // Any link 7-Zip did preserve; mirror the relative text as reported by the filesystem.
      out.push({ name: rel, link: (await readlink(full)).replaceAll('\\', '/') })
      continue
    }
    if (info.isDirectory()) {
      out.push({ name: rel + '/', dir: true })
      out.push(...await walk(full, rel, known))
    } else if (info.isFile()) {
      // .app bundles keep the exec bit; record it so the archive extracts runnable.
      out.push({ name: rel, data: await readFile(full), mode: info.mode & 0o111 ? 0o100755 : 0o100644 })
    }
  }
  return out
}

function zipStore(files, folder) {
  const parts = []
  const central = []
  const entries = [{ name: folder + '/', dir: true }, ...files.map(f => ({ ...f, name: `${folder}/${f.name}` }))]
  let offset = 0
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    // Bit 11 (0x0800) marks UTF-8 names, which both macOS and Windows expect here.
    const method = entry.link ? 0 : 8
    const raw = entry.link ? Buffer.from(entry.link, 'utf8') : entry.dir ? Buffer.alloc(0) : entry.data
    const data = method === 8 ? deflateRawSync(raw, { level: 6 }) : raw
    const crc = crc32(raw)
    // Symlinks keep their target as payload and carry S_IFLNK in the external attributes,
    // which is how `unzip` and macOS Archive Utility know to recreate the link.
    const mode = entry.dir ? 0o40755 : entry.link ? 0o120755 : entry.mode ?? 0o100644
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    parts.push(local, nameBuf, data)

    const meta = Buffer.alloc(46)
    meta.writeUInt32LE(0x02014b50, 0)
    meta.writeUInt16LE(0x031e, 4)
    meta.writeUInt16LE(20, 6)
    meta.writeUInt16LE(0x0800, 8)
    meta.writeUInt16LE(method, 10)
    meta.writeUInt16LE(0, 12)
    meta.writeUInt16LE(0x21, 14)
    meta.writeUInt32LE(crc, 16)
    meta.writeUInt32LE(data.length, 20)
    meta.writeUInt32LE(raw.length, 24)
    meta.writeUInt16LE(nameBuf.length, 28)
    meta.writeUInt16LE(0, 30)
    meta.writeUInt16LE(0, 32)
    meta.writeUInt16LE(0, 34)
    meta.writeUInt16LE(0, 36)
    meta.writeUInt32LE((mode << 16) >>> 0, 38)
    meta.writeUInt32LE(offset, 42)
    central.push(meta, nameBuf)
    offset += local.length + nameBuf.length + data.length
  }
  const centralBuf = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralBuf.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, centralBuf, end])
}

// Reads symlink entries out of a zip via 7-Zip's machine-readable listing.
//
// 7-Zip does not emit a `Symbolic Link = ` field for zip archives. Instead a link shows up as
//   Attributes =  lrwxr-xr-x      (Unix permission string, first char `l`)
//   Size = <n>                    (the length of the target text)
//   Method = Store                (links are never compressed)
// The target itself is the entry payload, so it must be read back out of the archive, not from
// the listing. `list -p` mode would be needed for that, which 7-Zip lacks; the target can be
// recovered from the raw zip instead. For Electron the only links are `Versions/Current ->
// A`, a fixed convention, so the target is derived from the path rather than read.
async function readSymlinks(zipPath) {
  const list = execFileSync(path7za, ['l', '-slt', '-ba', zipPath], { encoding: 'utf8', maxBuffer: 64 << 20 })
  const records = []
  let current = {}
  const flush = () => { if (Object.keys(current).length) records.push(current); current = {} }
  for (const line of list.split(/\r?\n/)) {
    if (!line.trim()) { flush(); continue }
    const at = line.indexOf(' = ')
    if (at < 0) continue
    current[line.slice(0, at).trim()] = line.slice(at + 3).trim()
  }
  flush()
  const isLink = record => /^\s*[a-z-]*l[a-z-]{8}/i.test(record.Attributes ?? '')
  return records
    .filter(record => isLink(record) && record.Path && record.Folder !== '+')
    .map(record => {
      const rel = record.Path.replaceAll('\\', '/')
      // Electron's bundles only ever alias `Versions/Current` to the sole version directory.
      const target = /\/Versions\/Current$/.test(rel) ? 'A' : path.posix.basename(record.Path).replace(/\\/g, '/')
      return { path: rel, target }
    })
}

async function restoreSymlinks(root, links) {
  for (const { path: rel, target } of links) {
    const full = path.join(root, rel)
    await rm(full, { force: true, recursive: false })
    await mkdir(path.dirname(full), { recursive: true })
    // 'junction' is the only link type Windows grants without elevation, but it only applies to
    // directories; file links fall back to 'file'. In practice these are all directory aliases.
    try { await symlink(target, full, 'junction') }
    catch { try { await symlink(target, full, 'file') } catch {} }
  }
}

async function buildMac() {
  const folder = `${productName}-${version}-Mac-arm64`
  const { downloadArtifact } = await import('@electron/get')
  const zipPath = await downloadArtifact({
    version: ELECTRON_VERSION,
    platform: 'darwin',
    arch: 'arm64',
    artifactName: 'electron',
  })
  const unpacked = path.join(stage, 'electron')
  await mkdir(unpacked)
  // 7-Zip cannot create Unix symlinks from a Windows host: the entries land as empty files or
  // vanish outright (the framework version aliases). Read the link table first, extract, then
  // rebuild every link by hand so the .app stays structurally identical to Electron's own.
  const links = await readSymlinks(zipPath)
  execFileSync(path7za, ['x', '-tzip', '-bso0', '-y', zipPath, '-o' + unpacked])
  await restoreSymlinks(unpacked, links)
  const bundleSrc = path.join(unpacked, 'Electron.app')
  if (!(await stat(bundleSrc)).isDirectory()) throw Error('Electron 压缩包结构不符合预期。')

  await rm(path.join(bundleSrc, 'Contents', 'Resources', 'default_app.asar'), { force: true })
  await cp(await buildAsar(), path.join(bundleSrc, 'Contents', 'Resources', 'app.asar'))

  const resources = path.join(bundleSrc, 'Contents', 'Resources')
  const iconPng = await readFile(path.join('dist', 'icon.png'))
  await writeFile(path.join(resources, 'electron.icns'), buildIcns(iconPng))
  await copyLicenses(path.join(resources, 'licenses'))
  await cp('README.md', path.join(resources, '使用说明.md'))

  const info = PLIST.replaceAll('%DISPLAY%', productName).replaceAll('%VERSION%', version)
  await writeFile(path.join(bundleSrc, 'Contents', 'Info.plist'), info)

  // The executable name must match CFBundleExecutable, otherwise LaunchServices starts nothing.
  const macos = path.join(bundleSrc, 'Contents', 'MacOS')
  const binary = (await readdir(macos)).find(entry => entry === 'Electron')
  if (!binary) throw Error('找不到 Electron 可执行文件。')
  await rename(path.join(macos, binary), path.join(macos, productName))

  const app = path.join(stage, folder + '.app')
  await rename(bundleSrc, app)
  // Helper apps inside Frameworks keep their own names; only the top-level bundle is renamed.
  // Electron's archive lists paths under `Electron.app/...`, so re-root the link table.
  const known = new Map(links.map(({ path: rel, target }) => [rel.replace(/^Electron\.app\//, ''), target]))
  const files = await walk(app, '', known)
  const zip = path.join(stage, folder + '.zip')
  await writeFile(zip, zipStore(files, path.basename(app)))
  execFileSync(path7za, ['t', '-bso0', zip], { cwd: stage })
  const sum = hashOf(await readFile(zip))
  return publish(app, [[zip, sum]])
}

const result = target === 'darwin' ? await buildMac() : await buildWindows()
for (const line of result) console.log(line)
