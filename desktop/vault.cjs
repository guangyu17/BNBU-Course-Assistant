const { app, safeStorage } = require('electron')
const { readFileSync, writeFileSync, mkdirSync, unlinkSync, existsSync } = require('node:fs')
const path = require('node:path')

// Credentials are encrypted by the OS key store through Electron safeStorage
// (DPAPI on Windows, Keychain on macOS, libsecret on Linux). The ciphertext is bound to
// the current user account, so copying the file to another machine or profile yields nothing.
// Only the account name is stored in clear text; the password never leaves this module.

const file = () => path.join(app.getPath('userData'), 'credentials.bin')
const MAGIC = 'BNBU1'

function available() {
  try { return safeStorage.isEncryptionAvailable() } catch { return false }
}

function decode(raw) {
  const [magic, account] = raw.split('\n')
  if (magic !== MAGIC || !account) throw new Error('unsupported')
  const secret = Buffer.from(raw.slice(magic.length + account.length + 2), 'base64')
  return { account, secret: safeStorage.decryptString(secret) }
}

module.exports = {
  available,
  // Returns only the account name, so the UI can show who is saved without touching the password.
  peek() {
    try {
      if (!existsSync(file())) return null
      if (!available()) return { account: '', locked: true }
      return { account: decode(readFileSync(file(), 'utf8')).account, locked: false }
    } catch { return { account: '', locked: true } }
  },
  // Reveals the password for one sign-in attempt. Held in memory by the caller only.
  reveal() {
    if (!available()) throw new Error('凭据加密不可用')
    return decode(readFileSync(file(), 'utf8'))
  },
  save(account, secret) {
    if (!available()) throw new Error('本机未提供凭据加密，无法安全保存密码。')
    if (typeof account !== 'string' || !/^[A-Za-z0-9_.@-]{2,64}$/.test(account)) throw new Error('请输入有效的学号或账号。')
    if (typeof secret !== 'string' || secret.length < 1 || secret.length > 200) throw new Error('请输入密码。')
    mkdirSync(path.dirname(file()), { recursive: true })
    const body = safeStorage.encryptString(secret).toString('base64')
    writeFileSync(file(), `${MAGIC}\n${account}\n${body}`, { mode: 0o600 })
    return { account }
  },
  clear() {
    try { unlinkSync(file()) } catch { /* already gone */ }
    return null
  },
}
