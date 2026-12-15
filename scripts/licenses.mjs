import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

// Use the same license texts for desktop bundles and Android assets.
export async function copyLicenses(dir) {
  await mkdir(dir, {recursive:true})
  for (const file of ['LICENSE', 'NOTICE']) {
    await copyFile(new URL('../' + file, import.meta.url), join(dir, file))
  }
  for (const mod of ['react', 'react-dom', 'papaparse', 'scheduler', 'lucide-react']) {
    await copyFile(new URL('../node_modules/' + mod + '/LICENSE', import.meta.url), join(dir, mod + '.txt'))
  }
}
