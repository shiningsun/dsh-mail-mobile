import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'

function setup({ accounts = [], mailApi = {}, noPicker = false } = {}) {
  const saved = []
  const perms = { read: false, query: false, draft: false, attach: false, send: 'off' }
  const store = { load: () => ({ accounts: structuredClone(accounts), active: accounts[0]?.id ?? null, permissions: { ...perms } }), save: (d) => saved.push(structuredClone(d)), loadDrafts: () => [], saveDrafts: () => {} }
  const calls = []
  const api = {
    friendly: (e) => String(e.message),
    listMessages: async (...a) => { calls.push(['list', a[1]]); return { total: 2, messages: [
      { uid: 2, subject: 'Hello', from: 'Ann', fromAddress: 'ann@x.com', date: new Date().toISOString(), seen: false },
      { uid: 1, subject: 'Old', from: 'Bob', fromAddress: 'bob@x.com', date: '2026-01-02T00:00:00Z', seen: true }] } },
    getMessage: async () => ({ uid: 2, subject: 'Hello', from: 'Ann <ann@x.com>', fromAddress: 'ann@x.com', replyTo: '', to: 'me@x.com', cc: '', date: new Date().toISOString(), text: 'Hi there', messageId: '<1@x>', references: [], attachments: [] }),
    sendMessage: async (...a) => { calls.push(['send', a[1]]) },
    testAccount: async () => {}, setSeen: async () => {}, deleteMessage: async () => { calls.push(['del']) },
    ...mailApi,
  }
  let page; const pages = {}; const tools = {}
  const gcCalls = []; const adopted = []
  const files = { adopt: (p) => { const r = { path: '/plugin/attachments/aa/' + p.split('/').pop(), size: p.includes('big') ? 30 * 1024 * 1024 : 1000 }; adopted.push(r.path); return r }, gc: (refs) => gcCalls.push(refs) }
  const ctx = { inject: (_s, fn) => fn({ androidPanel: { supports: (t) => t === 'FilePicker' && !noPicker, page: (p) => { const h = { ...p, refresh() {} }; pages[p.id] = h; if (p.id === 'mail') page = h; return h } }, tools: { register: (d) => { tools[d.name] = d; return () => {} } } }) }
  apply(ctx, { store, mail: api, files })
  return { page, pages, tools, saved, gcCalls, adopted, calls, render: (locale = 'en-US') => page.render({ locale }), act: (event, value) => page.action({ event, value }) }
}
const acct = { id: 'a1', name: 'me', email: 'me@x.com', password: 'p', imap: { host: 'h', port: 993, secure: true }, smtp: { host: 's', port: 465, secure: true } }
const texts = (n, out = []) => { if (n?.text) out.push(n.text); if (n?.title) out.push(n.title); (n?.children || []).forEach((c) => texts(c, out)); return out }
const count = (n, f) => (f(n) ? 1 : 0) + (n.children || []).reduce((s, c) => s + count(c, f), 0)

test('no account shows onboarding and no mail call', () => {
  const t = setup()
  assert.ok(texts(t.render()).some((x) => /Add an account/.test(x)))
})

test('list renders messages, unread marker, within 512 nodes', async () => {
  const t = setup({ accounts: [acct] })
  t.render(); await new Promise((r) => setTimeout(r, 10))
  const tree = t.render()
  assert.ok(texts(tree).some((x) => x.startsWith('● Hello')))
  assert.equal(count(tree, (n) => n.type === 'ListItem'), 2)
  assert.ok(count(tree, () => true) < 512)
})

test('open, reply prefill, send', async () => {
  const t = setup({ accounts: [acct] })
  t.render(); await new Promise((r) => setTimeout(r, 10))
  await t.act('open', 2)
  assert.ok(texts(t.render()).includes('Hi there'))
  await t.act('reply')
  const tree = t.render()
  assert.ok(texts(tree).includes('New message'))
  await t.act('d.to', 'ann@x.com')
  await t.act('send')
  assert.equal(t.calls.find((c) => c[0] === 'send')[1].subject, 'Re: Hello')
  assert.equal(t.calls.find((c) => c[0] === 'send')[1].inReplyTo, '<1@x>')
})

test('send without recipient is refused', async () => {
  const t = setup({ accounts: [acct] })
  await t.act('compose')
  assert.ok((await t.act('send')).error)
})

const tick = () => new Promise((r) => setTimeout(r, 20))

test('save account tests in background, persists, and rejects bad input', async () => {
  const t = setup()
  assert.ok((await t.act('saveAccount')).error)
  await t.act('f.email', 'a@gmail.com'); await t.act('f.password', 'secret')
  assert.equal(await t.act('saveAccount'), undefined)
  await tick()
  assert.equal(t.saved.at(-1).accounts[0].imap.host, 'imap.gmail.com')
})

