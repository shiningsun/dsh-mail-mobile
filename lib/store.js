import { mkdirSync, readFileSync, writeFileSync, renameSync, chmodSync, copyFileSync, statSync, readdirSync, rmSync } from 'node:fs'
import { join, basename, sep } from 'node:path'
import { homedir } from 'node:os'
import { randomBytes } from 'node:crypto'

export const PRESETS = {
  gmail: { label: 'Gmail', imap: { host: 'imap.gmail.com', port: 993, secure: true }, smtp: { host: 'smtp.gmail.com', port: 465, secure: true } },
  qq: { label: 'QQ', imap: { host: 'imap.qq.com', port: 993, secure: true }, smtp: { host: 'smtp.qq.com', port: 465, secure: true } },
  '163': { label: '163', imap: { host: 'imap.163.com', port: 993, secure: true }, smtp: { host: 'smtp.163.com', port: 465, secure: true } },
  outlook: { label: 'Outlook', imap: { host: 'outlook.office365.com', port: 993, secure: true }, smtp: { host: 'smtp.office365.com', port: 587, secure: false } },
  icloud: { label: 'iCloud', imap: { host: 'imap.mail.me.com', port: 993, secure: true }, smtp: { host: 'smtp.mail.me.com', port: 587, secure: false } },
  custom: { label: 'Custom', imap: { host: '', port: 993, secure: true }, smtp: { host: '', port: 465, secure: true } },
}

export function dataDir() {
  const base = process.env.DSH_MAIL_MOBILE_DIR || join(process.env.DSH_HOME || homedir(), 'dsh-mail-mobile')
  mkdirSync(base, { recursive: true })
  return base
}

// Agent permissions. Everything starts off; send is off | ask (queue for the user) | allow.
export const DEFAULT_PERMS = { read: false, query: false, draft: false, attach: false, send: 'off' }

const EMPTY = () => ({ accounts: [], active: null, permissions: { ...DEFAULT_PERMS } })

function perms(p) {
  const out = { ...DEFAULT_PERMS }
  for (const k of ['read', 'query', 'draft', 'attach']) out[k] = p?.[k] === true
  out.send = ['off', 'ask', 'allow'].includes(p?.send) ? p.send : 'off'
  return out
}

export function load(dir = dataDir()) {
  try {
    const data = JSON.parse(readFileSync(join(dir, 'accounts.json'), 'utf8'))
    return { accounts: Array.isArray(data.accounts) ? data.accounts : [], active: data.active ?? null, permissions: perms(data.permissions) }
  } catch {
    return EMPTY()
  }
}

// Atomic write, owner-only: this file holds app passwords. It lives in the app's private storage.
export function save(data, dir = dataDir()) {
  writeAtomic(join(dir, 'accounts.json'), { accounts: data.accounts, active: data.active, permissions: perms(data.permissions) })
}

export function loadDrafts(dir = dataDir()) {
  try {
    const d = JSON.parse(readFileSync(join(dir, 'drafts.json'), 'utf8'))
    return Array.isArray(d) ? d : []
  } catch { return [] }
}

export function saveDrafts(list, dir = dataDir()) { writeAtomic(join(dir, 'drafts.json'), list) }

function writeAtomic(file, value) {
  const tmp = file + '.' + randomBytes(4).toString('hex') + '.tmp'
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 })
  renameSync(tmp, file)
  try { chmodSync(file, 0o600) } catch { /* not supported on every filesystem */ }
}

export function buildAccount({ preset, email, password, name, imap, smtp }) {
  const p = PRESETS[preset] || PRESETS.custom
  const addr = String(email || '').trim()
  if (!/^[^\s@]+@[^\s@]+$/.test(addr)) throw new Error('Enter a valid email address.')
  if (!password) throw new Error('Enter the app password / authorization code.')
  const acc = {
    id: 'acct-' + randomBytes(4).toString('hex'),
    name: String(name || '').trim() || addr.split('@')[0],
    email: addr,
    password: String(password),
    imap: { ...p.imap, ...(imap || {}) },
    smtp: { ...p.smtp, ...(smtp || {}) },
  }
  acc.imap.port = Number(acc.imap.port) || 993
  acc.smtp.port = Number(acc.smtp.port) || 465
  if (!acc.imap.host || !acc.smtp.host) throw new Error('IMAP and SMTP server are required.')
  return acc
}

// Files the user attaches from the picker. The app deletes its own copies after 24 h, so each pick is copied into the
// plugin's own folder and lives as long as a draft (or the open compose screen) refers to it.
export const MAX_ATTACH_BYTES = 20 * 1024 * 1024

export function adoptFile(src, dir = dataDir()) {
  const size = statSync(src).size
  const name = basename(src).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || 'file'
  const folder = join(dir, 'attachments', randomBytes(4).toString('hex'))
  mkdirSync(folder, { recursive: true })
  const dest = join(folder, name)
  copyFileSync(src, dest)
  return { path: dest, size }
}

export function gcAttachments(referenced, dir = dataDir()) {
  const root = join(dir, 'attachments')
  let names
  try { names = readdirSync(root) } catch { return }
  for (const n of names) {
    const folder = join(root, n) + sep
    if (!referenced.some((p) => p.startsWith(folder))) { try { rmSync(join(root, n), { recursive: true, force: true }) } catch { /* ignore */ } }
  }
}
