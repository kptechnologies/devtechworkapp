/* DevTech Staff Portal — the edit lock: staff change what they enter for a set time (Settings → Edit lock), then ask an admin (inc/edit_lock.php) */
(() => {
  const { $, $$, esc, api, toast, fmtDateTime, ago, isAdmin } = App;

  const STATUS = { pending: ['Waiting', 'out'], approved: ['Approved', 'in'], declined: ['Declined', 'bad'] };
  const ICONS = { report: 'clipboard-text', expense: 'receipt', overtime: 'clock-plus', job: 'clipboard-list', lesson_plan: 'school', lesson_class: 'chalkboard', takeover: 'package' };

  /** How long staff can change what they enter, in words: "2 hours", "30 minutes", "1 hour 30 minutes". */
  const lockTime = () => {
    const min = App.cfg.edit_lock?.minutes || 120, h = Math.floor(min / 60), m = min % 60;
    return [h ? `${h} hour${h === 1 ? '' : 's'}` : '', m ? `${m} minute${m === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ');
  };
  /** How long an approved request reopens a record: "a day", "an hour", "48 hours". */
  const reopenTime = () => {
    const h = App.cfg.edit_lock?.reopen_hours || 24;
    return h === 24 ? 'a day' : h === 1 ? 'an hour' : `${h} hours`;
  };

  /**
   * One line about a record's lock for its owner: how long they can still change it, that an admin reopened it, or that
   * it's locked (and how their request stands). '' when there's nothing to say, as for admins.
   */
  App.lockNote = (lock) => {
    if (!lock) return '';
    const r = lock.request;
    if (lock.open_until) return `<div class="note-box lock-note in"><i class="ti ti-lock-open"></i> An admin reopened this for you until ${esc(fmtDateTime(lock.open_until))}.</div>`;
    if (lock.lock_at) return `<div class="lock-note faint small"><i class="ti ti-clock"></i> You can change this until ${esc(fmtDateTime(lock.lock_at))}. After that only an admin can, or you ask one.</div>`;
    if (!lock.locked) return '';
    if (r?.status === 'pending') return `<div class="note-box warn lock-note"><i class="ti ti-lock"></i> Locked. You asked an admin ${esc(ago(r.created_at))} to let you ${esc(r.action)} it; waiting for an answer.</div>`;
    const declined = r?.status === 'declined' ? ` Your last request was declined${r.decision_note ? ': ' + esc(r.decision_note) : '.'}` : '';
    return `<div class="note-box lock-note"><i class="ti ti-lock"></i> Locked: it was entered more than ${esc(lockTime())} ago. ${lock.can_request ? 'Ask an admin if it needs changing.' : 'Only an admin can change it now.'}${declined}</div>`;
  };

  /** "Ask to edit" (or "Ask to delete") for a locked record its owner can ask about; '' otherwise. */
  App.lockButton = (lock, action = 'edit', cls = 'btn') => {
    if (!(action === 'delete' ? lock?.can_request_delete : lock?.can_request)) return '';
    return `<button class="${cls}" data-ask-edit="${action}"><i class="ti ti-${action === 'delete' ? 'trash' : 'lock-open'}"></i>${action === 'delete' ? 'Ask to delete' : 'Ask to edit'}</button>`;
  };
  App.bindLock = (root, lock, done) => $$('[data-ask-edit]', root).forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    App.askEdit(lock.type, lock.id, b.dataset.askEdit, done);
  }));

  /** Ask an admin to reopen a locked record (or delete it), saying why. */
  App.askEdit = async (type, id, action = 'edit', done = null, why = '') => {
    const reason = await App.confirm(action === 'delete' ? 'Ask an admin to delete this' : 'Ask an admin to let you edit this',
      `${why ? esc(why) + '<br><br>' : ''}${action === 'delete' ? 'If an admin agrees, it is deleted straight away.' : `If an admin agrees, you can change it for ${reopenTime()}.`} You'll get a notification either way.`,
      { ok: 'Send request', input: { label: action === 'delete' ? 'Why should it be deleted?' : 'What needs changing, and why?', required: true, requiredMsg: 'Say what needs changing and why.' } });
    if (!reason) return;
    try {
      await api('edit_request_create', { data: { type, id, action, reason } });
      toast('Request sent to the admin');
      done ? done() : App.current?.refresh?.();
    } catch (e) { App.fail(e); }
  };

  /** A save refused because the record is locked (HTTP 423): offer to ask an admin, or just say why. */
  App.onLocked = (err) => {
    const l = err.data.locked;
    if (l.can_request) App.askEdit(l.type, l.id, l.action || 'edit', null, err.message);
    else toast(err.message, true);
  };

  /* ------------------------------------------------- admins: answer requests */
  let show = 'pending';
  async function view(ctx) {
    const admin = isAdmin();
    ctx.el.innerHTML = `
      <div class="page-head"><div><h1>Edit requests</h1><p class="muted">${admin
        ? `Staff can change what they enter for ${esc(lockTime())}. After that they ask here. Approving an edit reopens the record to them for ${reopenTime()}; approving a delete removes it.
          ${App.isAdmin() ? 'Change these times under <a href="#/settings">Settings → Edit lock</a>.' : ''}`
        : `Your requests to change records you entered more than ${esc(lockTime())} ago.`}</p></div></div>
      <div class="seg" id="er-tabs" style="margin-bottom:12px">
        <button data-s="pending" class="${show === 'pending' ? 'on' : ''}"><i class="ti ti-hourglass"></i> Waiting</button>
        <button data-s="answered" class="${show === 'answered' ? 'on' : ''}"><i class="ti ti-checks"></i> Answered</button></div>
      <div id="er-list">${App.loading()}</div>`;
    const load = async () => {
      const r = await api('edit_requests_list', { query: { show } });
      const el = $('#er-list', ctx.el);
      if (!r.items.length) {
        el.innerHTML = `<div class="card">${App.empty('lock-open', show === 'pending' ? 'No requests waiting' : 'No answered requests yet')}</div>`;
        return;
      }
      el.innerHTML = r.items.map((x) => card(x, admin, r.reopen_hours)).join('');
      $$('[data-decide]', el).forEach((b) => b.addEventListener('click', () => decide(b, load)));
    };
    $$('#er-tabs button', ctx.el).forEach((b) => b.addEventListener('click', () => {
      show = b.dataset.s;
      $$('#er-tabs button', ctx.el).forEach((x) => x.classList.toggle('on', x === b));
      load().catch(App.fail);
    }));
    ctx.refresh = () => load().catch(() => {});
    await load();
  }

  function card(x, admin, hours) {
    const [label, tone] = STATUS[x.status] || [x.status, ''];
    const del = x.action === 'delete';
    const record = x.gone ? `<span class="faint">${esc(x.label)} (no longer there)</span>`
      : `<a href="#/${esc(x.link)}">${esc(x.label)}</a>`;
    const answer = x.status === 'pending' ? '' : `<div class="small muted" style="margin-top:8px">${esc(label)} by ${esc(x.decided_by_name || 'admin')} · ${esc(fmtDateTime(x.decided_at))}
      ${x.status === 'approved' && x.open_until ? ` · open until ${esc(fmtDateTime(x.open_until))}` : ''}</div>
      ${x.decision_note ? `<div class="note-box" style="margin-top:6px">${esc(x.decision_note)}</div>` : ''}`;
    const buttons = admin && x.status === 'pending' ? `<div class="actions" style="margin-top:12px;justify-content:flex-end">
      <button class="btn" data-decide="decline" data-id="${x.id}"><i class="ti ti-x"></i>Decline</button>
      ${x.gone || x.closed ? '' : `<button class="btn ${del ? 'danger solid' : 'primary'}" data-decide="approve" data-id="${x.id}" data-del="${del ? 1 : 0}">
        <i class="ti ti-${del ? 'trash' : 'lock-open'}"></i>${del ? 'Approve and delete' : `Approve (open for ${hours}h)`}</button>`}</div>` : '';
    return `<div class="card card-pad" style="margin-bottom:10px">
      <div class="li" style="padding:0;border:0">
        <div class="li-icon ${del ? 'tone-bad' : 'tone-out'}"><i class="ti ti-${ICONS[x.type] || 'lock'}"></i></div>
        <div class="main-col"><div class="t">${admin ? `${esc(x.user_name)} asks to ` : 'You asked to '}${del ? 'delete' : 'edit'} ${/^[aeiou]/i.test(x.type_label) ? 'an' : 'a'} ${esc(x.type_label)}</div>
          <div class="s">${record}</div>
          <div class="s">Entered ${esc(fmtDateTime(x.entered_at))} · asked ${esc(ago(x.created_at))}</div></div>
        <span class="pill ${tone}">${esc(label)}</span></div>
      <div class="note-box" style="margin-top:10px"><b>Why:</b> ${esc(x.reason)}</div>
      ${x.status === 'pending' && x.closed ? `<div class="small muted" style="margin-top:6px"><i class="ti ti-info-circle"></i> ${esc(x.closed)}</div>` : ''}
      ${answer}${buttons}</div>`;
  }

  async function decide(btn, reload) {
    const approve = btn.dataset.decide === 'approve';
    const del = btn.dataset.del === '1';
    const note = await App.confirm(approve ? (del ? 'Delete this record?' : 'Reopen this record?') : 'Decline this request?',
      approve ? (del ? 'It is deleted now and the staff member is told. This can\'t be undone.' : `The staff member can change it for ${reopenTime()} and is told so.`)
        : 'The record stays locked and the staff member is told.',
      { ok: approve ? (del ? 'Delete' : 'Approve') : 'Decline', danger: !approve || del, input: { label: 'Note to the staff member (optional)', placeholder: approve ? '' : 'Say why, or what to do instead' } });
    if (note === null) return;
    try {
      await App.busy(btn, () => api('edit_request_decide', { data: { id: +btn.dataset.id, decision: approve ? 'approve' : 'decline', note } }));
      toast(approve ? (del ? 'Deleted' : 'Reopened for the staff member') : 'Declined');
      App.poll();
      await reload();
    } catch (e) { App.fail(e); }
  }

  App.route('edit-requests', view, { title: 'Edit requests', live: true });
})();