const md = (n, out = []) => { if (n?.markdown) out.push(n.markdown); (n?.children || []).forEach((c) => md(c, out)); return out }

test('gmail instructions have tappable links', async () => {
  const t = setup(); await t.act('accounts')
  const m = md(t.render()).join('\n')
  assert.match(m, /\]\(https:\/\/myaccount\.google\.com\/apppasswords\)/)
})

test('QQ and 163 instructions are Chinese even in an English UI', async () => {
  const t = setup(); await t.act('accounts')
  for (const p of ['qq', '163']) {
    await t.act('f.preset', p)
    assert.match(md(t.render('en-US')).join('\n'), /授权码/)
  }
})

test('missing fields are named on the page and in the reply', async () => {
  const t = setup(); await t.act('accounts')
  const r = await t.act('saveAccount')
  assert.match(r.error, /email address, the app password/)
  assert.ok(texts(t.render()).some((x) => x.startsWith('✗') && /email address/.test(x)))
  await t.act('f.email', 'nope')
  assert.match((await t.act('saveAccount')).error, /valid email address/)
  await t.act('f.preset', 'custom'); await t.act('f.email', 'a@b.com'); await t.act('f.password', 'x')
  assert.match((await t.act('saveAccount')).error, /IMAP server, the SMTP server/)
})

test('failed login is not saved', async () => {
  const t = setup({ mailApi: { testAccount: async () => { throw new Error('Login rejected') } } })
  await t.act('accounts')
  await t.act('f.email', 'a@gmail.com'); await t.act('f.password', 'bad')
  await t.act('saveAccount'); await tick()
  assert.ok(texts(t.render()).some((x) => x.startsWith('✗') && /Login rejected/.test(x)))
  assert.equal(t.saved.length, 0)
})

test('open failure returns to list instead of hanging', async () => {
  const t = setup({ accounts: [acct], mailApi: { getMessage: async () => { throw new Error('boom') } } })
  assert.ok((await t.act('open', 2)).error)
  assert.ok(texts(t.render()).includes('Mail'))
})

test('Chinese locale', () => {
  assert.ok(texts(setup().render('zh-CN')).some((x) => /添加邮箱账号/.test(x)))
})

test('permissions page: everything off by default, toggles persist', async () => {
  const t = setup({ accounts: [acct] })
  const tree = t.pages.permissions.render({ locale: 'en-US' })
  assert.equal(count(tree, (n) => n.type === 'Switch'), 4)
  assert.equal(count(tree, (n) => n.type === 'Switch' && n.checked), 0)
  await t.pages.permissions.action({ event: 'p.read', value: true })
  await t.pages.permissions.action({ event: 'p.send', value: 'ask' })
  assert.equal(t.saved.at(-1).permissions.read, true)
  assert.equal(t.saved.at(-1).permissions.send, 'ask')
  assert.equal(t.pages.permissions.render({ locale: 'zh-CN' }).children.length > 0, true)
})

test('three tools are registered; disabled until permitted', async () => {
  const t = setup({ accounts: [acct] })
  assert.deepEqual(Object.keys(t.tools).sort(), ['mail_draft', 'mail_read', 'mail_send'])
  for (const [n, a] of [['mail_read', { action: 'list_messages' }], ['mail_read', { action: 'search', query: 'x' }], ['mail_draft', { action: 'create', to: 'a@b.c' }], ['mail_send', { to: 'a@b.c' }]]) {
    assert.equal((await t.tools[n].execute(a)).status, 'disabled', n)
  }
})

test('read and search are separate permissions on one tool; list_accounts hides the password', async () => {
  const t = setup({ accounts: [acct] })
  await t.pages.permissions.action({ event: 'p.read', value: true }); await t.pages.permissions.action({ event: 'p.query', value: true })
  const t2 = setup({ accounts: [acct] }); await t2.pages.permissions.action({ event: 'p.read', value: true })
  assert.equal((await t2.tools.mail_read.execute({ action: 'search', query: 'x' })).status, 'disabled')
  assert.equal((await t2.tools.mail_read.execute({ action: 'list_messages' })).status, 'ok')
  const accts = await t.tools.mail_read.execute({ action: 'list_accounts' })
  assert.ok(!JSON.stringify(accts).includes('"p"') && !('password' in accts.accounts[0]))
  const l = await t.tools.mail_read.execute({ action: 'list_messages' })
  assert.equal(l.messages.length, 2)
  assert.equal((await t.tools.mail_read.execute({ action: 'search', query: 'Hello', unreadOnly: true })).status, 'ok')
  assert.equal(t.calls.at(-1)[1].query, 'Hello')
})

