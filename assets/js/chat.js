/* DevTech Staff Portal — real-time chat: direct messages between staff, and group chats made by management.
   "Live" is short polling: chat_sync runs every few seconds while this page is open (see inc/api_chat.php). */
(() => {
  const { $, $$, esc, api, toast, initials, isManagement, roleLabel, fmtDate } = App;

  const SYNC_MS = 2500;
  const TYPING_MS = 3000;
  const REC_MAX_S = 5 * 60; // longest voice message

  const state = {
    ctx: null, chats: [], version: -1, open: null, members: [], messages: [], more: false,
    reads: {}, online: [], typing: [], timer: null, typedAt: 0, files: [], filter: '', syncing: false, lastListAt: 0, rec: null, info: null,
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
  const whenAt = (d) => `${dayLabel(d)}, ${timeOf(d)}`;
  const msOf = (d) => new Date(String(d).replace(' ', 'T')).getTime();
  /** How long after a message was sent someone read it. */
  const readLater = (sent, read) => {
    const min = Math.round((msOf(read) - msOf(sent)) / 60000);
    if (min < 1) return 'within a minute';
    if (min < 60) return `${min} min later`;
    const h = Math.round(min / 60);
    if (h < 24) return `${h} hr${h > 1 ? 's' : ''} later`;
    const d = Math.round(h / 24);
    return `${d} day${d > 1 ? 's' : ''} later`;
  };
  const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g;
  /* WhatsApp-style *bold* and _italic_. The marks must hug the words ("* not this *"), sit on one line, and not be
     inside a word (so snake_case_names and 2*3*4 stay as typed). */
  const BOLD_RE = /(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g;
  const ITALIC_RE = /(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?![\w_])/g;
  /** Bold and italic on already-escaped text. */
  const fmtMarks = (h) => h.replace(BOLD_RE, '$1<b>$2</b>').replace(ITALIC_RE, '$1<i>$2</i>');
  /** The same marks taken off, for one-line previews in the chat list. */
  const plainMarks = (t) => String(t || '').replace(BOLD_RE, '$1$2').replace(ITALIC_RE, '$1$2');
  /** Escape, make web links clickable, and apply bold/italic outside the links (a link's underscores are left alone). */
  const richText = (s) => esc(s).split(URL_RE)
    .map((part, i) => (i % 2 ? `<a href="${part}" target="_blank" rel="noopener noreferrer">${part}</a>` : fmtMarks(part))).join('');
  const avatar = (name, online, cls = '') => `<div class="chat-av ${cls}"><div class="avatar ${cls === 'sm' ? 'sm' : ''}">${esc(initials(name))}</div>${online ? '<span class="chat-on" title="Online"></span>' : ''}</div>`;
  const groupAv = (cls = '') => `<div class="chat-av ${cls}"><div class="avatar ${cls === 'sm' ? 'sm' : ''}" style="background:var(--info-soft);color:var(--info)"><i class="ti ti-users" style="font-size:16px"></i></div></div>`;
  const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const fmtDur = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const isAudio = (f) => (f.mime || f.type || '').startsWith('audio/');
  const isImage = (f) => (f.mime || f.type || '').startsWith('image/');
  /** Voice messages recorded in the chat are named voice-note-….; the server goes by the same name (chat_preview_text). */
  const isVoice = (f) => /^voice-note/i.test(f.name || '');
  const previews = new WeakMap();
  const previewUrl = (file) => { if (!previews.has(file)) previews.set(file, URL.createObjectURL(file)); return previews.get(file); };
  const canRecord = () => !!(window.MediaRecorder && navigator.mediaDevices?.getUserMedia && window.isSecureContext);
  const soundOn = () => App.store.get('dt-chat-sound') !== 'off';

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
            ${isManagement() ? '<button class="icon-btn" id="ch-log" title="Read log: when each person read group messages" aria-label="Read log"><i class="ti ti-eye-check"></i></button>' : ''}
            <button class="icon-btn" id="ch-sound"></button>
            <button class="btn primary sm" id="ch-new"><i class="ti ti-message-plus"></i>New</button>
          </div>
          <div id="ch-push"></div>
          <div class="chat-search"><i class="ti ti-search"></i><input id="ch-filter" placeholder="Search chats" autocomplete="off"></div>
          <div class="chat-list" id="ch-list">${App.loading()}</div>
        </aside>
        <section class="chat-main" id="ch-main">
          <div class="chat-blank">${App.empty('messages', 'Pick a chat', 'Or press New to message someone.')}</div>
        </section>
      </div>`;
    $('#ch-new', ctx.el).addEventListener('click', newChat);
    $('#ch-log', ctx.el)?.addEventListener('click', () => readLog());
    $('#ch-filter', ctx.el).addEventListener('input', (e) => { state.filter = e.target.value.trim().toLowerCase(); renderList(); });
    const snd = $('#ch-sound', ctx.el);
    const drawSound = () => {
      snd.innerHTML = `<i class="ti ti-${soundOn() ? 'volume' : 'volume-off'}"></i>`;
      snd.title = soundOn() ? 'Message sounds are on' : 'Message sounds are off';
      snd.setAttribute('aria-label', snd.title);
    };
    drawSound();
    snd.addEventListener('click', () => {
      App.store.set('dt-chat-sound', soundOn() ? 'off' : 'on');
      drawSound();
      toast(soundOn() ? 'Message sounds on' : 'Message sounds off');
      if (soundOn()) { unlockSound(); ding(); }
    });
    pushPrompt($('#ch-push', ctx.el));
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
      if (!alive()) { state.ctx = null; stopRecording(false); return; }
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
      chatAlert(r.alert);
      if ('call' in r) App.callIncoming?.(r.call);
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
        if (state.info && !document.body.contains(state.info.el)) state.info = null;
        if (readsChanged && state.info) state.info.load().catch(() => {});
      }
    } catch (e) {
      if (e.status === 404 && state.open) { toast('You are no longer in this chat.', true); closeChat(); }
    } finally { state.syncing = false; }
  }

  let lastBadge = -1;
  function setChatBadge(n) {
    $$('[data-badge="chat"]').forEach((b) => { b.textContent = n > 99 ? '99+' : n; b.classList.toggle('hide', !n); });
    const d = $('#chat-dot');
    if (d) { d.textContent = n > 9 ? '9+' : n; d.classList.toggle('hide', !n); }
    if (n === lastBadge) return;
    lastBadge = n;
    // Unread chats in the browser tab's title, and on the home screen icon when the portal is installed as an app.
    const base = App.cfg?.app_name || 'Staff portal';
    document.title = n ? `(${n}) ${base}` : base;
    if ('setAppBadge' in navigator) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  }

  /* ----------------------------------------------------------- alerts */
  // Wherever the person is in the portal, a new message pops up at the top with a sound (pulse and chat_sync both bring
  // the newest unread message). Phone alerts for when the portal is closed come from the server (push_to_users).
  let alerted = { uid: 0, id: null }; // id null: not checked yet, so messages already waiting at sign-in don't pop up
  function chatAlert(a) {
    if (!App.user) return;
    if (alerted.uid !== App.user.id) alerted = { uid: App.user.id, id: null };
    if (alerted.id === null) { alerted.id = a ? a.id : 0; return; }
    if (!a || a.id <= alerted.id) return;
    alerted.id = a.id;
    // Already reading that chat: the message just appears.
    if (!document.hidden && alive() && state.open?.id === a.chat_id) return;
    popAlert(a);
    if (soundOn()) { ding(); navigator.vibrate?.([70, 50, 70]); }
  }

  let popTimer = 0;
  function popAlert(a) {
    let el = $('#chat-pop');
    if (!el) {
      el = document.createElement('div');
      el.id = 'chat-pop';
      el.className = 'chat-pop';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.innerHTML = `<button type="button" class="chat-pop-main">${a.group ? groupAv() : avatar(a.from, false)}
        <span class="main-col"><span class="t">${esc(a.from)}${a.group ? ` <span class="faint">· ${esc(a.group)}</span>` : ''}</span>
        <span class="s">${esc(a.text || 'New message')}</span></span></button>
      <button type="button" class="chat-pop-x" aria-label="Dismiss"><i class="ti ti-x"></i></button>`;
    const hide = () => { clearTimeout(popTimer); el.classList.remove('show'); };
    $('.chat-pop-main', el).addEventListener('click', () => { hide(); App.go('chat/' + a.chat_id); });
    $('.chat-pop-x', el).addEventListener('click', hide);
    el.classList.remove('show');
    void el.offsetWidth; // restart the slide-in
    el.classList.add('show');
    clearTimeout(popTimer);
    popTimer = setTimeout(hide, 7000);
  }

  // Browsers only allow sound after the person has tapped or typed on the page, so the sound is set up on the first tap.
  let actx = null;
  function unlockSound() {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
    } catch { /* no sound on this browser */ }
  }
  ['pointerdown', 'keydown'].forEach((t) => document.addEventListener(t, unlockSound, { once: true, capture: true }));
  /** A short two-note chime. */
  function ding() {
    if (!actx || actx.state !== 'running') return;
    const t = actx.currentTime;
    [[880, 0], [1320, 0.13]].forEach(([freq, at]) => {
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t + at);
      g.gain.exponentialRampToValueAtTime(0.22, t + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.38);
      o.connect(g).connect(actx.destination);
      o.start(t + at);
      o.stop(t + at + 0.4);
    });
  }

  // The service worker skips the phone alert when the portal is on screen and tells the page instead: check straight away.
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (!e.data?.chat || !App.user) return;
    if (alive()) syncNow(true); else App.poll?.();
  });

  /** On the chat page: a nudge to turn on phone alerts for messages, until it's on or dismissed. */
  async function pushPrompt(el) {
    if (!el || !App.pushState || App.store.get('dt-chat-push-nudge') === 'no') return;
    const st = await App.pushState();
    if (!['off', 'install'].includes(st)) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="chat-push"><i class="ti ti-bell-ringing"></i>
      <span>${st === 'install' ? 'For message alerts on this iPhone, tap <b>Share</b> → <b>Add to Home Screen</b> and open the portal from there.' : 'Get an alert on this device when someone messages you.'}</span>
      ${st === 'off' ? '<button class="btn sm primary" data-on>Turn on</button>' : ''}
      <button class="btn sm ghost" data-no aria-label="Not now"><i class="ti ti-x"></i></button></div>`;
    $('[data-on]', el)?.addEventListener('click', async (e) => {
      try { await App.busy(e.currentTarget, App.enablePush); toast('Message alerts are on'); el.innerHTML = ''; } catch (err) { App.fail(err); }
    });
    $('[data-no]', el).addEventListener('click', () => { App.store.set('dt-chat-push-nudge', 'no'); el.innerHTML = ''; });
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
          <div class="chat-item-bot"><span class="s ${c.unread ? 'strong' : ''}">${c.last_message_id ? (c.last_mine ? 'You: ' : c.kind === 'group' && c.last_user_name ? esc(c.last_user_name.split(' ')[0]) + ': ' : '') + esc(plainMarks(c.preview)) : `<i>${c.members} members</i>`}</span>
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
    stopRecording(false);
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
        ${c.kind === 'direct' && c.can_send && App.canCall?.() ? `
          <button class="icon-btn" id="ch-video" aria-label="Video call ${esc(c.title)}" title="Video call in the app"><i class="ti ti-video"></i></button>
          <button class="icon-btn" id="ch-voice" aria-label="Voice call ${esc(c.title)}" title="Voice call in the app"><i class="ti ti-phone"></i></button>` : ''}
        ${c.other?.phone ? `<a class="icon-btn" id="ch-call" href="tel:${esc(c.other.phone.replace(/[^\d+]/g, ''))}" aria-label="Call ${esc(c.title)}'s phone number" title="Call ${esc(c.title)}'s phone on ${esc(c.other.phone)} (uses airtime)"><i class="ti ti-device-mobile"></i></a>` : ''}
        ${c.kind === 'group' ? '<button class="icon-btn" id="ch-info" aria-label="Group details" title="Group details"><i class="ti ti-info-circle"></i></button>' : ''}
      </header>
      <div class="chat-msgs" id="ch-msgs"></div>
      ${c.can_send ? `<form class="chat-compose ${canRecord() ? '' : 'no-mic'}" id="ch-form" autocomplete="off">
        <div class="chat-files hide" id="ch-files"></div>
        <div class="chat-compose-row" id="ch-row">
          <div class="chat-attach-wrap">
            <button type="button" class="icon-btn chat-attach-btn" id="ch-attach" title="Send a photo, audio or document" aria-label="Attach" aria-expanded="false"><i class="ti ti-plus"></i></button>
            <div class="chat-attach-menu hide" id="ch-attach-menu">
              <label><span class="chat-attach-ic" style="--c:#7C5CFC"><i class="ti ti-photo"></i></span>Photos<input type="file" accept="image/*" multiple hidden></label>
              <label class="mobile-only"><span class="chat-attach-ic" style="--c:#E5484D"><i class="ti ti-camera"></i></span>Camera<input type="file" accept="image/*" capture="environment" hidden></label>
              <label><span class="chat-attach-ic" style="--c:#F08C00"><i class="ti ti-music"></i></span>Audio<input type="file" accept="audio/*,.mp3,.m4a,.ogg,.opus,.wav,.aac,.flac" multiple hidden></label>
              <label><span class="chat-attach-ic" style="--c:#0B84E3"><i class="ti ti-file-text"></i></span>Document<input type="file" accept="application/pdf,.doc,.docx,.xls,.xlsx" multiple hidden></label>
            </div>
          </div>
          <textarea id="ch-text" rows="1" placeholder="Type a message" maxlength="4000"></textarea>
          <button class="btn primary chat-send" type="submit" id="ch-send" aria-label="Send"><i class="ti ti-send"></i></button>
          <button class="btn primary chat-send chat-mic" type="button" id="ch-mic" aria-label="Record a voice message" title="Record a voice message"><i class="ti ti-microphone"></i></button>
        </div>
        <div class="chat-compose-row chat-rec hide" id="ch-rec">
          <button type="button" class="icon-btn" id="ch-rec-x" aria-label="Cancel the voice message" title="Cancel"><i class="ti ti-trash"></i></button>
          <span class="chat-rec-dot"></span><span class="chat-rec-time" id="ch-rec-t">0:00</span><span class="faint small" style="flex:1">Recording voice message…</span>
          <button class="btn primary chat-send" type="button" id="ch-rec-send" aria-label="Send the voice message" title="Send"><i class="ti ti-send"></i></button>
        </div></form>`
        : '<div class="chat-compose faint small" style="text-align:center;padding:14px">This person\'s account is deactivated, so you can\'t message them.</div>'}`;
    $('#ch-back', main).addEventListener('click', () => { history.replaceState(null, '', '#/chat'); closeChat(); });
    $('#ch-info', main)?.addEventListener('click', groupInfo);
    $('#ch-voice', main)?.addEventListener('click', () => App.startCall({ id: c.id, title: c.title }, false));
    $('#ch-video', main)?.addEventListener('click', () => App.startCall({ id: c.id, title: c.title }, true));
    const msgs = $('#ch-msgs', main);
    msgs.addEventListener('scroll', () => { if (msgs.scrollTop < 60 && state.more && !state.loadingOlder) loadOlder(); });
    msgs.addEventListener('click', onMessageClick);
    // Media events don't bubble, but the thread still sees them while they travel down (capture).
    ['loadedmetadata', 'durationchange', 'timeupdate', 'play', 'pause', 'ended', 'error'].forEach((t) => msgs.addEventListener(t, onAudioEvent, true));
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
    stopRecording(false);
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

  /** Who sent a group message, and management, can see who has read it and when (Message info). */
  const canTrack = (m) => state.open?.kind === 'group' && m.id > 0 && !m.deleted && (m.user_id === App.user.id || isManagement());

  /** How many of the group, not counting whoever sent it, have read a message so far. */
  function readCount(m) {
    const others = state.members.filter((x) => x.id !== m.user_id);
    return { n: others.filter((x) => (state.reads[x.id] || 0) >= m.id).length, of: others.length };
  }

  /** Ticks (on my messages) or an eye (management, on others'), with "read by n of the group"; a tap opens Message info. */
  function readsBtn(m, icon) {
    const { n, of } = readCount(m);
    const label = `Read by ${n} of ${of}. Tap to see who and when.`;
    return `<button type="button" class="chat-reads" data-reads="${m.id}" title="${label}" aria-label="${label}">${icon}${of ? `<span>${n}/${of}</span>` : ''}</button>`;
  }

  function seenLabel(m) {
    if (m.id <= 0) return '<i class="ti ti-clock" title="Sending"></i>';
    if (state.open.kind === 'direct') {
      const seen = state.members.some((x) => x.id !== App.user.id && (state.reads[x.id] || 0) >= m.id);
      return seen ? '<i class="ti ti-checks chat-seen" title="Seen"></i>' : '<i class="ti ti-check" title="Sent"></i>';
    }
    // One tick: nobody has read it yet. Two: some have. Coloured: everyone has.
    const { n, of } = readCount(m);
    return readsBtn(m, !n ? '<i class="ti ti-check"></i>' : `<i class="ti ti-checks ${n >= of ? 'chat-seen' : ''}"></i>`);
  }

  /** A compact player for voice messages and audio files. data-fid lets a playing one survive the thread being redrawn. */
  function audioHtml(f) {
    const voice = isVoice(f);
    const src = f.id ? `file.php?id=${f.id}` : f.preview || '';
    return `<div class="chat-audio ${voice ? 'voice' : ''}" data-fid="${f.id || ''}">
      <button type="button" class="chat-play" data-play aria-label="Play"><i class="ti ti-player-play-filled"></i></button>
      <div class="chat-audio-body">
        ${voice ? '' : `<div class="chat-audio-name" title="${esc(f.name)}"><i class="ti ti-music"></i> ${esc(f.name)}</div>`}
        <div class="chat-audio-bar" data-seek><span class="chat-audio-fill"></span></div>
        <div class="chat-audio-time"><span data-t>${voice ? '<i class="ti ti-microphone"></i> Voice message' : esc(fmtSize(f.size || 0))}</span>
          ${f.id && !voice ? `<a href="${src}&download=1" title="Download" aria-label="Download"><i class="ti ti-download"></i></a>` : ''}</div>
      </div>
      <audio preload="metadata" src="${src}"></audio>
    </div>`;
  }

  function fileHtml(f) {
    if (isAudio(f)) return audioHtml(f);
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
          <div class="chat-meta">${esc(timeOf(m.created_at))}${mine && !m.deleted ? ' ' + seenLabel(m) : canTrack(m) ? ' ' + readsBtn(m, '<i class="ti ti-eye"></i>') : ''}${m.failed ? ' <span class="bad">Not sent · tap to retry</span>' : ''}</div>
        </div>
        ${canDelete ? `<button class="chat-del" data-del="${m.id}" title="Delete message" aria-label="Delete message"><i class="ti ti-trash"></i></button>` : ''}
      </div>`;
      prevDay = day; prevUser = m.user_id; prevAt = at;
    });
    const prevHeight = el.scrollHeight;
    const prevTop = el.scrollTop;
    // Keep the audio players as they are: one playing goes on playing when a new message comes in, and none loads again.
    const keep = $$('.chat-audio', el).filter((n) => n.dataset.fid);
    el.innerHTML = html;
    keep.forEach((n) => $(`.chat-audio[data-fid="${n.dataset.fid}"]`, el)?.replaceWith(n));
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
    const play = e.target.closest('[data-play]');
    if (play) {
      const a = $('audio', play.closest('.chat-audio'));
      if (a.paused) a.play().catch(() => toast('This audio can\'t be played on this device. Download it instead.', true));
      else a.pause();
      return;
    }
    const seek = e.target.closest('[data-seek]');
    if (seek) {
      const a = $('audio', seek.closest('.chat-audio'));
      const r = seek.getBoundingClientRect();
      if (Number.isFinite(a.duration) && a.duration > 0) a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * a.duration;
      return;
    }
    const img = e.target.closest('[data-full]');
    if (img && App.lightbox) { e.preventDefault(); App.lightbox(img.dataset.full); return; }
    const reads = e.target.closest('[data-reads]');
    if (reads) { messageInfo(+reads.dataset.reads); return; }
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

  /** Keeps a player's button, progress bar and time in step with its audio. */
  function onAudioEvent(e) {
    const a = e.target;
    if (a.tagName !== 'AUDIO') return;
    const box = a.closest('.chat-audio');
    if (!box) return;
    const t = $('[data-t]', box);
    const voice = box.classList.contains('voice');
    const known = Number.isFinite(a.duration) && a.duration > 0;
    switch (e.type) {
      case 'loadedmetadata':
        // Voice messages recorded in Chrome don't say how long they are: jump to the end once to find out.
        if (a.duration === Infinity) { a.dataset.probe = '1'; a.currentTime = 1e7; return; }
        break;
      case 'play':
        $$('.chat-msgs audio').forEach((x) => { if (x !== a) x.pause(); });
        break;
      case 'ended':
        a.currentTime = 0;
        break;
      case 'error':
        if (t) t.textContent = 'Can\'t play here';
        return;
    }
    if (a.dataset.probe) {
      if (!known) return;
      delete a.dataset.probe;
      a.currentTime = 0;
    }
    const playing = !a.paused && !a.ended;
    $('[data-play]', box).innerHTML = `<i class="ti ti-player-${playing ? 'pause' : 'play'}-filled"></i>`;
    $('[data-play]', box).setAttribute('aria-label', playing ? 'Pause' : 'Play');
    box.classList.toggle('playing', playing);
    $('.chat-audio-fill', box).style.width = known ? `${Math.min(100, (a.currentTime / a.duration) * 100)}%` : '0';
    if (!t || !known) return;
    t.innerHTML = playing || a.currentTime > 0 ? `${fmtDur(a.currentTime)} / ${fmtDur(a.duration)}`
      : `${voice ? '<i class="ti ti-microphone"></i> ' : ''}${fmtDur(a.duration)}`;
  }

  /* ----------------------------------------------------------- composer */
  function wireComposer(main) {
    const form = $('#ch-form', main);
    const ta = $('#ch-text', main);
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; };
    ta.addEventListener('input', () => { grow(); syncSendBtn(); if (ta.value.trim()) state.typedAt = Date.now(); });
    // The + menu: Photos (images only, so Android opens the gallery straight away), Camera, Audio and Document.
    const menu = $('#ch-attach-menu', main);
    $('#ch-attach', main).addEventListener('click', () => showAttachMenu(menu.classList.contains('hide')));
    $$('input[type=file]', menu).forEach((inp) => inp.addEventListener('change', () => { showAttachMenu(false); addFiles([...inp.files]); inp.value = ''; }));
    $('#ch-mic', main).addEventListener('click', startRecording);
    $('#ch-rec-x', main).addEventListener('click', () => stopRecording(false));
    $('#ch-rec-send', main).addEventListener('click', () => stopRecording(true));
    ta.addEventListener('keydown', (e) => {
      // Enter sends on a computer; on a phone the Enter key makes a new line and the button sends.
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover)').matches) { e.preventDefault(); form.requestSubmit(); }
    });
    ta.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) { e.preventDefault(); addFiles(files); }
    });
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
    syncSendBtn();
  }

  function showAttachMenu(on) {
    const menu = $('#ch-attach-menu');
    const btn = $('#ch-attach');
    if (!menu || !btn) return;
    menu.classList.toggle('hide', !on);
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-expanded', on);
  }
  document.addEventListener('click', (e) => { if (!e.target.closest('.chat-attach-wrap')) showAttachMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') showAttachMenu(false); });

  /** With nothing typed or attached, the send button becomes the microphone. */
  function syncSendBtn() {
    const form = $('#ch-form');
    if (form) form.classList.toggle('has-content', !!$('#ch-text', form)?.value.trim() || state.files.length > 0);
  }

  async function addFiles(files) {
    const max = App.cfg.max_files || 6;
    const mb = App.cfg.max_mb || 8;
    const mediaMb = App.cfg.max_video_mb || mb;
    const o = state.open;
    for (let f of files) {
      if (state.files.length >= max) { toast(`Up to ${max} files at a time.`, true); break; }
      const limit = isAudio(f) ? mediaMb : mb;
      // Photos are made smaller first (quicker on mobile data), so only a still-too-big one is refused.
      if (isImage(f)) f = await App.compressImage(f);
      if (state.open !== o) return;
      if (f.size > limit * 1048576) { toast(`${f.name} is larger than ${limit}MB.`, true); continue; }
      state.files.push(f);
    }
    renderFiles();
  }

  function renderFiles() {
    const el = $('#ch-files');
    if (!el) return;
    el.classList.toggle('hide', !state.files.length);
    const rm = (i) => `<button type="button" data-rm="${i}" aria-label="Remove"><i class="ti ti-x"></i></button>`;
    el.innerHTML = state.files.map((f, i) => (isImage(f)
      ? `<span class="chat-pend-img"><img src="${previewUrl(f)}" alt="${esc(f.name)}">${rm(i)}</span>`
      : `<span class="chip"><i class="ti ti-${isAudio(f) ? 'music' : 'file'}"></i>${esc(f.name.length > 24 ? f.name.slice(0, 22) + '…' : f.name)}${rm(i)}</span>`)).join('');
    $$('[data-rm]', el).forEach((b) => b.addEventListener('click', () => { state.files.splice(+b.dataset.rm, 1); renderFiles(); }));
    syncSendBtn();
  }

  /* ----------------------------------------------------------- voice messages */
  async function startRecording() {
    if (state.rec) return;
    if (!canRecord()) {
      toast(window.isSecureContext ? 'This browser can\'t record voice messages.' : 'Voice messages need the portal on HTTPS.', true);
      return;
    }
    const chat = state.open;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      toast(e.name === 'NotAllowedError' ? 'Allow the microphone for this site to record voice messages.' : 'Couldn\'t start the microphone.', true);
      return;
    }
    if (state.open !== chat || state.rec) { stream.getTracks().forEach((t) => t.stop()); return; }
    // AAC in MP4 plays on every phone; Opus (WebM or Ogg) where the browser can't record AAC.
    const type = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']
      .find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
    let rec;
    try { rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 64000 } : undefined); } catch { rec = new MediaRecorder(stream); }
    const r = { rec, stream, chunks: [], started: Date.now(), send: false, chat, timer: 0 };
    state.rec = r;
    rec.addEventListener('dataavailable', (e) => { if (e.data.size) r.chunks.push(e.data); });
    rec.addEventListener('stop', () => {
      const secs = (Date.now() - r.started) / 1000;
      if (!r.send || state.open !== r.chat || !r.chunks.length) return;
      if (secs < 1) { toast('Too short. Tap the microphone, speak, then tap send.', true); return; }
      const mime = (rec.mimeType || type || 'audio/webm').split(';')[0];
      const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'weba';
      const file = new File([new Blob(r.chunks, { type: mime })], `voice-note-${nowStamp().replace(/\D/g, '')}.${ext}`, { type: mime });
      send('', [file]);
    });
    rec.start(1000);
    showRec(true);
    const tick = () => {
      const s = (Date.now() - r.started) / 1000;
      const t = $('#ch-rec-t');
      if (t) t.textContent = fmtDur(s);
      state.typedAt = Date.now(); // others see "typing…" while you record
      if (s >= REC_MAX_S) { toast(`Voice messages stop at ${REC_MAX_S / 60} minutes. Sent.`); stopRecording(true); }
    };
    tick();
    r.timer = setInterval(tick, 250);
  }

  /** Stop recording: send:true sends it, false throws it away. */
  function stopRecording(send) {
    const r = state.rec;
    if (!r) return;
    state.rec = null;
    clearInterval(r.timer);
    r.send = send;
    state.typedAt = 0;
    try { if (r.rec.state !== 'inactive') r.rec.stop(); } catch { /* already stopped */ }
    r.stream.getTracks().forEach((t) => t.stop());
    showRec(false);
  }

  function showRec(on) {
    $('#ch-row')?.classList.toggle('hide', on);
    $('#ch-rec')?.classList.toggle('hide', !on);
    $('#ch-files')?.classList.toggle('hide', on || !state.files.length);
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
    // Local previews of photos and audio while they upload.
    temp.files = temp.files.map((x, i) => (isImage(files[i]) || isAudio(files[i]) ? { ...x, preview: previewUrl(files[i]) } : x));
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

  /** Message info for a group message: who has read it and when, and who hasn't yet. Kept up to date while it's open. */
  async function messageInfo(id) {
    if (!alive()) return;
    const el = App.drawer('Message info', App.loading());
    const body = $('.drawer-body', el) || el;
    const person = (u, right) => `<div class="chat-person">
        ${avatar(u.name, u.online, 'sm')}
        <div class="main-col"><div class="t">${esc(u.name)}${u.member ? '' : ' <span class="faint small">(left the group)</span>'}</div>
          <div class="s faint small">${esc(roleLabel(u.role))}${u.job_title ? ' · ' + esc(u.job_title) : ''}</div></div>
        ${right}</div>`;
    const draw = (r) => {
      const m = r.message;
      body.innerHTML = `<div class="chat-info">
        <div class="chat-info-msg">
          ${m.deleted ? '<div class="faint" style="font-style:italic"><i class="ti ti-ban"></i> Message deleted</div>' : `<div class="chat-text">${richText(m.preview)}</div>`}
          <div class="faint small" style="margin-top:6px">Sent by ${m.user_id === App.user.id ? 'you' : esc(m.user_name)} · ${esc(whenAt(m.created_at))}</div>
        </div>
        <div class="sec-title"><i class="ti ti-checks"></i> Read by ${r.read.length}</div>
        ${r.read.length ? `<div class="chat-people">${r.read.map((u) => person(u, `<div class="chat-read-at">${u.read_at
          ? `${esc(whenAt(u.read_at))}<span class="faint">${esc(readLater(m.created_at, u.read_at))}</span>` : '<span class="faint">Time not recorded</span>'}</div>`)).join('')}</div>`
          : '<p class="faint small">Nobody has read it yet.</p>'}
        ${r.unread.length ? `<div class="sec-title"><i class="ti ti-check"></i> Not read yet · ${r.unread.length}</div>
          <div class="chat-people">${r.unread.map((u) => person(u, u.online ? '<div class="chat-read-at" style="color:var(--in)">Online</div>' : '')).join('')}</div>`
          : r.read.length ? '<p class="faint small" style="margin-top:12px"><i class="ti ti-circle-check" style="color:var(--in)"></i> Everyone in the group has read it.</p>' : ''}
      </div>`;
    };
    const load = async () => {
      const r = await api('chat_message_reads', { query: { id } });
      if (document.body.contains(el)) draw(r);
    };
    try { await load(); } catch (e) { if (document.body.contains(el)) App.closeTop(); App.fail(e); return; }
    // The live loop reloads it when someone else reads the chat.
    state.info = { el, load };
  }

  /** Read log (management): pick a person and see each group message with when they read it, or that they haven't yet.
      Covers the groups you're in; chatId narrows it to one. Tap a message for its Message info. */
  async function readLog({ userId = 0, chatId = 0 } = {}) {
    const el = App.drawer('Read log', App.loading());
    const body = $('.drawer-body', el) || el;
    const f = { userId, chatId, show: '' };
    let items = [];
    let seq = 0;
    let lists;
    try { lists = await api('chat_read_log', { query: { lists: 1 } }); } catch (e) { if (document.body.contains(el)) App.closeTop(); App.fail(e); return; }
    if (!document.body.contains(el)) return;
    const opt = (v, label, on) => `<option value="${v}" ${on ? 'selected' : ''}>${esc(label)}</option>`;
    body.innerHTML = `<div class="chat-log">
      <div class="chat-log-filters">
        <select id="rl-user" aria-label="Person">${opt('', 'Pick a person', !f.userId)}${lists.people.map((u) => opt(u.id, u.name + (u.active ? '' : ' (deactivated)'), u.id === f.userId)).join('')}</select>
        <select id="rl-chat" aria-label="Group">${opt('', 'All my groups', !f.chatId)}${lists.groups.map((g) => opt(g.id, g.name, g.id === f.chatId)).join('')}</select>
      </div>
      <div class="seg" id="rl-show"><button class="on" data-s="">All messages</button><button data-s="unread">Not read yet</button></div>
      <div id="rl-out"></div>
    </div>`;
    const out = $('#rl-out', body);

    const rowHtml = (m) => `<button type="button" class="chat-log-row" data-info="${m.id}">
        <div class="main-col">
          <div class="faint small chat-log-meta">${f.chatId ? '' : `<b>${esc(m.chat_name)}</b> · `}${esc(m.user_name)} · ${esc(timeOf(m.created_at))}</div>
          <div class="chat-log-text">${esc(plainMarks(m.preview)) || '<i class="faint">No text</i>'}</div>
        </div>
        <div class="chat-read-at">${!m.read ? '<span class="chat-log-unread">Not read yet</span>'
          : m.read_at ? `${esc(whenAt(m.read_at))}<span class="faint">${esc(readLater(m.created_at, m.read_at))}</span>`
          : `<i class="ti ti-checks" style="color:var(--in)"></i> Read<span class="faint">Time not recorded</span>`}</div>
      </button>`;

    const draw = (r) => {
      const p = r.person;
      const s = r.summary;
      let prevDay = '';
      const list = items.map((m) => {
        const day = dayKey(m.created_at);
        const head = day !== prevDay ? `<div class="chat-log-day">${esc(dayLabel(m.created_at))}</div>` : '';
        prevDay = day;
        return head + rowHtml(m);
      }).join('');
      out.innerHTML = `
        <div class="chat-log-sum">
          <div class="chat-person" style="padding:0">${avatar(p.name, p.online, 'sm')}
            <div class="main-col"><div class="t">${esc(p.name)}</div><div class="s faint small">${esc(roleLabel(p.role))}${p.job_title ? ' · ' + esc(p.job_title) : ''}${p.online ? ' · <span style="color:var(--in)">Online</span>' : ''}</div></div></div>
          <div class="chat-log-stats">
            <div><b>${s.read}</b><span>Read</span></div>
            <div class="${s.unread ? 'bad' : ''}"><b>${s.unread}</b><span>Not read yet</span></div>
            <div><b>${s.last_read_at ? esc(App.ago(s.last_read_at)) : '—'}</b><span>${s.last_read_at ? 'Last read · ' + esc(whenAt(s.last_read_at)) : 'Last read'}</span></div>
          </div>
        </div>
        ${items.length ? `<div class="chat-log-list">${list}</div>`
          : `<p class="faint small" style="padding:14px 4px">${f.show === 'unread' && s.total ? `${esc(p.name.split(' ')[0])} has read every message here.` : 'No group messages here yet.'}</p>`}
        ${r.more ? '<button class="btn" id="rl-more" style="margin-top:10px;width:100%"><i class="ti ti-chevron-down"></i>Older messages</button>' : ''}`;
      $('#rl-more', out)?.addEventListener('click', (e) => App.busy(e.currentTarget, () => load(true)).catch(App.fail));
    };

    const load = async (older = false) => {
      if (!f.userId) {
        items = [];
        out.innerHTML = `<p class="faint small" style="padding:14px 4px">Pick a person to see when they read each group message${f.chatId ? ' in this group' : ''}.</p>`;
        return;
      }
      const mine = ++seq;
      if (!older) out.innerHTML = App.loading();
      const before = older && items.length ? items[items.length - 1].id : '';
      const r = await api('chat_read_log', { query: { user_id: f.userId, chat_id: f.chatId || '', show: f.show, before } });
      if (mine !== seq || !document.body.contains(el)) return;
      items = older ? items.concat(r.items) : r.items;
      draw(r);
    };
    const reload = () => load().catch((e) => { out.innerHTML = ''; App.fail(e); });

    $('#rl-user', body).addEventListener('change', (e) => { f.userId = +e.target.value || 0; reload(); });
    $('#rl-chat', body).addEventListener('change', (e) => { f.chatId = +e.target.value || 0; reload(); });
    $$('#rl-show button', body).forEach((b) => b.addEventListener('click', () => {
      $$('#rl-show button', body).forEach((x) => x.classList.toggle('on', x === b));
      f.show = b.dataset.s;
      reload();
    }));
    out.addEventListener('click', (e) => {
      const row = e.target.closest('[data-info]');
      if (row) messageInfo(+row.dataset.info);
    });
    reload();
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
        ${isManagement() && m.id !== me ? `<button class="btn ghost sm" data-log="${m.id}" title="Read log: when ${esc(m.name.split(' ')[0])} read this group's messages" aria-label="Read log for ${esc(m.name)}"><i class="ti ti-eye-check"></i></button>` : ''}
        ${c.can_manage && m.id !== me && m.id !== c.created_by ? `<button class="btn ghost sm" data-rm="${m.id}" title="Remove from group"><i class="ti ti-user-minus"></i></button>` : ''}
      </div>`).join('')}</div>
      ${c.can_manage ? '<button class="btn" id="gi-add" style="margin-top:12px"><i class="ti ti-user-plus"></i>Add people</button>' : ''}
      ${c.created_by !== me ? '<button class="btn danger" id="gi-leave" style="margin-top:12px"><i class="ti ti-logout"></i>Leave group</button>' : ''}`;
    const refresh = async () => { App.closeTop(); await syncNow(true); await openChat(c.id); };
    $$('[data-log]', body).forEach((b) => b.addEventListener('click', () => readLog({ userId: +b.dataset.log, chatId: c.id })));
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
  App.chatAlert = chatAlert;
  App.chatRefresh = () => { if (alive()) syncNow(false); };
  App.route('chat', chatView, { title: 'Chat' });
  App.route('chat/:id', chatView, { title: 'Chat', nav: 'chat' });
})();
