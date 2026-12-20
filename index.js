import { PRESETS, load, save, loadDrafts, saveDrafts, buildAccount, adoptFile, gcAttachments, MAX_ATTACH_BYTES } from './lib/store.js'
import { buildTools } from './lib/tools.js'
import * as mail from './lib/mail.js'
import { log } from './lib/log.js'

export const name = 'dsh-mail-mobile'

const PAGE_SIZE = 25
const BODY_MAX = 6000

export function apply(ctx, deps = {}) {
  const store = deps.store || { load, save, loadDrafts, saveDrafts }
  const files = deps.files || { adopt: adoptFile, gc: gcAttachments }
  const api = deps.mail || mail
  const data = store.load()
  let drafts = store.loadDrafts ? store.loadDrafts() : []
  const getDrafts = () => drafts
  const setDrafts = (list) => { drafts = list; store.saveDrafts?.(list) }
  // Delete picked-file copies that no draft and no open compose screen refers to any more.
  const gc = () => { try { files.gc([...drafts.flatMap((d) => d.attachments || []), ...s.draft.attachments]) } catch { /* best effort */ } }
  const refreshers = new Set()
  const refreshAll = () => refreshers.forEach((h) => h.refresh())
  const s = {
    view: 'list', zh: false, folder: 'INBOX', unseenOnly: false, query: '',
    messages: [], total: 0, loaded: false, loading: false, error: '',
    open: null, draftId: null, draft: { to: '', cc: '', subject: '', body: '', inReplyTo: '', references: [], attachments: [] },
    form: { preset: 'gmail', email: '', password: '', name: '', imapHost: '', imapPort: '993', smtpHost: '', smtpPort: '465' },
    sizes: {}, notice: '', test: { state: 'idle', text: '' },
  }
  const account = () => data.accounts.find((a) => a.id === data.active) || data.accounts[0] || null
  const persist = () => store.save(data)

  async function reload(handle) {
    const acc = account()
    if (!acc) return
    s.loading = true; s.error = ''
    try {
      const r = await api.listMessages(acc, { folder: s.folder, limit: PAGE_SIZE, unseenOnly: s.unseenOnly, query: s.query })
      s.messages = r.messages; s.total = r.total; s.loaded = true
    } catch (e) { s.error = api.friendly ? api.friendly(e) : String(e.message || e) } finally {
      s.loading = false; handle?.refresh()
    }
  }

  ctx.inject(['androidPanel'], (ctx) => {
    let handle
    const T = (zh, en) => (s.zh ? zh : en)
    // Older apps have no FilePicker and would show "unsupported"; leave the button out there.
    const canPick = ctx.androidPanel.supports?.('FilePicker') === true
    const fmtDate = (iso) => {
      const d = new Date(iso); const now = new Date()
      const same = d.toDateString() === now.toDateString()
      return same ? d.toTimeString().slice(0, 5) : `${d.getMonth() + 1}/${d.getDate()}`
    }
    const btn = (id, text, onClick, variant = 'secondary') => ({ type: 'Button', id, text, variant, onClick })

    function listView() {
      const acc = account()
      const kids = [{ type: 'Text', text: T('邮件', 'Mail'), style: 'title' }]
      if (!acc) {
        kids.push({ type: 'Card', title: T('开始使用', 'Get started'), children: [
          { type: 'Text', text: T('添加邮箱账号后即可在手机上收发邮件。密码只保存在本机。', 'Add an account to read and send mail on this phone. The password stays on the phone.') },
          btn('add', T('添加账号', 'Add account'), 'accounts', 'primary'),
        ] })
        return { type: 'Column', children: kids }
      }
      if (data.accounts.length > 1) {
        kids.push({ type: 'Choice', id: 'acct', title: T('账号', 'Account'),
          options: data.accounts.map((a) => ({ value: a.id, label: a.name })), selected: acc.id, onChange: 'switch' })
      } else kids.push({ type: 'Text', text: acc.email, style: 'caption' })
      kids.push({ type: 'Row', children: [
        btn('write', T('写邮件', 'Write'), 'compose', 'primary'),
        btn('refresh', T('刷新', 'Refresh'), 'refresh'),
        btn('accts', T('账号', 'Accounts'), 'accounts', 'ghost'),
      ] })
      kids.push({ type: 'Row', children: [
        btn('drafts', T(`草稿箱（${drafts.length}${drafts.some((d) => d.pendingSend) ? '，有待发送' : ''}）`, `Drafts (${drafts.length}${drafts.some((d) => d.pendingSend) ? ', waiting for you' : ''})`), 'drafts', drafts.some((d) => d.pendingSend) ? 'primary' : 'ghost'),
        btn('ai', T('AI 权限', 'AI access'), 'perms', 'ghost'),
      ] })
      kids.push({ type: 'Switch', id: 'unseen', title: T('只看未读', 'Unread only'), checked: s.unseenOnly, onChange: 'unseen' })
      kids.push({ type: 'Input', id: 'q', title: T('搜索主题或发件人', 'Search subject or sender'), value: s.query, placeholder: T('搜索', 'Search'), onChange: 'search' })
      if (s.notice) kids.push({ type: 'Text', text: s.notice, style: 'caption' })
      if (s.error) kids.push({ type: 'Card', title: T('出错了', 'Something went wrong'), children: [{ type: 'Text', text: s.error }, btn('retry', T('重试', 'Retry'), 'refresh')] })
      else if (s.loading && !s.loaded) kids.push({ type: 'Progress', text: T('正在加载…', 'Loading…') })
      else if (!s.messages.length) kids.push({ type: 'Text', text: s.unseenOnly || s.query ? T('没有符合条件的邮件。', 'No matching mail.') : T('收件箱是空的。', 'The inbox is empty.'), style: 'caption' })
      else {
        if (s.loading) kids.push({ type: 'Progress', text: T('正在刷新…', 'Refreshing…') })
        kids.push({ type: 'Card', title: `${s.folder} · ${s.total}`, children: s.messages.map((m) => ({
          type: 'ListItem', id: 'm' + m.uid, title: (m.seen ? '' : '● ') + m.subject,
          subtitle: `${m.from} · ${fmtDate(m.date)}`, onClick: { event: 'open', value: m.uid },
        })) })
      }
      return { type: 'Column', children: kids }
    }

    function messageView() {
      const m = s.open
      if (!m) return { type: 'Column', children: [{ type: 'Progress', text: T('正在打开…', 'Opening…') }] }
      const body = m.text.length > BODY_MAX ? m.text.slice(0, BODY_MAX) + '\n…' : m.text || T('（无正文）', '(no text)')
      const kids = [
        btn('back', T('← 返回', '← Back'), 'back', 'ghost'),
        { type: 'Text', text: m.subject, style: 'title' },
        { type: 'Text', text: `${m.from}\n${T('收件人', 'To')}: ${m.to}${m.cc ? `\nCc: ${m.cc}` : ''}\n${new Date(m.date).toLocaleString()}`, style: 'caption' },
        { type: 'Row', children: [
          btn('reply', T('回复', 'Reply'), 'reply', 'primary'),
          btn('unread', T('标为未读', 'Mark unread'), 'markUnread'),
          btn('del', T('删除', 'Delete'), 'delete', 'danger'),
        ] },
        { type: 'Card', children: [{ type: 'Text', text: body }] },
      ]
      if (m.attachments.length) kids.push({ type: 'Card', title: T('附件（暂不能下载）', 'Attachments (download not supported yet)'),
        children: m.attachments.map((a) => ({ type: 'ListItem', title: a.name, subtitle: a.size ? Math.round(a.size / 1024) + ' KB' : undefined })) })
      return { type: 'Column', children: kids }
    }

    function composeView() {
      const d = s.draft
      const kids = [{ type: 'Text', text: T('写邮件', 'New message'), style: 'title' }]
      const stored = s.draftId && drafts.find((x) => x.id === s.draftId)
      if (stored?.source === 'assistant') kids.push({ type: 'Text', text: stored.pendingSend ? T('⏳ AI 助手想发送这封邮件，请检查后点「发送」。', '⏳ The AI assistant wants to send this. Review it, then tap Send.') : T('这封草稿由 AI 助手撰写。', 'This draft was written by the AI assistant.'), style: 'caption' })
      kids.push(
        { type: 'Input', id: 'to', title: T('收件人（多个用逗号分隔）', 'To (comma separated)'), value: d.to, onChange: 'd.to' },
        { type: 'Input', id: 'subject', title: T('主题', 'Subject'), value: d.subject, onChange: 'd.subject' },
        { type: 'Input', id: 'body', title: T('正文', 'Message'), value: d.body, multiline: true, onChange: 'd.body' },
      )
      if (d.attachments.length) kids.push({ type: 'Card', title: T('附件（点一下移除）', 'Attachments (tap to remove)'), children: d.attachments.map((p, i) => ({ type: 'ListItem', id: 'at' + i, title: p.split(/[\\/]/).pop(), trailing: '✕', onClick: { event: 'rmAttach', value: i } })) })
      if (canPick) kids.push({ type: 'FilePicker', id: 'attach', text: T('添加附件', 'Attach file'), variant: 'secondary', multiple: true, onPick: 'attach' })
      kids.push({ type: 'Row', children: [
        btn('send', T('发送', 'Send'), 'send', 'primary'), btn('savedraft', T('保存草稿', 'Save draft'), 'saveDraft'),
        btn('cancel', T('取消', 'Cancel'), 'back', 'ghost'),
      ] })
      return { type: 'Column', children: kids }
    }

    function draftsView() {
      const kids = [btn('back', T('← 返回', '← Back'), 'back', 'ghost'), { type: 'Text', text: T('草稿箱', 'Drafts'), style: 'title' }]
      if (!drafts.length) kids.push({ type: 'Text', text: T('没有草稿。', 'No drafts.'), style: 'caption' })
      else {
        kids.push({ type: 'Text', text: T('⏳ = AI 助手请求发送，等你确认。', '⏳ = the AI assistant asked to send this; waiting for you.'), style: 'caption' })
        kids.push({ type: 'Card', children: drafts.map((d) => ({
          type: 'ListItem', id: 'dr-' + d.id, title: (d.pendingSend ? '⏳ ' : '') + (d.subject || T('（无主题）', '(no subject)')),
          subtitle: (d.to || '—') + (d.source === 'assistant' ? ' · AI' : ''), onClick: { event: 'openDraft', value: d.id },
        })) })
      }
      return { type: 'Column', children: kids }
    }

    // What the AI assistant may do. Shared by the Mail page and the plugin's own "AI access" page.
    function permsTree(back) {
      const p = data.permissions
      const sw = (id, title, subtitle) => ({ type: 'Switch', id, title, subtitle, checked: p[id] === true, onChange: 'p.' + id })
      return { type: 'Column', children: [
        ...(back ? [btn('back', T('← 返回', '← Back'), 'back', 'ghost')] : []),
        { type: 'Text', text: T('AI 助手权限', 'AI assistant access'), style: 'title' },
        { type: 'Text', text: T('决定 AI 助手能用你的邮箱做什么。默认全部关闭，随时可以关掉。密码不会交给助手。', 'Choose what the AI assistant may do with your mail. Everything is off until you turn it on, and you can switch it off any time. Your password is never given to the assistant.'), style: 'caption' },
        { type: 'Card', title: T('查看', 'Look'), children: [
          sw('read', T('读取邮件', 'Read mail'), T('查看收件箱列表并打开邮件正文。不会把邮件标为已读。', 'List recent messages and open them. Does not mark mail as read.')),
          sw('query', T('搜索邮件', 'Search mail'), T('按发件人、主题或未读状态查找邮件。', 'Find mail by sender, subject or unread status.')),
        ] },
        { type: 'Card', title: T('撰写', 'Write'), children: [
          sw('draft', T('写草稿', 'Write drafts'), T('把草稿存在本插件里供你检查，不会发出。', 'Save drafts in this plugin for you to review. Nothing is sent.')),
          sw('attach', T('添加附件', 'Add attachments'), T('可把手机里的文件附加到草稿和邮件。助手能读到的文件都可能被附上，请只在信任时开启。', 'Attach files from the phone to drafts and outgoing mail. The assistant can attach any file it can read, so only enable this if you trust it.')),
        ] },
        { type: 'Card', title: T('发送', 'Send'), children: [
          { type: 'Choice', id: 'send', title: T('发送邮件', 'Send mail'), options: [
            { value: 'off', label: T('关闭', 'Off') }, { value: 'ask', label: T('先问我', 'Ask me first') }, { value: 'allow', label: T('允许', 'Allow') },
          ], selected: p.send, onChange: 'p.send' },
          { type: 'Text', text: p.send === 'allow'
            ? T('助手可以直接发信，不再经过你确认。', 'The assistant can send mail by itself, without asking you.')
            : p.send === 'ask' ? T('助手的邮件会先放进「草稿箱」，由你点「发送」后才会发出。', 'The assistant\'s message waits in Drafts until you tap Send.')
            : T('助手不能发送邮件。', 'The assistant cannot send mail.'), style: 'caption' },
        ] },
      ] }
    }

    // Markdown, so the links are tappable. QQ / 163 are Chinese services: their steps are always in Chinese.
    function help(preset) {
      const zh = s.zh
      if (preset === 'gmail') return zh
        ? '**连接 Gmail 的步骤**\n\n1. 打开 [myaccount.google.com/security](https://myaccount.google.com/security)，开启「两步验证」。\n2. 打开 [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords)，输入名称（如 DSH Mail），点「创建」。\n3. 复制显示的 16 位密码（只显示一次），粘贴到下面的密码栏，空格可忽略。\n4. 邮箱地址填完整的 you@gmail.com。如登录失败，请在 [Gmail 设置](https://mail.google.com/mail/u/0/#settings/fwdandpop) → 转发和 POP/IMAP 中启用 IMAP。\n\n注意：用的是应用专用密码，不是 Google 账号登录密码。'
        : '**To connect Gmail**\n\n1. Open [myaccount.google.com/security](https://myaccount.google.com/security) and turn on 2-Step Verification.\n2. Open [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords), enter a name (e.g. DSH Mail) and tap Create.\n3. Copy the 16-character password (shown once) and paste it below. Spaces do not matter.\n4. Use your full address, you@gmail.com. If login still fails, enable IMAP in [Gmail settings](https://mail.google.com/mail/u/0/#settings/fwdandpop) → Forwarding and POP/IMAP.\n\nThis is an app password, not your Google account password.'
      if (preset === 'qq') return '**连接 QQ 邮箱的步骤**\n\n1. 用浏览器打开 [mail.qq.com](https://mail.qq.com) 并登录。\n2. 进入「设置」→「账号」（或「账号与安全」）。\n3. 找到「POP3/IMAP/SMTP/Exchange/CardDAV/CalDAV 服务」，开启「IMAP/SMTP 服务」。\n4. 按提示验证后，会生成一个「授权码」，复制它。\n5. 把授权码粘贴到下面的密码栏；邮箱地址填完整的 QQ 邮箱，例如 12345@qq.com。\n\n注意：填的是授权码，不是 QQ 登录密码。'
      if (preset === '163') return '**连接网易 163 邮箱的步骤**\n\n1. 用浏览器打开 [mail.163.com](https://mail.163.com) 并登录。\n2. 点「设置」→「POP3/SMTP/IMAP」。\n3. 开启「IMAP/SMTP 服务」，按提示验证手机后会生成「授权码」，复制它。\n4. 把授权码粘贴到下面的密码栏；邮箱地址填完整的 163 邮箱，例如 name@163.com。\n\n注意：填的是授权码，不是邮箱登录密码。'
      if (preset === 'outlook' || preset === 'icloud') return zh
        ? '需要「应用专用密码」：在账号安全设置里创建后粘贴到下面。'
        : 'Needs an app-specific password: create one in the account security settings and paste it below.'
      return zh ? '填写服务器地址和端口（IMAP 通常 993，SMTP 465 或 587）。' : 'Enter the server names and ports (IMAP usually 993, SMTP 465 or 587).'
    }

    // What is missing or wrong in the add-account form, in words. Empty when it can be tested.
    function problems(f) {
      const out = []
      if (!f.email.trim()) out.push(T('邮箱地址', 'the email address'))
      else if (!/^[^\s@]+@[^\s@]+$/.test(f.email.trim())) out.push(T('有效的邮箱地址（需要包含 @）', 'a valid email address (it needs an @)'))
      if (!f.password) out.push(T('密码（授权码）', 'the app password'))
      if (f.preset === 'custom') {
        if (!f.imapHost.trim()) out.push(T('IMAP 服务器', 'the IMAP server'))
        if (!f.smtpHost.trim()) out.push(T('SMTP 服务器', 'the SMTP server'))
        for (const [label, v] of [['IMAP', f.imapPort], ['SMTP', f.smtpPort]]) if (!(Number(v) > 0 && Number(v) < 65536)) out.push(T(label + ' 端口', 'the ' + label + ' port'))
      }
      return out
    }

    function accountsView() {
      const f = s.form; const custom = f.preset === 'custom'
      const kids = [
        btn('back', T('← 返回', '← Back'), 'back', 'ghost'),
        { type: 'Text', text: T('账号', 'Accounts'), style: 'title' },
      ]
      if (data.accounts.length) kids.push({ type: 'Card', title: T('已添加', 'Added'), children: data.accounts.flatMap((a) => [
        { type: 'ListItem', id: 'a-' + a.id, title: a.name, subtitle: a.email, trailing: a.id === account()?.id ? '✓' : '', onClick: { event: 'pick', value: a.id } },
      ]) }, { type: 'Row', children: [btn('rm', T('删除当前账号', 'Remove current account'), 'remove', 'danger')] })
      kids.push({ type: 'Card', title: T('添加账号', 'Add account'), children: [
        { type: 'Choice', id: 'preset', title: T('邮箱服务商', 'Provider'), options: Object.entries(PRESETS).map(([value, p]) => ({ value, label: p.label })), selected: f.preset, onChange: 'f.preset' },
        { type: 'Markdown', markdown: help(f.preset) },
        { type: 'Input', id: 'email', title: T('邮箱地址', 'Email address'), value: f.email, onChange: 'f.email' },
        { type: 'Input', id: 'pw', title: T('授权码 / 应用专用密码', 'App password / authorization code'), value: '', secret: true, placeholder: f.password ? T('已填写', 'Filled in') : '', onChange: 'f.password' },
        { type: 'Text', text: f.password ? T(`✓ 已收到密码（${f.password.length} 位）`, `✓ Password received (${f.password.length} characters)`) : T('尚未收到密码', 'No password received yet'), style: 'caption' },
        { type: 'Input', id: 'nm', title: T('显示名称（可选）', 'Display name (optional)'), value: f.name, onChange: 'f.name' },
        ...(custom ? [
          { type: 'Input', id: 'ih', title: 'IMAP ' + T('服务器', 'server'), value: f.imapHost, onChange: 'f.imapHost' },
          { type: 'Input', id: 'ip', title: 'IMAP ' + T('端口', 'port'), value: f.imapPort, onChange: 'f.imapPort' },
          { type: 'Input', id: 'sh', title: 'SMTP ' + T('服务器', 'server'), value: f.smtpHost, onChange: 'f.smtpHost' },
          { type: 'Input', id: 'sp', title: 'SMTP ' + T('端口', 'port'), value: f.smtpPort, onChange: 'f.smtpPort' },
        ] : []),
        btn('save', s.test.state === 'running' ? T('正在测试…', 'Testing…') : T('测试并保存', 'Test and save'), 'saveAccount', 'primary'),
        ...(s.test.state === 'running' ? [{ type: 'Progress', text: s.test.text }] : []),
        ...(s.test.state === 'error' ? [{ type: 'Text', text: '✗ ' + s.test.text }] : []),
      ] })
      return { type: 'Column', children: kids }
    }

    function setPerm(key, value) {
      if (key === 'send') data.permissions.send = ['off', 'ask', 'allow'].includes(value) ? value : 'off'
      else if (['read', 'query', 'draft', 'attach'].includes(key)) data.permissions[key] = value === true
      else return
      persist(); refreshAll()
    }

    const views = { list: listView, message: messageView, compose: composeView, accounts: accountsView, drafts: draftsView, perms: () => permsTree(true) }

    refreshers.add(ctx.androidPanel.page({
      id: 'permissions', title: { en: 'AI access', zh: 'AI 权限' }, icon: 'shield', entry: 'plugin-detail',
      render: ({ locale }) => { s.zh = String(locale || '').toLowerCase().startsWith('zh'); return permsTree(false) },
      action: ({ event, value }) => { if (event.startsWith('p.')) setPerm(event.slice(2), value) },
    }))
    handle = ctx.androidPanel.page({
      id: 'mail', title: { en: 'Mail', zh: '邮件' }, icon: 'doc', entry: 'sidebar',
      render: ({ locale }) => {
        s.zh = String(locale || '').toLowerCase().startsWith('zh')
        if (s.view === 'list' && !s.loaded && !s.loading && account()) setTimeout(() => reload(handle), 0)
        return views[s.view]()
      },
      action: async ({ pageId, nodeId, event, value }) => {
        log('action', nodeId, event, typeof value === 'string' ? `str(${value.length})` : String(value))
        s.notice = ''
        const acc = account()
        try {
          switch (event) {
            case 'refresh': await reload(); return
            case 'switch': data.active = String(value); persist(); s.loaded = false; s.messages = []; await reload(); return
            case 'unseen': s.unseenOnly = value === true; await reload(); return
            case 'search': s.query = String(value || '').trim(); await reload(); return
            case 'open': {
              s.view = 'message'; s.open = null; handle.refresh()
              try { s.open = await api.getMessage(acc, s.folder, Number(value)) } catch (e) { s.view = 'list'; throw e }
              const row = s.messages.find((m) => m.uid === Number(value)); if (row) row.seen = true
              return
            }
            case 'back': s.view = 'list'; s.open = null; s.draftId = null; s.draft = { ...s.draft, attachments: [] }; gc(); return
            case 'compose': s.draftId = null; s.draft = { to: '', cc: '', subject: '', body: '', inReplyTo: '', references: [], attachments: [] }; s.view = 'compose'; return
            case 'reply': {
              const m = s.open
              s.draftId = null
              s.draft = {
                cc: '', attachments: [], to: m.replyTo || m.fromAddress, subject: /^re:/i.test(m.subject) ? m.subject : 'Re: ' + m.subject,
                body: `\n\n${new Date(m.date).toLocaleString()}, ${m.from}:\n` + m.text.split('\n').map((l) => '> ' + l).join('\n'),
                inReplyTo: m.messageId, references: [...m.references, m.messageId].filter(Boolean),
              }
              s.view = 'compose'; return
            }
            case 'markUnread': await api.setSeen(acc, s.folder, s.open.uid, false); { const r = s.messages.find((m) => m.uid === s.open.uid); if (r) r.seen = false } s.view = 'list'; s.open = null; return
            case 'delete': await api.deleteMessage(acc, s.folder, s.open.uid); s.messages = s.messages.filter((m) => m.uid !== s.open.uid); s.view = 'list'; s.open = null; s.notice = T('已删除', 'Deleted'); return
            case 'send': {
              const d = s.draft
              if (!d.to.trim()) return { error: T('请填写收件人。', 'Enter a recipient.') }
              const stored = s.draftId && drafts.find((x) => x.id === s.draftId)
              const from = (stored && data.accounts.find((a) => a.id === stored.accountId)) || acc
              await api.sendMessage(from, { to: d.to, cc: d.cc || undefined, subject: d.subject, text: d.body, inReplyTo: d.inReplyTo || undefined, references: d.references.length ? d.references : undefined, attachments: d.attachments })
              if (stored) setDrafts(drafts.filter((x) => x.id !== stored.id))
              s.draftId = null; s.view = 'list'; s.notice = T('已发送', 'Sent'); s.draft = { ...s.draft, attachments: [] }; gc(); return
            }
            case 'saveDraft': {
              const d = s.draft
              const prev = s.draftId && drafts.find((x) => x.id === s.draftId)
              const rec = { id: prev?.id || 'draft-' + Math.random().toString(16).slice(2, 10), accountId: prev?.accountId || acc?.id, to: d.to, cc: d.cc || '', subject: d.subject, text: d.body, attachments: d.attachments, inReplyTo: d.inReplyTo, references: d.references, source: prev?.source || 'user', pendingSend: false, createdAt: prev?.createdAt || new Date().toISOString() }
              setDrafts([rec, ...drafts.filter((x) => x.id !== rec.id)])
              s.draftId = null; s.view = 'list'; s.notice = T('草稿已保存', 'Draft saved'); s.draft = { ...s.draft, attachments: [] }; gc(); return
            }
            case 'attach': {
              const picked = [].concat(value || []).filter((p) => typeof p === 'string')
              for (const p of picked) {
                let r
                try { r = files.adopt(p) } catch (e) { return { error: T('无法读取所选文件。', 'Could not read the chosen file.') } }
                s.sizes[r.path] = r.size
                const total = [...s.draft.attachments, r.path].reduce((n, x) => n + (s.sizes[x] || 0), 0)
                if (total > MAX_ATTACH_BYTES) { gc(); return { error: T('附件总大小不能超过 20 MB。', 'Attachments can be 20 MB in total at most.') } }
                s.draft.attachments = [...s.draft.attachments, r.path]
              }
              return
            }
            case 'rmAttach': { s.draft.attachments = s.draft.attachments.filter((_, i) => i !== Number(value)); gc(); return }
            case 'drafts': s.view = 'drafts'; return
            case 'openDraft': {
              const d = drafts.find((x) => x.id === value); if (!d) return { error: T('找不到这封草稿。', 'Draft not found.') }
              s.draftId = d.id; s.draft = { to: d.to, cc: d.cc || '', subject: d.subject, body: d.text, inReplyTo: d.inReplyTo || '', references: d.references || [], attachments: d.attachments || [] }
              s.view = 'compose'; return
            }
            case 'perms': s.view = 'perms'; return
            case 'accounts': s.view = 'accounts'; s.test = { state: 'idle', text: '' }; return
            case 'pick': data.active = String(value); persist(); s.loaded = false; s.messages = []; return
            case 'remove': {
              if (!acc) return
              data.accounts = data.accounts.filter((a) => a.id !== acc.id); data.active = data.accounts[0]?.id ?? null; persist()
              s.loaded = false; s.messages = []; return
            }
            case 'saveAccount': {
              if (s.test.state === 'running') return
              const f = s.form
              const missing = problems(f)
              if (missing.length) {
                const msg = T('还缺少：', 'Please fill in: ') + missing.join(T('、', ', ')) + T('。', '.') + (!f.password && f.email ? T('（如果刚输入了密码，请稍等一秒再点。）', ' (If you just typed the password, wait a second and tap again.)') : '')
                s.test = { state: 'error', text: msg }
                return { error: msg }
              }
              const a = buildAccount({
                preset: f.preset, email: f.email, password: f.password, name: f.name,
                imap: f.preset === 'custom' ? { host: f.imapHost, port: f.imapPort } : undefined,
                smtp: f.preset === 'custom' ? { host: f.smtpHost, port: f.smtpPort } : undefined,
              })
              s.test = { state: 'running', text: T('正在连接 IMAP…', 'Connecting to IMAP…') }
              log('test start', a.email, a.imap.host + ':' + a.imap.port, a.smtp.host + ':' + a.smtp.port)
              let timer
              const deadline = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('Timed out after 60 s. Check the phone has internet access.')), 60000) })
              Promise.race([api.testAccount(a, (step) => { s.test.text = step === 'smtp' ? T('IMAP 正常，正在测试 SMTP…', 'IMAP ok, testing SMTP…') : s.test.text; handle.refresh() }), deadline])
                .then(() => {
                  data.accounts.push(a); data.active = a.id; persist(); log('test ok', a.email)
                  s.form.password = ''; s.form.email = ''; s.form.name = ''
                  s.test = { state: 'idle', text: '' }
                  s.view = 'list'; s.loaded = false; s.messages = []; s.notice = T('账号已添加', 'Account added')
                })
                .catch((e) => {
                  log('test failed', e.step || '', e)
                  s.test = { state: 'error', text: (e.step ? e.step + ': ' : '') + (api.friendly ? api.friendly(e) : String(e.message || e)) }
                })
                .finally(() => { clearTimeout(timer); handle.refresh() })
              return
            }
            default:
              if (event.startsWith('p.')) { setPerm(event.slice(2), value); return }
              if (event.startsWith('d.')) { s.draft[event.slice(2)] = String(value ?? ''); return }
              if (event.startsWith('f.')) { s.form[event.slice(2)] = String(value ?? ''); if (s.test.state === 'error') s.test = { state: 'idle', text: '' }; return }
          }
        } catch (e) {
          return { error: api.friendly ? api.friendly(e) : String(e.message || e) }
        }
      },
    })
    refreshers.add(handle)
  })

  // Agent tools. They are registered whether or not the panel exists, and check the permissions on every call.
  ctx.inject(['tools'], (tctx) => {
    for (const def of buildTools({ getData: () => data, getDrafts, setDrafts, api, onChange: () => { gc(); refreshAll() } })) {
      const register = () => tctx.tools.register(def)
      if (typeof tctx.effect === 'function') tctx.effect(register, 'dsh-mail-mobile: ' + def.name)
      else register()
    }
  })
}
