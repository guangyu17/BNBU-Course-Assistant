import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { Resvg } from '@resvg/resvg-js'
import { createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, resolve, relative } from 'node:path'
import { schoolPage, interpret } from '../desktop/selection.cjs'
import { readTimetablePage } from '../desktop/timetable.cjs'
import { inSchoolPage } from './school.mjs'
import { copyLicenses } from '../scripts/licenses.mjs'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const win = process.platform === 'win32'
const exe = name => name + (win ? '.exe' : '')
const local = name => resolve('../.tools', name)
const jdk = existsSync(local('jdk/bin')) ? local('jdk') : process.env.JAVA_HOME
const sdk = existsSync(local('android-sdk/platforms/android-35')) ? local('android-sdk') : process.env.ANDROID_HOME
if (!jdk || !sdk) throw new Error('请指定 JAVA_HOME 和 ANDROID_HOME。')
const tools = join(sdk, 'build-tools', '35.0.0')
const android = relative('.', join(sdk, 'platforms', 'android-35', 'android.jar'))
const qa = process.argv.includes('--qa')
const out = qa ? 'build/qa' : 'build/apk'
const release = qa ? '.qa' : 'release'
const manifest = readFileSync('AndroidManifest.xml', 'utf8')
const version = manifest.match(/android:versionName="([^"]+)"/)[1]
const apk = qa ? '.qa/offline.apk' : 'release/BNBU_Course_Helper-' + version + '-Android.apk'
const dir = path => { mkdirSync(path, {recursive:true}); return path }
function run(program, ...args) {
  const proc = spawnSync(program, args, { windowsHide:true, stdio:'inherit' })
  if (proc.error) throw proc.error
  if (proc.status !== 0) throw new Error(program + ' 失败，退出码 ' + proc.status)
}
const java = (cmd, ...args) => run(join(jdk, 'bin', exe(cmd)), ...args)
const tool = (cmd, ...args) => run(join(tools, exe(cmd)), ...args)
const sign = (...args) => java('java', '-jar', join(tools, 'lib', 'apksigner.jar'), ...args)

run(process.execPath, '../node_modules/typescript/bin/tsc', '-p', 'tsconfig.json')
rmSync(out, { recursive:true, force:true })
dir(release)
const assets = dir(out + '/assets')
await copyLicenses(assets + '/licenses')
await build({
  root: resolve('ui'), configFile:false, publicDir:false, base:'./',
  cacheDir:resolve('build/vite'),
  plugins:[react(), {
    name:'android-copy', enforce:'pre',
    transform(code, id) {
      if (qa && id.endsWith('/ui/main.tsx')) return code + "\nimport '../test/smoke.mjs'\n"
      if (id.endsWith('/src/School.tsx')) return code.replaceAll('左侧', '学校网页')
        .replace('不代表已选上。', '请以学校已选清单为准。')
      if (id.endsWith('/src/Automation.tsx')) return code.replace('请保持软件运行，可以最小化。','提醒期间请保持应用在前台。')
    },
  }],
  build:{ target:'chrome105', outDir:resolve(assets, 'ui'), emptyOutDir:true },
})
copyFileSync('../public/book.svg', assets + '/ui/book.svg')
writeFileSync(assets + '/timetable.js', '(' + readTimetablePage.toString() + ')')
writeFileSync(assets + '/school.js', '(' + inSchoolPage.toString() + ').bind(null,' + schoolPage.toString() + ',' + interpret.toString() + ')')
const svg = readFileSync('../public/book.svg')
for (const [density, value] of Object.entries({mdpi:48, hdpi:72, xhdpi:96, xxhdpi:144, xxxhdpi:192})) {
  const mipmap = dir(out + '/res/mipmap-' + density)
  writeFileSync(mipmap + '/ic_launcher.png', new Resvg(svg, {fitTo:{mode:'width',value}}).render().asPng())
}
const input = out + '/AndroidManifest.xml'
writeFileSync(input, qa ? manifest.replace('package="cn.bnbuhelper.mobile"', 'package="cn.bnbuhelper.mobile.qa"')
  .replace('android:label="BNBU 选课助手"', 'android:label="BNBU 离线测试"') : manifest)
tool('aapt2', 'compile', '--dir', 'res', '-o', out + '/styles.zip')
tool('aapt2', 'compile', '--dir', out + '/res', '-o', out + '/icons.zip')
tool('aapt2', 'link', '-I', android, '--manifest', input, '-o', out + '/app.apk',
  out + '/styles.zip', out + '/icons.zip')
const classes = dir(out + '/classes')
const sources = readdirSync('java').filter(f=>f.endsWith('.java')).map(f=>'java/'+f)
if (qa) {
  sources.push('test/SchoolClient.java')
  copyFileSync('test/portal.html', assets + '/portal.html')
} else sources.push('production/SchoolClient.java')
java('javac', '-J-Duser.language=en', '-encoding', 'UTF-8', '--release', '8', '-Xlint:-options', '-classpath', android, '-d', classes, ...sources)
java('jar', 'cf', out + '/classes.jar', '-C', classes, '.')
java('java', '-cp', join(tools, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--release',
  '--min-api', '26', '--lib', android, '--output', out, out + '/classes.jar')
// Package nested web assets with the JDK: aapt2 -A on Windows emits backslashes in their ZIP paths.
java('jar', 'uf', out + '/app.apk', '-C', out, 'classes.dex', '-C', out, 'assets')
tool('zipalign', '-f', '4', out + '/app.apk', out + '/aligned.apk')

const keyDir = dir(qa ? '.qa/keys' : '.signing')
const key = keyDir + '/bnbu.p12'
const pass = keyDir + '/password'
if (!existsSync(key)) {
  writeFileSync(pass, randomBytes(32).toString('hex'), {mode:0o600})
  java('keytool', '-genkeypair', '-alias', 'bnbu', '-keystore', key, '-storetype', 'PKCS12',
    '-storepass:file', pass, '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10000',
    '-dname', 'CN=BNBU Course Helper Android' + (qa ? ' Test' : ''))
}
sign('sign', '--ks', key, '--ks-pass', 'file:' + pass, '--v4-signing-enabled', 'false',
  '--out', apk, out + '/aligned.apk')
tool('zipalign', '-c', '4', apk)
sign('verify', '--verbose', '--print-certs', apk)
const hash = createHash('sha256').update(readFileSync(apk)).digest('hex')
writeFileSync(apk + '.sha256', hash + '  ' + apk.split('/').pop() + '\n')
console.log(resolve(apk), hash)
