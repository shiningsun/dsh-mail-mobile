import { statSync } from 'node:fs'
import { isAbsolute, basename } from 'node:path'
import { randomBytes } from 'node:crypto'

import { MAX_ATTACH_BYTES } from './store.js'
const BODY_MAX = 20000

const OFF = (what) => ({
  status: 'disabled',
  message: `Not allowed: ${what}. User can enable it in Mail → AI access.`,
})
const text = (_args, v) => [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }]
const output = { schema: { type: 'object' }, render: text }

// The model-facing tools. Each call re-reads the permissions, so switching one off takes effect at once.
// Passwords never leave this plugin: accounts are described by id, name and address only.
export function buildTools({ getData, getDrafts, setDrafts, api, onChange = () => {} }) {
  const perm = () => getData().permissions
  const accountOf = (id) => {
    const d = getData()
    const acc = id ? d.accounts.find((a) => a.id === id || a.email === id) : (d.accounts.find((a) => a.id === d.active) || d.accounts[0])
    if (!acc) throw new Error(id ? `No account "${id}". Use mail_read list_accounts.` : 'No mail account is set up on the phone yet.')
    return acc
  }
  const safe = (fn) => async (args) => {
    try { return await fn(args || {}) } catch (e) { return { status: 'error', message: api.friendly ? api.friendly(e) : String(e.message || e) } }
  }
  const lim = (v, d = 20) => Math.max(1, Math.min(50, Number(v) || d))

  function checkAttachments(paths, { enforce = true } = {}) {
    if (!paths?.length) return []
    if (enforce && !perm().attach) throw Object.assign(new Error('attach'), { disabled: true })
    let total = 0
    for (const p of paths) {
      if (typeof p !== 'string' || !isAbsolute(p)) throw new Error(`Attachment path must be absolute: ${p}`)
      let st
      try { st = statSync(p) } catch (e) {
        if (e.code === 'EACCES' || e.code === 'EPERM') throw new Error(`No permission to read ${p}. The user must allow "All files access" for DSH in Android settings, or the file must be in the app's own storage.`)
        throw new Error(`Attachment not found: ${p}`)
      }
      if (!st.isFile()) throw new Error(`Attachment is not a file: ${p}`)
      total += st.size
    }
    if (total > MAX_ATTACH_BYTES) throw new Error('Attachments are larger than 20 MB in total.')
    return paths
  }

  const F = {
    accountId: { type: 'string' },
    to: { type: 'string' },
    cc: { type: 'string' },
    subject: { type: 'string' },
    body: { type: 'string' },
    attachments: { type: 'array', items: { type: 'string' }, description: 'absolute file paths' },
  }

  const read = {
    name: 'mail_read',
    description: 'Read mail: list_accounts, list_messages, get_message, search (sender/subject text, unread).',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['list_accounts', 'list_messages', 'get_message', 'search'] },
      accountId: F.accountId, folder: { type: 'string' }, limit: { type: 'integer' }, uid: { type: 'integer' },
      query: { type: 'string' }, unreadOnly: { type: 'boolean' },
    }, required: ['action'] },
    output,
    execute: safe(async (a) => {
      if (a.action === 'search') {
        if (!perm().query) return OFF('search mail')
        const acc = accountOf(a.accountId)
        const r = await api.listMessages(acc, { folder: a.folder || 'INBOX', limit: lim(a.limit), query: a.query || '', unseenOnly: a.unreadOnly === true })
        return { status: 'ok', account: acc.email, matches: r.messages.map(({ uid, subject, from, fromAddress, date, seen }) => ({ uid, subject, from, fromAddress, date, unread: !seen })) }
      }
      if (!perm().read) return OFF('read mail')
      if (a.action === 'list_accounts') {
        const d = getData()
        return { status: 'ok', accounts: d.accounts.map((x) => ({ id: x.id, name: x.name, email: x.email, active: x.id === d.active })) }
      }
      const acc = accountOf(a.accountId)
      if (a.action === 'list_messages') {
        const r = await api.listMessages(acc, { folder: a.folder || 'INBOX', limit: lim(a.limit) })
        return { status: 'ok', account: acc.email, total: r.total, messages: r.messages.map(({ uid, subject, from, fromAddress, date, seen }) => ({ uid, subject, from, fromAddress, date, unread: !seen })) }
      }
      if (a.action === 'get_message') {
        if (!a.uid) return { status: 'error', message: 'uid is required for get_message.' }
        const m = await api.getMessage(acc, a.folder || 'INBOX', Number(a.uid), { markSeen: false })
        return { status: 'ok', message: { ...m, text: m.text.length > BODY_MAX ? m.text.slice(0, BODY_MAX) + '\n[truncated]' : m.text } }
      }
      return { status: 'error', message: 'Unknown action: ' + a.action }
    }),
  }

  const newDraft = (a, extra = {}) => ({
    id: 'draft-' + randomBytes(4).toString('hex'), accountId: accountOf(a.accountId).id,
    to: a.to || '', cc: a.cc || '', subject: a.subject || '', text: a.body || '',
    attachments: a.attachments || [], inReplyTo: '', references: [], source: 'assistant', pendingSend: false, createdAt: new Date().toISOString(), ...extra,
  })

  const draft = {
    name: 'mail_draft',
    description: 'Save a draft for the user to review (not sent): create, list, delete.',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['create', 'list', 'delete'] },
      ...F, draftId: { type: 'string' },
    }, required: ['action'] },
    output,
    execute: safe(async (a) => {
      if (!perm().draft) return OFF('write drafts')
      if (a.action === 'list') return { status: 'ok', drafts: getDrafts().map(({ id, to, subject, source, pendingSend, attachments }) => ({ id, to, subject, source, waitingForUserToSend: pendingSend, attachments: attachments.map((p) => basename(p)) })) }
      if (a.action === 'delete') {
        const before = getDrafts().length
        setDrafts(getDrafts().filter((d) => d.id !== a.draftId)); onChange()
        return getDrafts().length < before ? { status: 'ok' } : { status: 'error', message: 'No such draft.' }
      }
      if (a.action !== 'create') return { status: 'error', message: 'Unknown action: ' + a.action }
      if (!a.to && !a.subject && !a.body) return { status: 'error', message: 'Give at least to, subject or body.' }
      try { checkAttachments(a.attachments) } catch (e) { if (e.disabled) return OFF('attach files'); throw e }
      const d = newDraft(a); setDrafts([d, ...getDrafts()]); onChange()
      return { status: 'ok', draftId: d.id, message: 'Draft saved. The user can review and send it in Mail → Drafts.' }
    }),
  }

  const send = {
    name: 'mail_send',
    description: 'Send mail, from draftId or to/subject/body. May be queued for user approval.',
    parameters: { type: 'object', properties: { draftId: { type: 'string' }, ...F } },
    output,
    execute: safe(async (a) => {
      const mode = perm().send
      if (mode === 'off') return OFF('send mail')
      let d = a.draftId ? getDrafts().find((x) => x.id === a.draftId) : null
      if (a.draftId && !d) return { status: 'error', message: 'No such draft.' }
      if (!d) {
        if (!a.to) return { status: 'error', message: 'to is required.' }
        d = newDraft(a)
      }
      // Files the user attached themselves to their own draft need no assistant permission; anything else does.
      try { checkAttachments(d.attachments, { enforce: !(a.draftId && d.source === 'user') }) } catch (e) { if (e.disabled) return OFF('attach files'); throw e }
      if (!String(d.to).trim()) return { status: 'error', message: 'The draft has no recipient.' }
      if (mode === 'ask') {
        d = { ...d, pendingSend: true }
        setDrafts([d, ...getDrafts().filter((x) => x.id !== d.id)]); onChange()
        return { status: 'queued', draftId: d.id, message: 'Queued: the user must open Mail → Drafts and tap Send. Nothing has been sent yet.' }
      }
      const acc = accountOf(d.accountId)
      await api.sendMessage(acc, { to: d.to, cc: d.cc, subject: d.subject, text: d.text, inReplyTo: d.inReplyTo || undefined, references: d.references?.length ? d.references : undefined, attachments: d.attachments })
      if (a.draftId) { setDrafts(getDrafts().filter((x) => x.id !== d.id)); onChange() }
      return { status: 'sent', from: acc.email, to: d.to, subject: d.subject, attachments: (d.attachments || []).map((p) => basename(p)) }
    }),
  }

  return [read, draft, send]
}
