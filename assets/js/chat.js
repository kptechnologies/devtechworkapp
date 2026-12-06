/* DevTech Staff Portal — real-time chat: direct messages between staff, and group chats made by management.
   "Live" is short polling: chat_sync runs every few seconds while this page is open (see inc/api_chat.php). */
(() => {
  const { $, $$, esc, api, toast, initials, isManagement, roleLabel, fmtDate } = App;

  const SYNC_MS = 2500;
  const TYPING_MS = 3000;

  const state = {
    ctx: null, chats: [], version: -1, open: null, members: [], messages: [], more: false,
    reads: {}, online: [], typing: [], timer: null, typedAt: 0, files: [], filter: '', syncing: false, lastListAt: 0,
  };

  const timeOf = (d) => new Date(String(d).replace(' ', 'T')).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dayKey = (d) => String(d).slice(0, 10);
  const dayLabel = (d) => {
    const k = dayKey(d);
    const t = new Date();
    const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    if (k === iso(t)) return 'Today';
    t.setDate(t.getDate() - 1);
    if (k === iso(t)) return 'Yesterday';
    return fmtDate ? fmtDate(k) : k;
  };
  const listTime = (d) => (dayLabel(d) === 'Today' ? timeOf(d) : dayLabel(d));
  /** Escape, then turn web links into clickable links and keep line breaks. */
  const richText = (s) => esc(s).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
  const avatar = (name, online, cls = '') => `<div class="chat-av ${cls}"><div class="avatar ${cls === 'sm' ? 'sm' : ''}">${esc(initials(name))}</div>${online ? '<span class="chat-on" title="Online"></span>' : ''}</div>`;
  const groupAv = (cls = '') => `<div class="chat-av ${cls}"><div class="avatar ${cls === 'sm' ? 'sm' : ''}" style="background:var(--info-soft);color:var(--info)"><i class="ti ti-users" style="font-size:16px"></i></div></div>`;
  const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

  /* ----------------------------------------------------------- page */
  async function chatView(ctx) {
    state.ctx = ctx;
    state.open = null;
    state.version = -1;
    ctx.el.innerHTML = `
      <div class="chat-wrap" id="chat-wrap">
        <aside class="chat-side">
          <div class="chat-side-head">
            <h2 style="flex:1">Chat</h2>
            <button class="btn primary sm" id="ch-new"><i class="ti ti-message-plus"></i>New</button>
          </div>
          <div class="chat-search"><i class="ti ti-search"></i><input id="ch-filter" placeholder="Search chats" autocomplete="off"></div>
          <div class="chat-list" id="ch-list">${App.loading()}</div>
        </aside>
        <section class="chat-main" id="ch-main">
          <div class="chat-blank">${App.empty('messages', 'Pick a chat', 'Or press New to message someone.')}</div>
        </section>
      </div>`;
    $('#ch-new', ctx.el).addEventListener('click', newChat);
    $('#ch-filter', ctx.el).addEventListener('input', (e) => { state.filter = e.target.value.trim().toLowerCase(); renderList(); });
    await syncNow(true);
    const id = +ctx.params.id || 0;
    if (id) await openChat(id);
    startLoop();
  }

  function alive() { return state.ctx && App.current === state.ctx && document.body.contains($('#chat-wrap')); }

  let loopId = 0;
  function startLoop() {
    clearTimeout(state.timer);
    const mine = ++loopId; // a newer chat page stops this loop
    const tick = async () => {
      if (mine !== loopId) return;
      if (!alive()) { state.ctx = null; return; }
      if (!document.hidden) await syncNow(false);
      if (mine === loopId) state.timer = setTimeout(tick, SYNC_MS);
    };
    state.timer = setTimeout(tick, SYNC_MS);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && alive()) syncNow(false); });

  /** One round of the live loop: new messages in the open chat, typing, reads, and the list when it changed. */
  async function syncNow(forceList) {
    if (state.syncing) return;
    state.syncing = true;
    try {
      const o = state.open;
      const lastId = state.messages.filter((m) => m.id > 0).reduce((a, m) => Math.max(a, m.id), 0);
      // Refresh the list every 30 s anyway, so online dots stay right.
      const wantList = forceList || Date.now() - state.lastListAt > 30000;
      const r = await api('chat_sync', { query: { id: o?.id || '', after: lastId, typing: Date.now() - state.typedAt < TYPING_MS ? 1 : '', version: state.version, list: wantList ? 1 : '' } });
      if (!alive() && !forceList) return;
      App.badges.chat = r.badge;
      setChatBadge(r.badge);
      if (r.items) { state.chats = r.items; state.lastListAt = Date.now(); renderList(); }
      state.version = r.version;
      if (o && state.open === o && r.messages) {
        const known = new Set(state.messages.map((m) => m.id));
        const fresh = r.messages.filter((m) => !known.has(m.id));
        let changed = fresh.length > 0;
        (r.deleted || []).forEach((id) => {
          const m = state.messages.find((x) => x.id === id);
          if (m && !m.deleted) { m.deleted = true; m.body = ''; m.files = []; changed = true; }
        });
        const readsChanged = JSON.stringify(r.reads) !== JSON.stringify(state.reads);
        const typingChanged = JSON.stringify(r.typing) !== JSON.stringify(state.typing);
        const onlineChanged = JSON.stringify(r.online) !== JSON.stringify(state.online);
        state.reads = r.reads; state.typing = r.typing; state.online = r.online;
        if (fresh.length) state.messages.push(...fresh);
        if (changed || readsChanged) renderMessages(fresh.length > 0);
        if (typingChanged || onlineChanged) renderStatus();
      }
    } catch (e) {
      if (e.status === 404 && state.open) { toast('You are no longer in this chat.', true); closeChat(); }
    } finally { state.syncing = false; }
  }

  function setChatBadge(n) {
    $$('[data-badge="chat"]').forEach((b) => { b.textContent = n; b.classList.toggle('hide', !n); });
    const d = $('#chat-dot');
    if (d) { d.textContent = n > 9 ? '9+' : n; d.classList.toggle('hide', !n); }
  }

  /* ----------------------------------------------------------- list */
  function renderList() {
    const el = $('#ch-list');
    if (!el) return;
    const items = state.chats.filter((c) => !state.filter || c.title.toLowerCase().includes(state.filter));
    if (!items.length) {
      el.innerHTML = state.filter ? '<p class="faint small" style="padding:16px">No chats match.</p>'
        : App.empty('message-off', 'No chats yet', 'Press New to start one.');
      return;
    }
    el.innerHTML = items.map((c) => `
      <button class="chat-item ${state.open?.id === c.id ? 'on' : ''}" data-chat="${c.id}">
        ${c.kind === 'group' ? groupAv() : avatar(c.title, c.online)}
        <div class="main-col">
          <div class="chat-item-top"><span class="t">${esc(c.title)}</span><span class="faint small">${c.last_message_id ? esc(listTime(c.last_at)) : ''}</span></div>
          <div class="chat-item-bot"><span class="s ${c.unread ? 'strong' : ''}">${c.last_message_id ? (c.last_mine ? 'You: ' : c.kind === 'group' && c.last_user_name ? esc(c.last_user_name.split(' ')[0]) + ': ' : '') + esc(c.preview) : `<i>${c.members} members</i>`}</span>
            ${c.unread ? `<span class="badge">${c.unread > 99 ? '99+' : c.unread}</span>` : ''}</div>
        </div>
      </button>`).join('');
    $$('[data-chat]', el).forEach((b) => b.addEventListener('click', () => {
      const id = +b.dataset.chat;
      if (state.open?.id === id) return;
      history.replaceState(null, '', '#/chat/' + id);
      openChat(id);
    }));
  }

  /* ----------------------------------------------------------- thread */
  async function openChat(id) {
    const main = $('#ch-main');
    if (!main) return;
    $('#chat-wrap')?.classList.add('has-open');
    main.innerHTML = App.loading();
    let r;
    try { r = await api('chat_get', { query: { id } }); } catch (e) { App.fail(e); closeChat(); return; }
    state.open = r.chat;
    state.members = r.members;
    state.messages = r.messages;
    state.more = r.more;
    state.reads = Object.fromEntries(r.members.map((m) => [m.id, m.last_read_id]));
    state.online = r.members.filter((m) => m.online).map((m) => m.id);
    state.typing = [];
    state.files = [];
    App.setTitle(r.chat.title);
    const c = r.chat;
    main.innerHTML = `
      <header class="chat-head">
        <button class="icon-btn chat-back" id="ch-back" aria-label="Back to chats"><i class="ti ti-arrow-left"></i></button>
        ${c.kind === 'group' ? groupAv('sm') : avatar(c.title, false, 'sm')}
        <div class="main-col" style="min-width:0"><div class="t" style="font-weight:600">${esc(c.title)}</div><div class="s faint small" id="ch-status"></div></div>
        ${c.kind === 'group' ? '<button class="icon-btn" id="ch-info" aria-label="Group details" title="Group details"><i class="ti ti-info-circle"></i></button>' : ''}
      </header>
      <div class="chat-msgs" id="ch-msgs"></div>
      ${c.can_send ? `<form class="chat-compose" id="ch-form" autocomplete="off">
        <div class="chat-files hide" id="ch-files"></div>
        <div class="chat-compose-row">
          <label class="icon-btn" title="Attach photos or files" aria-label="Attach files"><i class="ti ti-paperclip"></i>
            <input type="file" id="ch-file" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx" hidden></label>
          <textarea id="ch-text" rows="1" placeholder="Type a message" maxlength="4000"></textarea>
          <button class="btn primary chat-send" type="submit" aria-label="Send"><i class="ti ti-send"></i></button>
        </div></form>`
        : '<div class="chat-compose faint small" style="text-align:center;padding:14px">This person\'s account is deactivated, so you can\'t message them.</div>'}`;
    $('#ch-back', main).addEventListener('click', () => { history.replaceState(null, '', '#/chat'); closeChat(); });
    $('#ch-info', main)?.addEventListener('click', groupInfo);
    const msgs = $('#ch-msgs', main);
    msgs.addEventListener('scroll', () => { if (msgs.scrollTop < 60 && state.more && !state.loadingOlder) loadOlder(); });
    msgs.addEventListener('click', onMessageClick);
    if (c.can_send) wireComposer(main);
    state.forceBottom = true;
    renderMessages(true);
    renderStatus();
    renderList();
    // Opening the chat read it: drop its unread count straight away.
    const item = state.chats.find((x) => x.id === c.id);
    if (item && item.unread) { item.unread = 0; renderList(); }
    if (matchMedia('(min-width: 861px)').matches) $('#ch-text', main)?.focus();
  }

  function closeChat() {
    state.open = null;
    state.messages = [];
    $('#chat-wrap')?.classList.remove('has-open');
    const main = $('#ch-main');
    if (main) main.innerHTML = `<div class="chat-blank">${App.empty('messages', 'Pick a chat', 'Or press New to message someone.')}</div>`;
    App.setTitle('Chat');
    renderList();
  }

  function renderStatus() {
    const el = $('#ch-status');
    if (!el || !state.open) return;
    const me = App.user.id;
    if (state.typing.length) {
      el.innerHTML = `<span class="chat-typing">${esc(state.open.kind === 'group' ? state.typing.map((n) => n.split(' ')[0]).join(', ') + (state.typing.length > 1 ? ' are' : ' is') + ' typing' : 'typing')}<i>.</i><i>.</i><i>.</i></span>`;
      return;
    }
    if (state.open.kind === 'direct') {
      const o = state.open.other;
      const on = o && state.online.includes(o.id);
      el.innerHTML = on ? '<span style="color:var(--in)">● Online</span>' : esc(o ? roleLabel(o.role) + (o.job_title ? ' · ' + o.job_title : '') : '');
    } else {
      const n = state.members.length;
      const on = state.online.filter((id) => id !== me).length;
      el.textContent = `${n} members${on ? ` · ${on} online` : ''}`;
    }
  }

  function seenLabel(m) {
    if (m.id <= 0) return '<i class="ti ti-clock" title="Sending"></i>';
    const others = state.members.filter((x) => x.id !== App.user.id);
    const seen = others.filter((x) => (state.reads[x.id] || 0) >= m.id);
    if (state.open.kind === 'direct') {
      return seen.length ? '<i class="ti ti-checks chat-seen" title="Seen"></i>' : '<i class="ti ti-check" title="Sent"></i>';
    }
    if (!seen.length) return '<i class="ti ti-check" title="Sent"></i>';
    return `<i class="ti ti-checks chat-seen" title="Seen by ${esc(seen.map((x) => x.name).join(', '))}"></i>`;
  }

  function fileHtml(f) {
    // Still uploading: a local preview of a photo, or just the file name.
    if (!f.id) {
      return f.preview ? `<span class="chat-img"><img src="${f.preview}" alt=""></span>` : `<span class="chat-file"><i class="ti ti-file"></i><span>${esc(f.name)}</span></span>`;
    }
    const url = `file.php?id=${f.id}`;
    if (f.thumb || (f.mime || '').startsWith('image/')) {
      return `<a class="chat-img" href="${url}" data-full="${url}" target="_blank" rel="noopener"><img src="${url}${f.thumb ? '&thumb=1' : ''}" alt="${esc(f.name)}" loading="lazy"></a>`;
    }
    return `<a class="chat-file" href="${url}${(f.mime || '') === 'application/pdf' ? '' : '&download=1'}" target="_blank" rel="noopener"><i class="ti ti-file-${(f.mime || '').includes('pdf') ? 'type-pdf' : 'description'}"></i><span>${esc(f.name)}<br><span class="faint small">${esc(fmtSize(f.size || 0))}</span></span></a>`;
  }

  /** Draw the thread. stick: true keeps the newest message in view if the reader was already near it; 'keep' holds the view
      steady after older messages are added on top; false leaves the scroll where it is. */
  function renderMessages(stick) {
    const el = $('#ch-msgs');
    if (!el) return;
    const me = App.user.id;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    let html = state.more ? '<div class="chat-more faint small">Scroll up for older messages</div>' : '';
    if (!state.messages.length) html += `<div class="chat-blank">${App.empty('message-circle', 'No messages yet', 'Say hello 👋')}</div>`;
    let prevDay = '';
    let prevUser = 0;
    let prevAt = 0;
    state.messages.forEach((m) => {
      const day = dayKey(m.created_at);
      if (day !== prevDay) { html += `<div class="chat-day"><span>${esc(dayLabel(m.created_at))}</span></div>`; prevUser = 0; }
      const at = new Date(String(m.created_at).replace(' ', 'T')).getTime();
      const mine = m.user_id === me;
      const joined = prevUser === m.user_id && at - prevAt < 5 * 60000;
      const showName = !mine && state.open.kind === 'group' && !joined;
      const canDelete = !m.deleted && m.id > 0 && (mine || App.user.role === 'admin');
      html += `<div class="chat-msg ${mine ? 'mine' : ''} ${joined ? 'joined' : ''} ${m.failed ? 'failed' : ''}" data-msg="${m.id}">
        <div class="chat-bubble">
          ${showName ? `<div class="chat-name">${esc(m.user_name)}</div>` : ''}
          ${m.deleted ? '<div class="faint" style="font-style:italic"><i class="ti ti-ban" style="font-size:14px"></i> Message deleted</div>'
            : `${(m.files || []).length ? `<div class="chat-attach">${m.files.map(fileHtml).join('')}</div>` : ''}${m.body ? `<div class="chat-text">${richText(m.body)}</div>` : ''}`}
          <div class="chat-meta">${esc(timeOf(m.created_at))}${mine && !m.deleted ? ' ' + seenLabel(m) : ''}${m.failed ? ' <span class="bad">Not sent · tap to retry</span>' : ''}</div>
        </div>
        ${canDelete ? `<button class="chat-del" data-del="${m.id}" title="Delete message" aria-label="Delete message"><i class="ti ti-trash"></i></button>` : ''}
      </div>`;
      prevDay = day; prevUser = m.user_id; prevAt = at;
    });
    const prevHeight = el.scrollHeight;
    const prevTop = el.scrollTop;
    el.innerHTML = html;
    const toEnd = stick === true && (nearBottom || state.forceBottom);
    state.forceBottom = false;
    if (stick === 'keep') el.scrollTop = el.scrollHeight - prevHeight + prevTop;
    else if (toEnd) {
      el.scrollTop = el.scrollHeight;
      // Photos load after the first paint: keep the newest message in view while they do.
      $$('img', el).forEach((img) => { if (!img.complete) img.addEventListener('load', () => { el.scrollTop = el.scrollHeight; }, { once: true }); });
    } else el.scrollTop = prevTop;
  }

  async function loadOlder() {
    const first = state.messages.find((m) => m.id > 0);
    if (!first || !state.open) return;
    state.loadingOlder = true;
    const o = state.open;
    try {
      const r = await api('chat_get', { query: { id: o.id, before: first.id } });
      if (state.open !== o) return;
      state.messages = r.messages.concat(state.messages);
      state.more = r.more;
      renderMessages('keep');
    } catch (e) { App.fail(e); } finally { state.loadingOlder = false; }
  }

  async function onMessageClick(e) {
    const img = e.target.closest('[data-full]');
    if (img && App.lightbox) { e.preventDefault(); App.lightbox(img.dataset.full); return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      const id = +del.dataset.del;
      const ok = await App.confirm('Delete this message?', 'It is removed for everyone in the chat.', { ok: 'Delete', danger: true });
      if (!ok) return;
      try {
        await api('chat_message_delete', { data: { id } });
        const m = state.messages.find((x) => x.id === id);
        if (m) { m.deleted = true; m.body = ''; m.files = []; }
        renderMessages(false);
        syncNow(true);
      } catch (err) { App.fail(err); }
      return;
    }
    const failed = e.target.closest('.chat-msg.failed');
    if (failed) {
      const m = state.messages.find((x) => String(x.id) === failed.dataset.msg);
      if (m) { state.messages = state.messages.filter((x) => x !== m); send(m.body, m.rawFiles || []); }
    }
  }

  /* ----------------------------------------------------------- composer */
  function wireComposer(main) {
    const form = $('#ch-form', main);
    const ta = $('#ch-text', main);
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; };
    ta.addEventListener('input', () => { grow(); if (ta.value.trim()) state.typedAt = Date.now(); });
    ta.addEventListener('keydown', (e) => {
      // Enter sends on a computer; on a phone the Enter key makes a new line and the button sends.
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover)').matches) { e.preventDefault(); form.requestSubmit(); }
    });
    ta.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) { e.preventDefault(); addFiles(files); }
    });
    $('#ch-file', main).addEventListener('change', (e) => { addFiles([...e.target.files]); e.target.value = ''; });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const body = ta.value.trim();
      if (!body && !state.files.length) return;
      send(body, state.files);
      ta.value = '';
      state.files = [];
      state.typedAt = 0;
      renderFiles();
      grow();
      ta.focus();
    });
  }

  function addFiles(files) {
    const max = App.cfg.max_files || 6;
    const mb = App.cfg.max_mb || 8;
    files.forEach((f) => {
      if (state.files.length >= max) { toast(`Up to ${max} files at a time.`, true); return; }
      if (f.size > mb * 1048576) { toast(`${f.name} is larger than ${mb}MB.`, true); return; }
      state.files.push(f);
    });
    renderFiles();
  }

  function renderFiles() {
    const el = $('#ch-files');
    if (!el) return;
    el.classList.toggle('hide', !state.files.length);
    el.innerHTML = state.files.map((f, i) => `<span class="chip"><i class="ti ti-${f.type.startsWith('image/') ? 'photo' : 'file'}"></i>${esc(f.name.length > 24 ? f.name.slice(0, 22) + '…' : f.name)}
      <button type="button" data-rm="${i}" aria-label="Remove"><i class="ti ti-x"></i></button></span>`).join('');
    $$('[data-rm]', el).forEach((b) => b.addEventListener('click', () => { state.files.splice(+b.dataset.rm, 1); renderFiles(); }));
  }

  let tempId = 0;
  /** Show the message straight away, then swap in the saved one when the server answers. */
  async function send(body, files) {
    const o = state.open;
    if (!o) return;
    const temp = {
      id: --tempId, user_id: App.user.id, user_name: App.user.name, body, deleted: false, rawFiles: files,
      files: files.map((f) => ({ id: 0, name: f.name, mime: f.type, size: f.size })), created_at: nowStamp(),
    };
    // Local previews of photos while they upload.
    temp.files = temp.files.map((x, i) => (files[i].type.startsWith('image/') ? { ...x, preview: URL.createObjectURL(files[i]) } : x));
    state.messages.push(temp);
    state.forceBottom = true;
    renderMessages(true);
    try {
      const r = await api('chat_send', { data: { id: o.id, body }, files: files.map((f) => ({ field: 'files[]', file: f })) });
      if (state.open !== o) return;
      const i = state.messages.indexOf(temp);
      // The live loop may already have brought the saved message in.
      if (state.messages.some((m) => m.id === r.message.id)) state.messages.splice(i, 1);
      else state.messages[i] = r.message;
      state.forceBottom = true;
      renderMessages(true);
      syncNow(true);
    } catch (e) {
      temp.failed = true;
      renderMessages(true);
      App.fail(e);
    }
  }

  function nowStamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  /* ----------------------------------------------------------- new chat / groups */
  async function newChat() {
    let r;
    try { r = await api('chat_people'); } catch (e) { App.fail(e); return; }
    const people = r.items;
    const row = (u, pick) => `<label class="chat-person" data-name="${esc(u.name.toLowerCase())}">
      ${pick ? `<input type="checkbox" name="user_ids" data-multi="1" value="${u.id}">` : ''}
      ${avatar(u.name, u.online, 'sm')}
      <div class="main-col"><div class="t">${esc(u.name)}</div><div class="s faint small">${esc(roleLabel(u.role))}${u.job_title ? ' · ' + esc(u.job_title) : u.location ? ' · ' + esc(u.location) : ''}</div></div>
      ${pick ? '' : `<button type="button" class="btn sm" data-dm="${u.id}"><i class="ti ti-message"></i>Chat</button>`}</label>`;
    const el = App.modal('New chat', `
      ${r.can_group ? `<div class="seg" id="nc-tabs" style="margin-bottom:12px"><button class="on" data-t="dm"><i class="ti ti-user"></i> Message someone</button><button data-t="group"><i class="ti ti-users"></i> New group</button></div>` : ''}
      <div id="nc-dm">
        <div class="chat-search" style="margin:0 0 8px"><i class="ti ti-search"></i><input id="nc-q" placeholder="Search people" autofocus></div>
        <div class="chat-people">${people.length ? people.map((u) => row(u, false)).join('') : '<p class="faint">There is nobody else in the portal yet.</p>'}</div>
      </div>
      ${r.can_group ? `<form id="nc-group" class="hide" novalidate>
        <div class="field" data-field="name"><label for="nc-name">Group name <span class="req">*</span></label><input id="nc-name" name="name" maxlength="120" placeholder="e.g. Lagos field team"></div>
        <div class="field" data-field="user_ids"><div class="label">Members</div>
          <div class="chat-search" style="margin:0 0 8px"><i class="ti ti-search"></i><input id="nc-gq" placeholder="Search people"></div>
          <div class="chat-people">${people.map((u) => row(u, true)).join('')}</div></div>
      </form>` : ''}`,
    r.can_group ? '<button class="btn ghost" data-close>Cancel</button><button class="btn primary hide" id="nc-create"><i class="ti ti-users-plus"></i>Create group</button>' : '<button class="btn ghost" data-close>Close</button>');
    const filterRows = (input, scope) => input?.addEventListener('input', () => {
      const v = input.value.trim().toLowerCase();
      $$('.chat-person', scope).forEach((x) => x.classList.toggle('hide', !!v && !x.dataset.name.includes(v)));
    });
    filterRows($('#nc-q', el), $('#nc-dm', el));
    filterRows($('#nc-gq', el), $('#nc-group', el));
    $$('[data-dm]', el).forEach((b) => b.addEventListener('click', async () => {
      try {
        const res = await App.busy(b, () => api('chat_direct', { data: { user_id: +b.dataset.dm } }));
        App.closeTop();
        await goChat(res.id);
      } catch (e) { App.fail(e); }
    }));
    $$('#nc-tabs button', el).forEach((b) => b.addEventListener('click', () => {
      $$('#nc-tabs button', el).forEach((x) => x.classList.toggle('on', x === b));
      const g = b.dataset.t === 'group';
      $('#nc-dm', el).classList.toggle('hide', g);
      $('#nc-group', el).classList.toggle('hide', !g);
      $('#nc-create', el).classList.toggle('hide', !g);
    }));
    $('#nc-create', el)?.addEventListener('click', async (e) => {
      const form = $('#nc-group', el);
      const d = App.formData(form);
      d.user_ids = [].concat(d.user_ids || []).map(Number);
      try {
        const res = await App.busy(e.currentTarget, () => api('chat_group_create', { data: d }));
        App.closeTop();
        toast('Group created');
        await goChat(res.id);
      } catch (err) { App.showErrors(form, err.fields); App.fail(err); }
    });
  }

  async function goChat(id) {
    history.replaceState(null, '', '#/chat/' + id);
    await syncNow(true);
    await openChat(id);
  }

  async function groupInfo() {
    const c = state.open;
    if (!c) return;
    const me = App.user.id;
    const el = App.drawer(esc(c.title), '');
    const body = $('.drawer-body', el) || el;
    body.innerHTML = `
      ${c.can_manage ? `<div class="field"><label for="gi-name">Group name</label><div style="display:flex;gap:8px"><input id="gi-name" value="${esc(c.title)}" maxlength="120"><button class="btn" id="gi-rename">Save</button></div></div>` : ''}
      <div class="sec-title">${state.members.length} members</div>
      <div class="chat-people">${state.members.map((m) => `<div class="chat-person">
        ${avatar(m.name, state.online.includes(m.id), 'sm')}
        <div class="main-col"><div class="t">${esc(m.name)}${m.id === me ? ' <span class="faint small">(you)</span>' : ''}${m.id === c.created_by ? ' <span class="pill brand" style="padding:0 6px">Group admin</span>' : ''}</div>
          <div class="s faint small">${esc(roleLabel(m.role))}${m.job_title ? ' · ' + esc(m.job_title) : ''}</div></div>
        ${c.can_manage && m.id !== me && m.id !== c.created_by ? `<button class="btn ghost sm" data-rm="${m.id}" title="Remove from group"><i class="ti ti-user-minus"></i></button>` : ''}
      </div>`).join('')}</div>
      ${c.can_manage ? '<button class="btn" id="gi-add" style="margin-top:12px"><i class="ti ti-user-plus"></i>Add people</button>' : ''}
      ${c.created_by !== me ? '<button class="btn danger" id="gi-leave" style="margin-top:12px"><i class="ti ti-logout"></i>Leave group</button>' : ''}`;
    const refresh = async () => { App.closeTop(); await syncNow(true); await openChat(c.id); };
    $('#gi-rename', body)?.addEventListener('click', async (e) => {
      try { await App.busy(e.currentTarget, () => api('chat_group_update', { data: { id: c.id, name: $('#gi-name', body).value } })); toast('Group renamed'); refresh(); } catch (err) { App.fail(err); }
    });
    $$('[data-rm]', body).forEach((b) => b.addEventListener('click', async () => {
      const m = state.members.find((x) => x.id === +b.dataset.rm);
      const ok = await App.confirm(`Remove ${m?.name || 'this person'}?`, 'They stop seeing this group.', { ok: 'Remove', danger: true });
      if (!ok) return;
      try { await App.busy(b, () => api('chat_group_update', { data: { id: c.id, remove: [+b.dataset.rm] } })); toast('Removed'); refresh(); } catch (err) { App.fail(err); }
    }));
    $('#gi-add', body)?.addEventListener('click', async () => {
      let r;
      try { r = await api('chat_people'); } catch (e) { App.fail(e); return; }
      const inGroup = new Set(state.members.map((m) => m.id));
      const pick = r.items.filter((u) => !inGroup.has(u.id));
      const m = App.modal('Add people', pick.length ? `<form id="ga-form"><div class="chat-people">${pick.map((u) => `<label class="chat-person"><input type="checkbox" name="add" data-multi="1" value="${u.id}">${avatar(u.name, u.online, 'sm')}<div class="main-col"><div class="t">${esc(u.name)}</div><div class="s faint small">${esc(roleLabel(u.role))}</div></div></label>`).join('')}</div></form>`
        : '<p class="faint">Everyone is already in this group.</p>',
      `<button class="btn ghost" data-close>Cancel</button>${pick.length ? '<button class="btn primary" id="ga-ok">Add</button>' : ''}`);
      $('#ga-ok', m)?.addEventListener('click', async (e) => {
        const add = [].concat(App.formData($('#ga-form', m)).add || []).map(Number);
        if (!add.length) { toast('Pick at least one person.', true); return; }
        try { await App.busy(e.currentTarget, () => api('chat_group_update', { data: { id: c.id, add } })); App.closeTop(); toast('Added'); refresh(); } catch (err) { App.fail(err); }
      });
    });
    $('#gi-leave', body)?.addEventListener('click', async () => {
      const ok = await App.confirm('Leave this group?', 'You stop getting its messages. Someone has to add you back to rejoin.', { ok: 'Leave', danger: true });
      if (!ok) return;
      try { await api('chat_leave', { data: { id: c.id } }); App.closeTop(); toast('You left the group'); history.replaceState(null, '', '#/chat'); closeChat(); syncNow(true); } catch (err) { App.fail(err); }
    });
  }

  App.setChatBadge = setChatBadge;
  App.route('chat', chatView, { title: 'Chat' });
  App.route('chat/:id', chatView, { title: 'Chat', nav: 'chat' });
})();
