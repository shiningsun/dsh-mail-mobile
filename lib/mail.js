import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import nodemailer from 'nodemailer'

const quiet = { debug() {}, info() {}, warn() {}, error() {} }

export function friendly(err) {
  const msg = String(err?.responseText || err?.message || err)
  if (/AUTHENTICATIONFAILED|Invalid credentials|auth.*fail|535|LOGIN failed/i.test(msg + ' ' + (err?.response || ''))) {
    return 'Login rejected. QQ/163 need an authorization code and Gmail an app password, not your normal password.'
  }
  if (/ENOTFOUND|EAI_AGAIN/.test(msg + (err?.code || ''))) return 'Cannot reach the mail server. Check the network and server name.'
  if (/ETIMEDOUT|timed out/i.test(msg + (err?.code || ''))) return 'The mail server timed out.'
  return msg.split('\n')[0].slice(0, 300)
}

function client(acc) {
  return new ImapFlow({
    host: acc.imap.host, port: acc.imap.port, secure: acc.imap.secure !== false,
    auth: { user: acc.email, pass: acc.password },
    logger: quiet, socketTimeout: 45000, greetingTimeout: 20000, connectionTimeout: 20000,
  })
}

async function withImap(acc, fn) {
  const c = client(acc)
  c.on('error', () => {})
  await c.connect()
  try { return await fn(c) } finally { try { await c.logout() } catch { c.close() } }
}

function addr(list) {
  return (list || []).map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)).filter(Boolean).join(', ')
}

export async function testAccount(acc, onStep = () => {}) {
  onStep('imap')
  try { await withImap(acc, async () => {}) } catch (e) { e.step = 'IMAP (' + acc.imap.host + ':' + acc.imap.port + ')'; throw e }
  onStep('smtp')
  const t = transport(acc)
  try { await t.verify() } catch (e) { e.step = 'SMTP (' + acc.smtp.host + ':' + acc.smtp.port + ')'; throw e } finally { t.close() }
}

export async function listMessages(acc, { folder = 'INBOX', limit = 25, unseenOnly = false, query = '' } = {}) {
  return withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(folder)
    try {
      const total = c.mailbox.exists
      if (!total) return { total: 0, messages: [] }
      let range, opts
      if (unseenOnly || query) {
        const criteria = {}
        if (unseenOnly) criteria.seen = false
        if (query) criteria.or = [{ subject: query }, { from: query }]
        const uids = (await c.search(criteria, { uid: true })) || []
        if (!uids.length) return { total, messages: [] }
        range = uids.slice(-limit).join(',')
        opts = { uid: true }
      } else {
        range = `${Math.max(1, total - limit + 1)}:*`
        opts = {}
      }
      const messages = []
      for await (const m of c.fetch(range, { uid: true, envelope: true, flags: true, internalDate: true }, opts)) {
        const from = m.envelope?.from?.[0]
        messages.push({
          uid: m.uid,
          subject: m.envelope?.subject || '(no subject)',
          from: from ? (from.name || from.address || '') : '',
          fromAddress: from?.address || '',
          date: (m.envelope?.date || m.internalDate || new Date()).toISOString(),
          seen: m.flags?.has('\\Seen') ?? false,
        })
      }
      messages.sort((a, b) => b.uid - a.uid)
      return { total, messages }
    } finally { lock.release() }
  })
}

export async function getMessage(acc, folder, uid, { markSeen = true } = {}) {
  return withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(folder)
    try {
      const m = await c.fetchOne(String(uid), { source: true }, { uid: true })
      if (!m) throw new Error('Message not found.')
      const p = await simpleParser(m.source)
      if (markSeen) await c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true })
      return {
        uid, subject: p.subject || '(no subject)', from: addr(p.from?.value), fromAddress: p.from?.value?.[0]?.address || '',
        replyTo: p.replyTo?.value?.[0]?.address || '', to: addr(p.to?.value), cc: addr(p.cc?.value),
        date: (p.date || new Date()).toISOString(), text: (p.text || '').trim(),
        messageId: p.messageId || '', references: [].concat(p.references || []),
        attachments: (p.attachments || []).map((a) => ({ name: a.filename || 'attachment', size: a.size })),
      }
    } finally { lock.release() }
  })
}

export async function setSeen(acc, folder, uid, seen) {
  return withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(folder)
    try { await (seen ? c.messageFlagsAdd : c.messageFlagsRemove).call(c, String(uid), ['\\Seen'], { uid: true }) } finally { lock.release() }
  })
}

export async function deleteMessage(acc, folder, uid) {
  return withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(folder)
    try {
      const boxes = await c.list()
      const trash = boxes.find((b) => b.specialUse === '\\Trash')
      if (trash && trash.path !== folder) await c.messageMove(String(uid), trash.path, { uid: true })
      else await c.messageDelete(String(uid), { uid: true })
    } finally { lock.release() }
  })
}

function transport(acc) {
  return nodemailer.createTransport({
    host: acc.smtp.host, port: acc.smtp.port, secure: acc.smtp.secure === true,
    requireTLS: acc.smtp.secure !== true, auth: { user: acc.email, pass: acc.password },
    connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 45000,
  })
}

export async function sendMessage(acc, { to, cc, subject, text, inReplyTo, references, attachments }) {
  const t = transport(acc)
  try {
    return await t.sendMail({
      from: acc.name && acc.name !== acc.email.split('@')[0] ? `${acc.name} <${acc.email}>` : acc.email,
      to, cc: cc || undefined, subject, text, inReplyTo, references,
      attachments: (attachments || []).map((p) => ({ path: p, filename: p.split(/[\\/]/).pop() })),
    })
  } finally { t.close() }
}
