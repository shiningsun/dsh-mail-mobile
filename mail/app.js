/*
 * dsh-mail on the phone.
 *
 * A plain web page (no framework, no network of its own). All mail work goes to the
 * plugin's own /api/dsh-mail route on the computer through the App's host-data channel
 * (window.__dshHostFetch), so credentials never reach the phone.
 *
 * Mail text is untrusted: everything is built with textContent / DOM nodes, never innerHTML.
 * HTML mail is shown only inside a script-less sandboxed iframe with remote content blocked.
 */
(function () {
  'use strict';

  var SERVICE = 'dsh-mail';
  var API = '/api/dsh-mail';
  var PAGE = 20;                       // rows per "load more"
  var MAX_LIMIT = 100;                 // the mail bridge caps a listing at 100
  var MAX_SEND_BYTES = 1400 * 1024;    // phone->computer requests top out at 2 MiB, base64 adds a third
  var MAX_SAVE_BYTES = 8 * 1024 * 1024;// file.save limit

  var ext = window.__DSH_EXTENSION__ || {};
  var bridge = window.__dshExtension || {};
  var zh = /^zh/i.test(navigator.language || '');

  /* ------------------------------------------------------------------ text */
  var STR = {
    inbox: ['Inbox', '收件箱'], sent: ['Sent', '已发送'],
    search: ['Search mail', '搜索邮件'], refresh: ['Refresh', '刷新'], write: ['Write', '写邮件'],
    noAccounts: ['No mail accounts yet', '还没有邮箱账号'],
    noAccountsHint: ['Add an account in the dsh-mail plugin on your computer, then pull to refresh here.', '请先在电脑上的 dsh-mail 插件里添加邮箱账号，再回到这里刷新。'],
    empty: ['Nothing here', '这里没有邮件'], noMatch: ['No matching mail', '没有匹配的邮件'],
    loadMore: ['Load more', '加载更多'], loading: ['Loading…', '加载中…'],
    me: ['me', '我'], to: ['To', '收件人'], from: ['From', '发件人'], subject: ['Subject', '主题'], noSubject: ['(no subject)', '（无主题）'],
    reply: ['Reply', '回复'], translate: ['Translate', '翻译'], original: ['Show original', '显示原文'],
    formatted: ['Formatted view', '排版视图'], plain: ['Plain text', '纯文本'],
    markUnread: ['Mark as unread', '标为未读'], del: ['Delete', '删除'], back: ['Back', '返回'],
    deleteTitle: ['Delete this message?', '删除这封邮件？'], deleteBody: ['It will be removed from your mailbox.', '它会从你的邮箱中删除。'],
    cancel: ['Cancel', '取消'], deleted: ['Deleted', '已删除'],
    translating: ['Translating…', '正在翻译…'], translation: ['Translation', '译文'],
    noTranslate: ['Translation is not available on your computer.', '电脑上的翻译服务不可用。'],
    attachments: ['Attachments', '附件'], save: ['Save', '保存'], saved: ['Saved', '已保存'],
    tooBigSave: ['Too large to save on the phone (over 8 MB).', '附件太大，手机上不能保存（超过 8 MB）。'],
    compose: ['New message', '写邮件'], replyTitle: ['Reply', '回复'],
    toPh: ['name@example.com, …', 'name@example.com，…'], bodyPh: ['Write your message', '写点什么…'],
    send: ['Send', '发送'], sending: ['Sending…', '发送中…'], sentOk: ['Sent', '已发送'],
    draft: ['Draft', '存草稿'], draftOk: ['Saved to Drafts', '已存入草稿箱'],
    draftNo: ['Saving drafts needs a newer dsh-mail on your computer.', '存草稿需要电脑上的 dsh-mail 更新版本。'],
    attach: ['Attach file', '添加附件'],
    attachHint: ['Attachments up to 1.4 MB in total from the phone.', '手机发送的附件合计最多 1.4 MB。'],
    attachBig: ['Too large: attachments from the phone are limited to 1.4 MB in total.', '太大了：手机发送的附件合计最多 1.4 MB。'],
    needTo: ['Add at least one recipient.', '请填写收件人。'], badTo: ['Check the recipient address:', '收件人地址有误：'],
    needBody: ['Write something first.', '先写点内容。'],
    noSubjQ: ['Send without a subject?', '没有主题，仍要发送吗？'], sendAnyway: ['Send anyway', '仍然发送'],
    keepEditing: ['Keep editing', '继续编辑'], discard: ['Discard', '丢弃'], keepDraft: ['Keep draft', '保留草稿'],
    leaveTitle: ['Leave this message?', '离开这封邮件？'], leaveBody: ['Your text stays here as an unsent draft.', '内容会保留在手机上，作为未发送草稿。'],
    restored: ['Restored your unsent draft', '已恢复上次未发送的草稿'],
    unreadWord: ['unread', '未读'],
    remoteBlocked: ['Remote images are blocked to protect your privacy.', '为保护隐私，已阻止加载远程图片。'],
    account: ['Account', '账号'],
    errNet: ['Can’t reach your computer. Is DSH running and connected?', '连不上电脑。DSH 在运行并且已连接吗？'],
    errPerm: ['This phone isn’t allowed to do that. Give the paired device write access in DSH.', '这台手机没有权限。请在 DSH 里给已配对设备开通写入权限。'],
    errSetup: ['Mail isn’t set up for phones on your computer. Reinstall the dsh-mail plugin there and try again.', '电脑上还没为手机开通邮件。请在电脑上重新安装 dsh-mail 插件后再试。'],
    errAuth: ['The mail server rejected the login. Check the authorization code in dsh-mail on your computer.', '邮件服务器拒绝了登录。请在电脑的 dsh-mail 里检查授权码。'],
    errGeneric: ['Something went wrong', '出错了'],
    retry: ['Retry', '重试'], dismiss: ['Dismiss', '关闭'],
    offline: ['Showing saved mail', '显示的是上次保存的邮件'],
    noChannel: ['This page can’t reach your computer. Install it from the DSH app’s extension page and allow “read data from your computer”.', '这个页面连不上电脑。请从 DSH 应用的扩展页安装，并允许「读取电脑上的数据」。'],
    bytesUnit: [' B', ' B']
  };
  function t(key, a) { var v = STR[key]; return v ? v[zh ? 1 : 0] : key; }
  document.documentElement.lang = zh ? 'zh-CN' : 'en';

  /* --------------------------------------------------------------- helpers */
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function debounce(fn, ms) { var h; return function () { var a = arguments, s = this; clearTimeout(h); h = setTimeout(function () { fn.apply(s, a); }, ms); }; }

  function parseAddress(raw) {
    raw = String(raw || '').trim();
    var m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(raw);
    if (m) return { name: m[1].trim(), addr: m[2].trim() };
    return { name: '', addr: raw.replace(/[<>]/g, '').trim() };
  }
  function displayName(raw) { var p = parseAddress(raw); return p.name || p.addr || ''; }
  function firstAddress(raw) { return parseAddress(String(raw || '').split(/[,;]/)[0]).addr; }
  function initialOf(s) { var c = String(s || '?').trim().charAt(0); return c || '?'; }
  function hue(s) { var h = 0; s = String(s || ''); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
  function avatar(seed, label) {
    var a = el('div', 'avatar', initialOf(label));
    a.style.background = 'hsl(' + hue(seed) + ' 48% 44%)';
    a.setAttribute('aria-hidden', 'true');
    return a;
  }
  function formatSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }
  function formatDate(iso, full) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    var now = new Date();
    var loc = zh ? 'zh-CN' : undefined;
    if (full) return d.toLocaleString(loc, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
    if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString(loc, { month: 'short', day: 'numeric' });
    return d.toLocaleDateString(loc, { year: 'numeric', month: 'short', day: 'numeric' });
  }
  /** Text -> nodes with http(s) links made clickable (the App opens them in its own browser). */
  function linkify(target, text) {
    clear(target);
    var re = /https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/g, last = 0, m;
    text = String(text || '');
    while ((m = re.exec(text))) {
      if (m.index > last) target.appendChild(document.createTextNode(text.slice(last, m.index)));
      var a = el('a', null, m[0]);
      a.href = m[0]; a.target = '_blank'; a.rel = 'noopener noreferrer';
      target.appendChild(a);
      last = m.index + m[0].length;
    }
    if (last < text.length) target.appendChild(document.createTextNode(text.slice(last)));
  }

  /* --------------------------------------------------------------- storage */
  function skey(k) { return String(k).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 128); }
  var store = {
    get: function (k) {
      k = skey(k);
      if (bridge.storage) return bridge.storage.get(k).catch(function () { return null; });
      try { return Promise.resolve(localStorage.getItem('dm.' + k)); } catch (e) { return Promise.resolve(null); }
    },
    set: function (k, v) {
      k = skey(k);
      if (typeof v !== 'string' || v.length > 900000) return Promise.resolve();   // single value limit is 1 MiB
      if (bridge.storage) return bridge.storage.set(k, v).catch(function () {});
      try { localStorage.setItem('dm.' + k, v); } catch (e) {}
      return Promise.resolve();
    },
    remove: function (k) {
      k = skey(k);
      if (bridge.storage) return bridge.storage.remove(k).catch(function () {});
      try { localStorage.removeItem('dm.' + k); } catch (e) {}
      return Promise.resolve();
    }
  };
  function getJSON(k) { return store.get(k).then(function (v) { try { return v ? JSON.parse(v) : null; } catch (e) { return null; } }); }
  function setJSON(k, o) { return store.set(k, JSON.stringify(o)); }

  /* ------------------------------------------------------------------- API */
  function ApiError(code, message, status) { var e = new Error(message || code); e.code = code; e.status = status; return e; }

  function api(op, params) {
    var init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.assign({ op: op }, params || {})) };
    var run;
    if (typeof window.__dshHostFetch === 'function') run = window.__dshHostFetch(SERVICE, API, init);
    else if (location.protocol === 'file:') return Promise.reject(ApiError('no-channel', t('noChannel')));
    else run = fetch(API, init);                       // browser development only (see README)
    return Promise.resolve(run).then(function (res) {
      return res.text().then(function (text) {
        var data;
        try { data = JSON.parse(text); } catch (e) { throw ApiError('bad-response', String(text).slice(0, 160), res.status); }
        // Failure can be the host's envelope ({code}) or the plugin's own ({ok:false,error}).
        if (data && (data.ok === false || (data.ok === undefined && data.code && !res.ok))) {
          throw ApiError(data.code || 'error', data.error || data.message || '', res.status);
        }
        return data;
      });
    }, function (err) { throw ApiError('network', err && err.message); });
  }
  function errorText(err) {
    var c = err && err.code, m = (err && err.message) || '';
    if (c === 'no-channel') return t('noChannel');
    if (c === 'network' || c === 'service-unavailable' || c === 'upstream-unreachable' || (err && err.status === 0)) return t('errNet');
    if (c === 'permission-denied') return t('errPerm');
    if (c === 'service-unknown' || c === 'path-not-allowed') return t('errSetup');
    if (c === 'auth') return t('errAuth');
    return m || t('errGeneric');
  }
  function isUnknownOp(err) { return err && /unknown op/i.test(err.message || ''); }

  /* ----------------------------------------------------------------- state */
  var S = {
    accounts: [], accountId: null, folder: 'INBOX',
    messages: [], total: 0, limit: PAGE, query: '', serverQuery: '',
    loading: false, seq: 0, loadedAt: 0, offline: false,
    searchOK: true, draftOK: true, translateOK: true,
    current: null,                       // open message {m, full}
    attachments: [],                     // compose attachments [{name,size,base64}]
    compose: null, htmlView: false, lastScreen: 'list'
  };

  /* ---------------------------------------------------------------- screens */
  var screens = { list: $('screen-list'), message: $('screen-message'), compose: $('screen-compose') };
  function show(name, push) {
    Object.keys(screens).forEach(function (k) { screens[k].hidden = k !== name; });
    S.lastScreen = name;
    if (push) try { history.pushState({ s: name }, ''); } catch (e) {}
  }
  window.addEventListener('popstate', function () {
    if (S.lastScreen === 'compose') requestCloseCompose(true);
    else if (S.lastScreen === 'message') closeMessage(true);
  });

  var toastTimer;
  function toast(msg) {
    var n = $('toast'); n.textContent = msg; n.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { n.hidden = true; }, 2600);
  }
  function banner(node, msg, retry, info) {
    clear(node);
    if (!msg) { node.hidden = true; return; }
    node.className = 'banner' + (info ? ' info' : '');
    node.appendChild(el('span', 'grow', msg));
    if (retry) { var b = el('button', null, t('retry')); b.type = 'button'; b.addEventListener('click', retry); node.appendChild(b); }
    node.hidden = false;
  }

  /* ------------------------------------------------------------ bottom sheet */
  var sheetResolve = null;
  function closeSheet(value) {
    $('sheet').hidden = true; $('sheet-backdrop').hidden = true;
    var r = sheetResolve; sheetResolve = null; if (r) r(value);
  }
  $('sheet-backdrop').addEventListener('click', function () { closeSheet(undefined); });
  /** build(sheetNode, done) fills the sheet; resolves with whatever done(value) is called with. */
  function openSheet(build) {
    return new Promise(function (resolve) {
      var s = clear($('sheet'));
      sheetResolve = resolve;
      build(s, closeSheet);
      s.hidden = false; $('sheet-backdrop').hidden = false;
    });
  }
  function confirmSheet(title, body, actions) {
    return openSheet(function (s, done) {
      s.appendChild(el('h2', null, title));
      if (body) s.appendChild(el('p', null, body));
      var row = el('div', 'btns');
      actions.forEach(function (a) {
        var b = el('button', 'chip' + (a.primary ? ' primary' : '') + (a.danger ? ' danger' : ''), a.label);
        b.type = 'button'; b.addEventListener('click', function () { done(a.value); });
        row.appendChild(b);
      });
      s.appendChild(row);
    });
  }

  /* ------------------------------------------------------------------ list */
  function currentAccount() { return S.accounts.filter(function (a) { return a.id === S.accountId; })[0]; }

  function renderTabs() {
    var unread = S.messages.filter(function (m) { return !m.seen; }).length;
    [].forEach.call($('tabs').children, function (b) {
      var f = b.getAttribute('data-folder');
      b.setAttribute('aria-selected', String(f === S.folder));
      clear(b);
      b.appendChild(document.createTextNode(f === 'INBOX' ? t('inbox') : t('sent')));
      if (f === 'INBOX' && S.folder === 'INBOX' && unread > 0 && !S.query) b.appendChild(el('span', 'count', String(unread)));
    });
  }
  function visibleMessages() {
    var q = S.query.trim().toLowerCase();
    if (!q || S.serverQuery === q) return S.messages;       // server already filtered
    return S.messages.filter(function (m) {
      return (String(m.subject) + ' ' + String(m.from) + ' ' + String(m.to) + ' ' + String(m.snippet)).toLowerCase().indexOf(q) >= 0;
    });
  }
  function skeleton() {
    var wrap = el('div', 'skeleton');
    for (var i = 0; i < 7; i++) {
      var row = el('div', 'row');
      row.appendChild(el('div', 'sk avatar'));
      var main = el('div', 'row-main');
      var a = el('div', 'sk'); a.style.width = (45 + (i * 13) % 30) + '%';
      var b = el('div', 'sk'); b.style.width = '80%'; b.style.marginTop = '8px';
      var c = el('div', 'sk'); c.style.width = '62%'; c.style.marginTop = '8px';
      main.appendChild(a); main.appendChild(b); main.appendChild(c);
      row.appendChild(main); wrap.appendChild(row);
    }
    return wrap;
  }
  function renderList() {
    var list = clear($('list'));
    renderTabs();
    var noAcc = S.accounts.length === 0 && !S.loading;
    $('btn-compose').hidden = noAcc; $('btn-refresh').hidden = noAcc;
    if (S.accounts.length === 0 && !S.loading) {
      var e = el('div', 'empty');
      e.appendChild(bigIcon(ICON_MAIL));
      e.appendChild(el('p', null, t('noAccounts')));
      e.appendChild(el('p', null, t('noAccountsHint')));
      list.appendChild(e); return;
    }
    var msgs = visibleMessages();
    if (S.loading && msgs.length === 0) { list.appendChild(skeleton()); return; }
    if (msgs.length === 0) {
      var e2 = el('div', 'empty');
      e2.appendChild(bigIcon(S.query ? ICON_SEARCH : ICON_MAIL));
      e2.appendChild(el('p', null, S.query ? t('noMatch') : t('empty')));
      list.appendChild(e2); return;
    }
    var frag = document.createDocumentFragment();
    msgs.forEach(function (m) {
      var sent = S.folder === 'SENT';
      var who = sent ? (t('to') + ': ' + displayName(m.to)) : displayName(m.from);
      var seed = sent ? firstAddress(m.to) : firstAddress(m.from);
      var row = el('button', 'row' + (!sent && !m.seen ? ' unread' : ''));
      row.type = 'button'; row.setAttribute('role', 'listitem');
      row.appendChild(avatar(seed, sent ? displayName(m.to) : displayName(m.from)));
      var main = el('div', 'row-main');
      var top = el('div', 'row-top');
      top.appendChild(el('span', 'row-from', who || t('noSubject')));
      top.appendChild(el('span', 'row-date', formatDate(m.date)));
      main.appendChild(top);
      main.appendChild(el('div', 'row-subject', m.subject || t('noSubject')));
      if (m.snippet) main.appendChild(el('div', 'row-snippet', String(m.snippet).replace(/\s+/g, ' ').trim()));
      row.appendChild(main);
      row.appendChild(el('span', 'dot'));
      row.addEventListener('click', function () { openMessage(m); });
      frag.appendChild(row);
    });
    list.appendChild(frag);
    var canMore = !S.query && S.folder === 'INBOX' && S.messages.length >= S.limit && S.limit < MAX_LIMIT && S.messages.length < S.total;
    if (canMore) {
      var more = el('button', 'chip more', t('loadMore')); more.type = 'button';
      more.addEventListener('click', function () { S.limit = Math.min(MAX_LIMIT, S.limit + PAGE); load({ keep: true }); });
      list.appendChild(more);
    }
  }

  function cacheKey() { return 'cache.' + S.accountId + '.' + S.folder; }

  function load(opts) {
    opts = opts || {};
    if (!S.accountId) { renderList(); return Promise.resolve(); }
    var seq = ++S.seq, q = S.query.trim();
    S.loading = true;
    $('btn-refresh').classList.add('spin');
    if (!opts.keep) S.messages = S.messages.length && opts.silent ? S.messages : [];
    renderList();
    var call;
    if (S.folder === 'SENT') call = api('sentMessages', { id: S.accountId }).then(function (r) { return { messages: (r.sent || []).map(sentToMessage), total: (r.sent || []).length }; });
    else if (q && S.searchOK) {
      call = api('searchMessages', { id: S.accountId, folder: 'INBOX', limit: MAX_LIMIT, query: q }).catch(function (err) {
        if (isUnknownOp(err)) { S.searchOK = false; return api('listMessages', { id: S.accountId, folder: 'INBOX', limit: S.limit }); }
        throw err;
      });
    } else call = api('listMessages', { id: S.accountId, folder: 'INBOX', limit: S.limit });
    return call.then(function (r) {
      if (seq !== S.seq) return;
      S.messages = r.messages || []; S.total = r.total || S.messages.length;
      S.serverQuery = q && S.searchOK ? q.toLowerCase() : '';
      S.loading = false; S.offline = false; S.loadedAt = Date.now();
      banner($('banner'), '');
      if (!q && S.folder === 'INBOX') setJSON(cacheKey(), { at: Date.now(), total: S.total, messages: S.messages.slice(0, 30) });
    }).catch(function (err) {
      if (seq !== S.seq) return;
      S.loading = false;
      banner($('banner'), errorText(err), function () { load({}); });
    }).then(function () {
      if (seq !== S.seq) return;
      $('btn-refresh').classList.remove('spin');
      renderList();
    });
  }
  function sentToMessage(s) {
    return { uid: s.uid || '', folder: s.folder || '', from: s.from || '', to: s.to || '', subject: s.subject, date: s.date, snippet: s.body, seen: true, sentId: s.id };
  }

  function paintCache() {
    return getJSON(cacheKey()).then(function (c) {
      if (c && c.messages && !S.messages.length && S.folder === 'INBOX') { S.messages = c.messages; S.total = c.total || c.messages.length; renderList(); }
    });
  }

  function setAccount(id, quiet) {
    S.accountId = id; S.messages = []; S.query = ''; S.serverQuery = ''; S.limit = PAGE; S.total = 0;
    $('search').value = ''; $('search-clear').hidden = true;
    var a = currentAccount();
    $('account-name').textContent = a ? (a.name || a.username) : t('account');
    setJSON('prefs', { accountId: S.accountId, folder: S.folder });
    if (quiet) return Promise.resolve();
    return paintCache().then(function () { return load({ silent: true }); });
  }
  function setFolder(f) {
    if (f === S.folder) return;
    S.folder = f; S.messages = []; S.limit = PAGE; S.query = ''; S.serverQuery = '';
    $('search').value = ''; $('search-clear').hidden = true;
    setJSON('prefs', { accountId: S.accountId, folder: S.folder });
    renderList();
    paintCache().then(function () { return load({ silent: true }); });
  }

  /* ---------------------------------------------------------------- message */
  function openMessage(m) {
    S.current = { m: m, full: null, translated: false };
    S.htmlView = false;
    show('message', true);
    $('msg-scroll').scrollTop = 0;
    $('msg-subject').textContent = m.subject || t('noSubject');
    renderMeta(m);
    clear($('msg-body')); $('msg-body').textContent = m.snippet || t('loading');
    $('msg-body').hidden = false; $('msg-html').hidden = true;
    $('msg-attachments').hidden = true; $('msg-translation').hidden = true; $('msg-format').hidden = true;
    banner($('msg-banner'), '');
    var sent = S.folder === 'SENT';
    $('msg-reply').textContent = t('reply'); $('msg-translate').textContent = t('translate');
    $('msg-delete').hidden = sent; $('msg-unread').hidden = sent;
    $('msg-delete').setAttribute('aria-label', t('del'));
    $('msg-unread').setAttribute('aria-label', t('markUnread'));
    $('msg-back').setAttribute('aria-label', t('back'));
    clear($('msg-unread')).appendChild(svgPath(ICON_MAIL));
    $('msg-translate').hidden = !S.translateOK;
    if (!m.uid) { return; }
    var folder = sent ? m.folder : 'INBOX';
    api('getMessage', { id: S.accountId, uid: m.uid, folder: folder }).then(function (full) {
      if (!S.current || S.current.m !== m) return;
      S.current.full = full;
      renderMessageBody(full);
      if (!sent && !m.seen) {
        m.seen = true; renderTabs();
        api('setMessageSeen', { id: S.accountId, uid: m.uid, seen: true, folder: 'INBOX' }).catch(function () { m.seen = false; });
      }
    }).catch(function (err) {
      if (!S.current || S.current.m !== m) return;
      clear($('msg-body')).textContent = m.snippet || '';
      banner($('msg-banner'), errorText(err), function () { openMessage(m); });
    });
  }
  var ICON_MAIL = 'M4 6h16v12H4zM4 7l8 6 8-6';
  var ICON_SEARCH = 'M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM16 16l4 4';
  var ICON_CLIP = 'M20 11.5l-7.8 7.8a5 5 0 0 1-7-7l8-8a3.3 3.3 0 0 1 4.7 4.7l-8 8a1.7 1.7 0 0 1-2.4-2.4l7.3-7.3';
  function bigIcon(d) { var b = el('div', 'big'); b.appendChild(svgPath(d)); return b; }
  function svgPath(d, size) {
    var ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg');
    if (size) { s.style.width = size + 'px'; s.style.height = size + 'px'; }
    s.setAttribute('class', 'ico'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); s.appendChild(p); return s;
  }
  function renderMeta(m) {
    var meta = clear($('msg-meta'));
    var sent = S.folder === 'SENT';
    var who = parseAddress(sent ? m.to : m.from);
    meta.appendChild(avatar(who.addr, who.name || who.addr));
    var box = el('div', 'who');
    box.appendChild(el('b', null, (sent ? t('to') + ': ' : '') + (who.name || who.addr)));
    if (who.name) box.appendChild(el('span', null, who.addr));
    if (!sent && m.to) box.appendChild(el('span', null, t('to') + ': ' + String(m.to)));
    box.appendChild(el('span', null, formatDate(m.date, true)));
    meta.appendChild(box);
  }
  function renderMessageBody(full) {
    $('msg-subject').textContent = full.subject || S.current.m.subject || t('noSubject');
    var text = full.body || '', html = full.html || '';
    var body = $('msg-body');
    if (text.trim()) linkify(body, text.replace(/\r\n/g, '\n').replace(/\n{4,}/g, '\n\n\n'));
    else if (!html) body.textContent = '';
    S.htmlView = !text.trim() && !!html;
    applyView(text, html);
    var atts = full.attachments || [];
    var box = clear($('msg-attachments'));
    atts.forEach(function (a) {
      var chip = el('div', 'att');
      chip.appendChild(el('span', 'name', a.name));
      chip.appendChild(el('span', 'size', formatSize(a.size)));
      if (bridge.saveFile) {
        var b = el('button', null, t('save')); b.type = 'button';
        b.addEventListener('click', function () { downloadAttachment(a, b); });
        chip.appendChild(b);
      }
      box.appendChild(chip);
    });
    box.hidden = atts.length === 0;
  }
  function applyView(text, html) {
    var fmt = $('msg-format');
    var both = !!(text && text.trim() && html);
    fmt.hidden = !both;
    if (both) fmt.textContent = S.htmlView ? t('plain') : t('formatted');
    $('msg-body').hidden = S.htmlView;
    banner($('msg-banner'), S.htmlView && /<img[^>]+src\s*=\s*["']?\s*https?:/i.test(html) ? t('remoteBlocked') : '', null, true);
    var frame = $('msg-html');
    frame.hidden = !S.htmlView;
    if (S.htmlView) {
      var csp = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\">";
      var base = '<base target="_blank"><style>html{color-scheme:light}img:not([src^="data:"]){display:none!important}body{margin:10px;font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;word-break:break-word;overflow-wrap:anywhere}img,table{max-width:100%!important;height:auto}</style>';
      frame.srcdoc = csp + base + html;
      frame.onload = function () {
        try { var h = frame.contentDocument.documentElement.scrollHeight; if (h) frame.style.height = (h + 8) + 'px'; } catch (e) { frame.style.height = '70vh'; }
      };
    }
  }
  function closeMessage(fromPop) {
    S.current = null; show('list');
    if (!fromPop) { try { if (history.state && history.state.s === 'message') history.back(); } catch (e) {} }
    renderList();
  }

  function downloadAttachment(a, btn) {
    if (a.size > MAX_SAVE_BYTES) { toast(t('tooBigSave')); return; }
    var m = S.current && S.current.m; if (!m) return;
    btn.disabled = true; btn.textContent = t('loading');
    api('getAttachment', { id: S.accountId, uid: m.uid, folder: S.folder === 'SENT' ? m.folder : 'INBOX', index: a.index }).then(function (r) {
      return bridge.saveFile({ name: r.name || a.name, base64: r.content, mimeType: r.mime || 'application/octet-stream' });
    }).then(function (r) { if (r && r.saved) toast(t('saved')); })
      .catch(function (err) { toast(errorText(err)); })
      .then(function () { btn.disabled = false; btn.textContent = t('save'); });
  }

  $('msg-back').addEventListener('click', function () { closeMessage(false); });
  $('msg-format').addEventListener('click', function () {
    var f = S.current && S.current.full; if (!f) return;
    S.htmlView = !S.htmlView; applyView(f.body, f.html);
  });
  $('msg-unread').addEventListener('click', function () {
    var m = S.current && S.current.m; if (!m || !m.uid) return;
    api('setMessageSeen', { id: S.accountId, uid: m.uid, seen: false, folder: 'INBOX' }).then(function () {
      m.seen = false; toast(t('markUnread')); closeMessage(false);
    }).catch(function (err) { toast(errorText(err)); });
  });
  $('msg-delete').addEventListener('click', function () {
    var m = S.current && S.current.m; if (!m || !m.uid) return;
    confirmSheet(t('deleteTitle'), t('deleteBody'), [
      { label: t('cancel'), value: false },
      { label: t('del'), value: true, danger: true }
    ]).then(function (yes) {
      if (!yes) return;
      api('deleteMessage', { id: S.accountId, uid: m.uid, folder: 'INBOX' }).then(function () {
        S.messages = S.messages.filter(function (x) { return x !== m; });
        toast(t('deleted')); closeMessage(false);
      }).catch(function (err) { toast(errorText(err)); });
    });
  });
  $('msg-translate').addEventListener('click', function () {
    var cur = S.current; if (!cur) return;
    var box = $('msg-translation'), btn = $('msg-translate');
    if (cur.translated) { cur.translated = false; box.hidden = true; btn.textContent = t('translate'); return; }
    var text = (cur.full && cur.full.body) || cur.m.snippet || '';
    if (!text.trim()) return;
    btn.disabled = true; btn.textContent = t('translating');
    api('translate', { text: text.slice(0, 20000), targetLanguage: zh ? 'zh-CN' : 'en' }).then(function (r) {
      cur.translated = true;
      clear(box); box.appendChild(el('small', null, t('translation'))); box.appendChild(document.createTextNode(r.text || ''));
      box.hidden = false; btn.textContent = t('original');
    }).catch(function (err) {
      btn.textContent = t('translate');
      if (err && (err.code === 'TRANSLATION_UNAVAILABLE' || err.status === 503)) { S.translateOK = false; btn.hidden = true; toast(t('noTranslate')); }
      else toast(errorText(err));
    }).then(function () { btn.disabled = false; });
  });
  $('msg-reply').addEventListener('click', function () {
    var cur = S.current; if (!cur) return;
    var m = cur.m, full = cur.full || {};
    var addr = firstAddress(S.folder === 'SENT' ? m.to : m.from);
    var subj = String(m.subject || '');
    var quoted = String(full.body || m.snippet || '').split('\n').map(function (l) { return '> ' + l; }).join('\n');
    var head = (zh ? '在 ' : 'On ') + formatDate(m.date, true) + (zh ? '，' : ', ') + displayName(m.from) + (zh ? ' 写道：' : ' wrote:');
    openCompose({ to: addr, subject: /^(re|回复)\s*[:：]/i.test(subj) ? subj : 'Re: ' + subj, body: '\n\n' + head + '\n' + quoted, reply: true });
  });

  /* ---------------------------------------------------------------- compose */
  var contacts = [];
  function loadContacts() {
    contacts = [];
    if (!S.accountId) return;
    api('listContacts', { id: S.accountId }).then(function (r) { contacts = r.contacts || []; }).catch(function () {});
  }
  function composeEmpty() {
    return !$('cmp-to').value.trim() && !$('cmp-subject').value.trim() && !$('cmp-body').value.trim() && S.attachments.length === 0;
  }
  var saveLocal = debounce(function () {
    if (!S.compose || S.compose.reply) return;
    if (composeEmpty()) { store.remove('compose'); return; }
    setJSON('compose', { to: $('cmp-to').value, subject: $('cmp-subject').value, body: $('cmp-body').value, from: $('cmp-from').value });
  }, 500);

  function openCompose(init) {
    init = init || {};
    S.compose = { reply: !!init.reply }; S.attachments = [];
    var sel = clear($('cmp-from'));
    S.accounts.forEach(function (a) { var o = el('option', null, a.username || a.name); o.value = a.id; sel.appendChild(o); });
    sel.value = S.accountId;
    $('cmp-title').textContent = init.reply ? t('replyTitle') : t('compose');
    $('lbl-from').textContent = t('from'); $('lbl-to').textContent = t('to'); $('lbl-subject').textContent = t('subject');
    $('cmp-to').placeholder = t('toPh'); $('cmp-body').placeholder = t('bodyPh');
    $('cmp-send').textContent = t('send'); $('cmp-draft').textContent = t('draft'); $('cmp-draft').hidden = !S.draftOK;
    clear($('cmp-attach')).appendChild(svgPath(ICON_CLIP, 18)); $('cmp-attach').appendChild(document.createTextNode(t('attach'))); $('cmp-attach').hidden = !bridge.pickFiles;
    $('cmp-hint').textContent = bridge.pickFiles ? t('attachHint') : '';
    $('cmp-close').setAttribute('aria-label', t('cancel'));
    banner($('cmp-banner'), ''); $('cmp-suggest').hidden = true;
    $('cmp-to').value = init.to || ''; $('cmp-subject').value = init.subject || ''; $('cmp-body').value = init.body || '';
    renderFiles(); show('compose', true); growBody();
    loadContacts();
    if (!init.reply && !init.to && !init.subject && !init.body) {
      getJSON('compose').then(function (d) {
        if (!d || !S.compose || !composeEmpty()) return;
        $('cmp-to').value = d.to || ''; $('cmp-subject').value = d.subject || ''; $('cmp-body').value = d.body || '';
        if (d.from && S.accounts.some(function (a) { return a.id === d.from; })) $('cmp-from').value = d.from;
        growBody(); toast(t('restored'));
      });
    }
    setTimeout(function () { (init.reply ? $('cmp-body') : $('cmp-to')).focus(); if (init.reply) $('cmp-body').setSelectionRange(0, 0); }, 120);
  }
  function growBody() { var b = $('cmp-body'); b.style.height = 'auto'; b.style.height = Math.max(200, b.scrollHeight) + 'px'; }
  function attachTotal() { return S.attachments.reduce(function (n, f) { return n + (f.size || 0); }, 0); }
  function renderFiles() {
    var box = clear($('cmp-files'));
    S.attachments.forEach(function (f, i) {
      var chip = el('div', 'att');
      chip.appendChild(el('span', 'name', f.name)); chip.appendChild(el('span', 'size', formatSize(f.size)));
      var x = el('button', 'x', '✕'); x.type = 'button'; x.setAttribute('aria-label', t('del'));
      x.addEventListener('click', function () { S.attachments.splice(i, 1); renderFiles(); });
      chip.appendChild(x); box.appendChild(chip);
    });
    box.hidden = S.attachments.length === 0;
  }
  $('cmp-attach').addEventListener('click', function () {
    if (!bridge.pickFiles) return;
    bridge.pickFiles({ multiple: true }).then(function (files) {
      (files || []).forEach(function (f) {
        if (attachTotal() + (f.size || 0) > MAX_SEND_BYTES) { toast(t('attachBig')); return; }
        S.attachments.push({ name: f.name, size: f.size, base64: f.base64 });
      });
      renderFiles();
    }).catch(function (err) { toast(errorText(err)); });
  });
  ['cmp-to', 'cmp-subject'].forEach(function (id) { $(id).addEventListener('input', saveLocal); });
  $('cmp-body').addEventListener('input', function () { growBody(); saveLocal(); });
  $('cmp-from').addEventListener('change', function () { saveLocal(); });

  // Recipient suggestions from the saved contact list.
  $('cmp-to').addEventListener('input', function () {
    var box = clear($('cmp-suggest'));
    var token = $('cmp-to').value.split(/[,;，；]/).pop().trim().toLowerCase();
    if (token.length < 1) { box.hidden = true; return; }
    var hits = contacts.filter(function (c) { return (String(c.email) + ' ' + String(c.name || '')).toLowerCase().indexOf(token) >= 0; }).slice(0, 5);
    hits.forEach(function (c) {
      var b = el('button', null, c.name || c.email); b.type = 'button';
      if (c.name) b.appendChild(el('small', null, c.email));
      b.addEventListener('click', function () {
        var parts = $('cmp-to').value.split(/[,;，；]/); parts.pop();
        parts.push(c.email); $('cmp-to').value = parts.map(function (p) { return p.trim(); }).filter(Boolean).join(', ') + ', ';
        box.hidden = true; $('cmp-to').focus(); saveLocal();
      });
      box.appendChild(b);
    });
    box.hidden = hits.length === 0;
  });

  function payload() {
    return {
      id: $('cmp-from').value || S.accountId,
      to: $('cmp-to').value.split(/[,;，；\s]+/).map(function (s) { return s.trim(); }).filter(Boolean).join(', '),
      subject: $('cmp-subject').value, body: $('cmp-body').value,
      attachments: S.attachments.map(function (f) { return { name: f.name, content: f.base64 }; })
    };
  }
  function busy(on) {
    ['cmp-send', 'cmp-draft', 'cmp-attach'].forEach(function (id) { $(id).disabled = on; });
    $('cmp-send').textContent = on ? t('sending') : t('send');
  }
  function validEmail(s) { return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s); }

  function sendNow() {
    var p = payload();
    if (!p.to) { banner($('cmp-banner'), t('needTo')); return; }
    var bad = p.to.split(', ').filter(function (a) { return !validEmail(parseAddress(a).addr); })[0];
    if (bad) { banner($('cmp-banner'), t('badTo') + ' ' + bad); return; }
    if (!p.subject.trim() && !p.body.trim() && !p.attachments.length) { banner($('cmp-banner'), t('needBody')); return; }
    var go = function () {
      busy(true); banner($('cmp-banner'), '');
      api('sendMessage', p).then(function () {
        store.remove('compose'); S.compose = null; toast(t('sentOk'));
        leaveCompose(); if (S.folder === 'SENT') load({ silent: true });
      }).catch(function (err) { banner($('cmp-banner'), errorText(err), sendNow); })
        .then(function () { busy(false); });
    };
    if (!p.subject.trim()) {
      confirmSheet(t('noSubjQ'), '', [{ label: t('keepEditing'), value: false }, { label: t('sendAnyway'), value: true, primary: true }])
        .then(function (yes) { if (yes) go(); });
    } else go();
  }
  function saveDraftNow() {
    var p = payload();
    if (!p.subject.trim() && !p.body.trim() && !p.attachments.length) { banner($('cmp-banner'), t('needBody')); return; }
    busy(true); banner($('cmp-banner'), '');
    api('saveDraft', p).then(function () {
      store.remove('compose'); S.compose = null; toast(t('draftOk')); leaveCompose();
    }).catch(function (err) {
      if (isUnknownOp(err)) { S.draftOK = false; $('cmp-draft').hidden = true; banner($('cmp-banner'), t('draftNo')); }
      else banner($('cmp-banner'), errorText(err), saveDraftNow);
    }).then(function () { busy(false); });
  }
  function leaveCompose() {
    $('cmp-suggest').hidden = true; S.compose = null; S.attachments = [];
    show('list');
    try { if (history.state && history.state.s === 'compose') history.back(); } catch (e) {}
    renderList();
  }
  function requestCloseCompose(fromPop) {
    if (!S.compose) { leaveCompose(); return; }
    if (composeEmpty() || S.compose.reply && !$('cmp-body').value.replace(/[\s>]/g, '').length) { store.remove('compose'); leaveCompose(); return; }
    if (fromPop) { try { history.pushState({ s: 'compose' }, ''); } catch (e) {} }
    confirmSheet(t('leaveTitle'), S.compose.reply ? '' : t('leaveBody'), [
      { label: t('discard'), value: 'discard', danger: true },
      { label: S.compose.reply ? t('keepEditing') : t('keepDraft'), value: 'keep', primary: true }
    ]).then(function (v) {
      if (v === 'discard') { store.remove('compose'); leaveCompose(); }
      else if (v === 'keep' && !S.compose.reply) { saveLocal(); leaveCompose(); }
    });
  }
  $('cmp-close').addEventListener('click', function () { requestCloseCompose(false); });
  $('cmp-send').addEventListener('click', sendNow);
  $('cmp-draft').addEventListener('click', saveDraftNow);
  $('btn-compose').addEventListener('click', function () { openCompose({}); });

  // Keep the field in view when the keyboard opens (the App does not avoid it for us).
  if (window.visualViewport) {
    var onVV = function () {
      var kb = Math.max(0, window.innerHeight - window.visualViewport.height - window.visualViewport.offsetTop);
      document.documentElement.style.setProperty('--kb', kb > 80 ? kb + 'px' : '0px');
    };
    window.visualViewport.addEventListener('resize', onVV); window.visualViewport.addEventListener('scroll', onVV);
  }
  document.addEventListener('focusin', function (e) {
    if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName) && $('screen-compose').contains(e.target)) {
      setTimeout(function () { try { e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (x) {} }, 320);
    }
  });

  /* ------------------------------------------------------------- list events */
  $('btn-refresh').addEventListener('click', function () { load({ silent: true }); });
  $('tabs').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) setFolder(b.getAttribute('data-folder')); });
  $('btn-account').addEventListener('click', function () {
    openSheet(function (s, done) {
      s.appendChild(el('h2', null, t('account')));
      S.accounts.forEach(function (a) {
        var b = el('button', 'opt'); b.type = 'button';
        b.appendChild(avatar(a.username, a.name || a.username));
        var txt = el('div'); txt.appendChild(el('div', null, a.name || a.username));
        if (a.name && a.username && a.name !== a.username) txt.appendChild(el('small', null, a.username));
        b.appendChild(txt);
        if (a.id === S.accountId) b.appendChild(el('span', 'check', '✓'));
        b.addEventListener('click', function () { done(); if (a.id !== S.accountId) setAccount(a.id); });
        s.appendChild(b);
      });
    });
  });
  var onSearch = debounce(function () { S.query = $('search').value; $('search-clear').hidden = !S.query; renderList(); }, 120);
  $('search').addEventListener('input', onSearch);
  $('search').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); S.query = $('search').value; $('search').blur(); load({ silent: true }); }
  });
  $('search-clear').addEventListener('click', function () {
    var had = S.serverQuery; $('search').value = ''; S.query = ''; $('search-clear').hidden = true;
    if (had) load({ silent: true }); else renderList();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && S.lastScreen === 'list' && S.accountId && Date.now() - S.loadedAt > 60000) load({ silent: true });
  });

  /* ------------------------------------------------------------------- start */
  function start() {
    $('search').placeholder = t('search');
    $('btn-refresh').setAttribute('aria-label', t('refresh')); $('btn-compose').setAttribute('aria-label', t('write'));
    show('list'); renderTabs();
    $('list').appendChild(skeleton());
    getJSON('prefs').then(function (prefs) {
      if (prefs && prefs.folder === 'SENT') S.folder = 'SENT';
      return api('listAccounts').then(function (r) {
        S.accounts = r.accounts || [];
        var pick = S.accounts.filter(function (a) { return prefs && a.id === prefs.accountId; })[0] || S.accounts[0];
        if (!pick) { S.accountId = null; S.loading = false; renderList(); return; }
        return setAccount(pick.id);
      });
    }).catch(function (err) {
      S.loading = false;
      clear($('list'));
      banner($('banner'), errorText(err), start);
    });
  }
  window.__dshMail = { state: S };     // handy in the browser console while developing
  start();
})();