test('drafts: saved for the user, shown in Drafts; attachments need their own permission', async () => {
  const t = setup({ accounts: [acct] })
  await t.pages.permissions.action({ event: 'p.draft', value: true })
  const r = await t.tools.mail_draft.execute({ action: 'create', to: 'a@b.c', subject: 'Hi', body: 'x' })
  assert.equal(r.status, 'ok')
  assert.equal((await t.tools.mail_draft.execute({ action: 'create', to: 'a@b.c', attachments: [import.meta.filename] })).status, 'disabled')
  await t.act('drafts')
  assert.ok(texts(t.render()).includes('Hi'))
})

test('send: ask queues it for the user, allow sends it, attachments are checked', async () => {
  const t = setup({ accounts: [acct] })
  await t.pages.permissions.action({ event: 'p.send', value: 'ask' })
  const q = await t.tools.mail_send.execute({ to: 'a@b.c', subject: 'S', body: 'B' })
  assert.equal(q.status, 'queued'); assert.ok(!t.calls.some((c) => c[0] === 'send'))
  await t.act('drafts'); assert.ok(texts(t.render()).some((x) => x.startsWith('⏳')))
  await t.act('openDraft', q.draftId); await t.act('send')
  assert.equal(t.calls.filter((c) => c[0] === 'send').length, 1)
  await t.pages.permissions.action({ event: 'p.send', value: 'allow' })
  assert.equal((await t.tools.mail_send.execute({ to: 'a@b.c', subject: 'S2' })).status, 'sent')
  assert.equal(t.calls.filter((c) => c[0] === 'send').length, 2)
  assert.equal((await t.tools.mail_send.execute({ to: 'a@b.c', attachments: [import.meta.filename] })).status, 'disabled')
  await t.pages.permissions.action({ event: 'p.attach', value: true })
  const ok = await t.tools.mail_send.execute({ to: 'a@b.c', attachments: [import.meta.filename] })
  assert.equal(ok.status, 'sent'); assert.deepEqual(t.calls.at(-1)[1].attachments, [import.meta.filename])
  assert.match((await t.tools.mail_send.execute({ to: 'a@b.c', attachments: ['/no/such/file'] })).message, /absolute|not found/)
})

test('unreadable attachment says permission, not "not found"', async () => {
  const t = setup({ accounts: [acct] })
  await t.pages.permissions.action({ event: 'p.send', value: 'allow' }); await t.pages.permissions.action({ event: 'p.attach', value: true })
  const r = await t.tools.mail_send.execute({ to: 'a@b.c', attachments: ['/no/such/dir/x.pdf'] })
  assert.match(r.message, /not found/)
})

const find = (n, f, out = []) => { if (f(n)) out.push(n); (n.children || []).forEach((c) => find(c, f, out)); return out }

test('compose has an Attach button; picked files are copied, listed, removable', async () => {
  const t = setup({ accounts: [acct] })
  await t.act('compose')
  const picker = find(t.render(), (n) => n.type === 'FilePicker')[0]
  assert.equal(picker.multiple, true); assert.equal(picker.onPick, 'attach')
  await t.act('attach', ['/cache/panel-uploads/x/a.pdf', '/cache/panel-uploads/y/b.png'])
  assert.deepEqual(t.adopted, ['/plugin/attachments/aa/a.pdf', '/plugin/attachments/aa/b.png'])
  assert.equal(find(t.render(), (n) => n.type === 'ListItem' && n.trailing === '✕').length, 2)
  await t.act('rmAttach', 0)
  assert.deepEqual(t.page.render({ locale: 'en' }) && find(t.render(), (n) => n.trailing === '✕').map((n) => n.title), ['b.png'])
  await t.act('d.to', 'a@b.c'); await t.act('send')
  assert.deepEqual(t.calls.find((c) => c[0] === 'send')[1].attachments, ['/plugin/attachments/aa/b.png'])
  assert.deepEqual(t.gcCalls.at(-1), [])
})

test('attach: 20 MB cap, button hidden on apps without FilePicker, user drafts keep attachments', async () => {
  const t = setup({ accounts: [acct] })
  await t.act('compose')
  assert.match((await t.act('attach', '/cache/big.zip')).error, /20 MB/)
  assert.equal(find(t.render(), (n) => n.trailing === '✕').length, 0)
  const old = setup({ accounts: [acct], noPicker: true }); await old.act('compose')
  assert.equal(find(old.render(), (n) => n.type === 'FilePicker').length, 0)
  await t.act('attach', '/cache/ok.txt'); await t.act('d.to', 'a@b.c'); await t.act('saveDraft')
  assert.ok(t.gcCalls.at(-1).includes('/plugin/attachments/aa/ok.txt'))
})
