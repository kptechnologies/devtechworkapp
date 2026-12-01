/* DevTech Staff Portal — admin dashboard, staff setup, import, settings, profile */
(function () {
  'use strict';
  const { $, $$, esc, api, toast, money, moneyShort, fmtDate, ago, isAdmin, statusPill, catIcon } = App;

  /* ------------------------------------------------------------ dashboard */
  const RANGES = [['today', 'Today'], ['7', '7 days'], ['30', '30 days'], ['month', 'This month'], ['year', 'This year']];
  function rangeDates(key) {
    const t = App.cfg.today;
    if (key === 'today') return [t, t];
    if (key === '7') return [App.addDays(t, -6), t];
    if (key === 'month') return [t.slice(0, 8) + '01', t];
    if (key === 'year') return [t.slice(0, 5) + '01-01', t];
    return [App.addDays(t, -29), t];
  }
  const bucketLabel = (b, byDay) => {
    if (byDay) return fmtDate(b, false);
    const [y, m] = b.split('-');
    return new Date(+y, +m - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
  };
  function buckets(from, to, byDay) {
    const out = [];
    if (byDay) { for (let d = from; d <= to; d = App.addDays(d, 1)) out.push(d); return out; }
    let [y, m] = from.split('-').map(Number);
    const [ty, tm] = to.split('-').map(Number);
    while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
    return out;
  }

  App.route('', async (ctx) => {
    let range = App.store.get('dt-range', '30');
    const load = async () => {
      const [from, to] = rangeDates(range);
      const d = await api('dashboard', { query: { from, to } });
      const pal = App.palette();
      const m = d.money, rp = d.reports, at = d.attendance, jb = d.jobs;
      const completion = rp.n ? Math.round((rp.done / rp.n) * 100) : 0;
      const kpi = (label, value, sub, icon, tone, extra = '') => `<div class="card kpi ${extra}"><div class="kpi-icon ${tone}"><i class="ti ti-${icon}"></i></div>
        <div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;
      const maxBal = Math.max(1, ...d.balances.map((b) => Math.abs(b.balance)));
      ctx.el.innerHTML = `
        <div class="page-head"><div><h1>Overview</h1><p class="muted">${esc(fmtDate(d.from))} – ${esc(fmtDate(d.to))}</p></div>
          <div class="actions"><div class="seg" id="db-range">${RANGES.map(([k, l]) => `<button data-r="${k}" class="${k === range ? 'on' : ''}">${l}</button>`).join('')}</div>
          <a class="btn primary" href="#/pay"><i class="ti ti-send"></i>Send payment</a></div></div>
        <div id="db-notices" style="margin-bottom:14px"></div><div id="db-push" style="margin-bottom:14px"></div><div id="db-ai" style="margin-bottom:14px"></div>
        <div class="grid g4" style="margin-bottom:14px">
          ${kpi('Total sent', money(m.sent), 'Allowances, budgets, top-ups', 'arrow-up-right', 'tone-in')}
          ${kpi('Total spent', money(m.spent), `${m.n_expenses} expenses · ${m.sent ? Math.round((m.spent / m.sent) * 100) : 0}% of sent`, 'receipt', 'tone-out')}
          ${kpi('Net adjustments', money(m.adjust, { sign: true }), 'Corrections in this period', 'adjustments', 'tone-info')}
          ${kpi('Available balance', money(m.available), 'Held by all staff right now', 'wallet', 'tone-brand', 'accent')}
        </div>
        <div class="grid g4" style="margin-bottom:14px">
          ${kpi('Reports today', `${rp.today} <span class="faint" style="font-size:15px">of ${rp.staff}</span>`, `${d.missing_today.length} not in yet`, 'clipboard-check', 'tone-brand')}
          ${kpi('Tasks completed', `${completion}%`, `${rp.done} of ${rp.n} reports`, 'circle-check', 'tone-in')}
          ${kpi('Faulty laptops', rp.faulty, 'Latest report per school', 'device-laptop-off', rp.faulty ? 'tone-bad' : 'tone-in')}
          ${kpi('Waiting on you', m.pending_reviews + m.pending_requests, `${m.pending_reviews} expenses · ${m.pending_requests} requests`, 'bell-ringing', (m.pending_reviews + m.pending_requests) ? 'tone-out' : 'tone-in')}
        </div>
        <div class="grid g4" style="margin-bottom:14px">
          ${kpi('Clocked in today', `${at.in} <span class="faint" style="font-size:15px">of ${at.staff}</span>`, `${at.on_site} on site now`, 'login', 'tone-brand')}
          ${kpi('Late today', at.late, `Arrived after ${esc(at.work_start)}`, 'clock-exclamation', at.late ? 'tone-out' : 'tone-in')}
          ${kpi('Jobs to check', jb.to_check + jb.requested, `${jb.to_check} completed · ${jb.requested} logged by staff`, 'clipboard-check', (jb.to_check + jb.requested) ? 'tone-out' : 'tone-in')}
          ${kpi('Active jobs', jb.active, `${jb.overdue} overdue · ${jb.done} closed in period`, 'clipboard-list', jb.overdue ? 'tone-bad' : 'tone-info')}
        </div>
        <div class="grid g4" style="margin-bottom:14px">
          <a href="#/company" style="color:inherit;text-decoration:none">${kpi('Company wallet', money(d.company.balance), `${money(d.company.spent_today)} spent today`, 'building-bank', d.company.balance < 0 ? 'tone-bad' : 'tone-brand')}</a>
          <a href="#/company" style="color:inherit;text-decoration:none">${kpi('Company spend', money(d.company.spent_month), `This month · ${money(d.company.spent_week)} this week`, 'receipt', 'tone-out')}</a>
          <a href="#/projects" style="color:inherit;text-decoration:none">${kpi('Active projects', d.company.active_projects, `${money(d.company.income_month)} client payments this month`, 'briefcase', 'tone-info')}</a>
          <a href="#/queries" style="color:inherit;text-decoration:none">${kpi('Open queries', d.company.open_queries, 'Staff and contract staff', 'alert-triangle', d.company.open_queries ? 'tone-bad' : 'tone-in')}</a>
        </div>
        ${d.missing_today.length || at.missing.length ? `<div class="card card-pad" style="margin-bottom:14px;display:grid;gap:8px">
          ${at.missing.length ? `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><a class="muted small" href="#/attendance"><i class="ti ti-user-off"></i> Not clocked in:</a>
            ${at.missing.map((s) => `<a class="pill out" href="#/staff/${s.id}">${esc(s.name)}</a>`).join('')}</div>` : ''}
          ${d.missing_today.length ? `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="muted small"><i class="ti ti-clock-exclamation"></i> Not reported today:</span>
            ${d.missing_today.map((s) => `<a class="pill bad" href="#/staff/${s.id}">${esc(s.name)}</a>`).join('')}</div>` : ''}</div>` : ''}
        <div class="card" style="margin-bottom:14px"><div class="card-head"><h3>Today’s staff reports</h3><a href="#/staff-reports" class="small">All staff reports</a></div>
          <div id="db-reports">${App.loading()}</div></div>
        <div class="grid g-main" style="margin-bottom:14px">
          <div class="card"><div class="card-head"><h3>Sent vs spent</h3><span class="faint small">${d.by_day ? 'by day' : 'by month'}</span></div>
            <div class="card-body"><div class="chart-box"><canvas id="ch-money"></canvas></div></div></div>
          <div class="card"><div class="card-head"><h3>Spending by category</h3></div>
            <div class="card-body">${d.categories.length ? '<div class="chart-box"><canvas id="ch-cat"></canvas></div>' : App.empty('chart-donut', 'No spending yet')}</div></div>
        </div>
        <div class="grid g-main" style="margin-bottom:14px">
          <div class="card"><div class="card-head"><h3>Staff balance overview</h3><a href="#/balances" class="small">All balances</a></div>
            <div class="card-body">${d.balances.length ? `<div class="bars">${d.balances.filter((b) => +b.active).map((b) => `
              <a href="#/wallet/${b.id}" style="color:inherit;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(b.name)}</a>
              <div class="bar-track"><div class="bar-fill ${b.balance < 0 ? 'neg' : ''}" style="width:${Math.max(2, (Math.abs(b.balance) / maxBal) * 100)}%"></div></div>
              <span class="num ${b.balance < 0 ? 'bad' : ''}" style="font-weight:600;text-align:right">${money(b.balance)}</span>`).join('')}</div>` : App.empty('users', 'No staff yet', '', '<a class="btn sm" href="#/staff">Add staff</a>')}</div></div>
          <div class="card"><div class="card-head"><h3>Waiting on you</h3><a href="#/review" class="small">Review all</a></div>
            ${d.review.length || d.requests.length ? `<ul class="list">
              ${d.requests.map((x) => `<li class="li" onclick="location.hash='#/requests'"><div class="li-icon tone-in"><i class="ti ti-cash"></i></div>
                <div class="main-col"><div class="t">${esc(x.user_name)} · request</div><div class="s">${esc(x.purpose)}</div></div><span class="amt">${money(x.amount)}</span></li>`).join('')}
              ${d.review.map((t) => `<li class="li" data-txn="${t.id}"><div class="li-icon tone-out"><i class="ti ti-${catIcon(t.category)}"></i></div>
                <div class="main-col"><div class="t">${esc(t.user_name)} · ${esc(t.category)}</div><div class="s">${esc(t.description)}</div></div>
                <div style="text-align:right"><div class="amt out">${money(t.amount)}</div>${t.status === 'queried' ? statusPill('queried') : `<span style="white-space:nowrap">
                <button class="btn sm success" data-q="approved" aria-label="Approve"><i class="ti ti-check"></i></button><button class="btn sm danger" data-q="rejected" aria-label="Reject"><i class="ti ti-x"></i></button></span>`}</div></li>`).join('')}
            </ul>` : App.empty('checks', 'All caught up')}</div>
        </div>
        <div class="grid g3" style="margin-bottom:14px">
          <div class="card"><div class="card-head"><h3>Top 10 expenses</h3></div>
            ${d.top_expenses.length ? `<ul class="list">${d.top_expenses.map((t) => `<li class="li" data-txn="${t.id}"><div class="main-col"><div class="t">${esc(t.description || t.category)}</div>
              <div class="s">${esc(t.user_name)} · ${esc(fmtDate(t.txn_date, false))}</div></div><span class="amt out">${money(t.amount, { short: true })}</span></li>`).join('')}</ul>` : App.empty('receipt-off', 'No expenses')}</div>
          <div class="card"><div class="card-head"><h3>Top spenders</h3></div><div class="card-body">${d.top_spenders.length ? '<div class="chart-box sm"><canvas id="ch-spend"></canvas></div>' : App.empty('users', 'No spending')}</div></div>
          <div class="card"><div class="card-head"><h3>What staff did</h3></div><div class="card-body">${d.by_work_type.length ? '<div class="chart-box sm"><canvas id="ch-work"></canvas></div>' : App.empty('chart-pie', 'No reports')}</div></div>
        </div>
        <div class="grid g-main">
          <div class="card"><div class="card-head"><h3>Reports by task status</h3><a href="#/reports" class="small">All reports</a></div>
            <div class="card-body">${rp.n ? '<div class="chart-box"><canvas id="ch-rep"></canvas></div>' : App.empty('clipboard', 'No reports in this period')}</div></div>
          <div class="card"><div class="card-head"><h3>Reports by school</h3><a href="#/issues" class="small">Issues board</a></div>
            <div class="card-body">${d.by_location.length ? '<div class="chart-box"><canvas id="ch-loc"></canvas></div>' : App.empty('school', 'No reports')}
            ${d.faulty_by_location.some((f) => +f.laptops_faulty) ? `<div class="sec-title">Faulty laptops (latest)</div><div class="chips">${d.faulty_by_location.filter((f) => +f.laptops_faulty).map((f) =>
              `<span class="pill bad">${esc(f.location)}: ${f.laptops_faulty}/${f.laptops_total || '?'}</span>`).join('')}</div>` : ''}</div></div>
        </div>`;

      App.renderNotices?.($('#db-notices', ctx.el));
      App.renderPushPrompt?.($('#db-push', ctx.el));
      App.renderAiCard?.($('#db-ai', ctx.el));
      App.renderTodayReports?.($('#db-reports', ctx.el));
      $$('#db-range button', ctx.el).forEach((b) => b.addEventListener('click', () => { range = b.dataset.r; App.store.set('dt-range', range); ctx.refresh(); }));
      $$('[data-txn]', ctx.el).forEach((r) => r.addEventListener('click', () => App.openTxn(+r.dataset.txn)));
      $$('[data-q]', ctx.el).forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); App.review([+b.closest('[data-txn]').dataset.txn], b.dataset.q); }));

      // Money chart
      const keys = buckets(d.from, d.to, d.by_day);
      const byKey = Object.fromEntries(d.series.map((s) => [s.b, s]));
      App.chart($('#ch-money', ctx.el), {
        data: {
          labels: keys.map((k) => bucketLabel(k, d.by_day)),
          datasets: [
            { type: 'bar', label: 'Sent', data: keys.map((k) => +(byKey[k]?.sent || 0)), backgroundColor: pal[1], borderRadius: 4, order: 2 },
            { type: 'bar', label: 'Spent', data: keys.map((k) => +(byKey[k]?.spent || 0)), backgroundColor: pal[2], borderRadius: 4, order: 2 },
            { type: 'line', label: 'Net', data: keys.map((k) => +(byKey[k]?.sent || 0) - +(byKey[k]?.spent || 0) + +(byKey[k]?.adjust || 0)), borderColor: pal[0], backgroundColor: pal[0], tension: 0.3, pointRadius: keys.length > 31 ? 0 : 2, order: 1 },
          ],
        },
        options: { interaction: { mode: 'index', intersect: false }, plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${money(c.parsed.y)}` } } },
          scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 10 } }, y: { ticks: { callback: (v) => moneyShort(v) } } } },
      });
      if (d.categories.length) {
        App.chart($('#ch-cat', ctx.el), {
          type: 'doughnut',
          data: { labels: d.categories.map((c) => c.label), datasets: [{ data: d.categories.map((c) => +c.value), backgroundColor: pal, borderWidth: 2, borderColor: App.cssVar('--surface') }] },
          options: { cutout: '64%', plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: (c) => `${c.label}: ${money(c.parsed)}` } } } },
        });
      }
      if (d.top_spenders.length) {
        App.chart($('#ch-spend', ctx.el), {
          type: 'bar',
          data: { labels: d.top_spenders.map((s) => s.label), datasets: [{ data: d.top_spenders.map((s) => +s.value), backgroundColor: pal[2], borderRadius: 4 }] },
          options: { indexAxis: 'y', plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => money(c.parsed.x) } } }, scales: { x: { ticks: { callback: (v) => moneyShort(v) } }, y: { grid: { display: false } } } },
        });
      }
      if (d.by_work_type.length) {
        App.chart($('#ch-work', ctx.el), {
          type: 'doughnut',
          data: { labels: d.by_work_type.map((c) => c.label || 'Not set'), datasets: [{ data: d.by_work_type.map((c) => +c.value), backgroundColor: pal, borderWidth: 2, borderColor: App.cssVar('--surface') }] },
          options: { cutout: '60%', plugins: { legend: { position: 'bottom', labels: { font: { size: 11 } } } } },
        });
      }
      if (rp.n) {
        const statusKeys = [['Yes – completed', 'Completed', pal[1]], ['Partially completed', 'Partial', pal[2]], ['No – not completed', 'Not completed', App.cssVar('--bad')]];
        App.chart($('#ch-rep', ctx.el), {
          type: 'bar',
          data: {
            labels: keys.map((k) => bucketLabel(k, d.by_day)),
            datasets: statusKeys.map(([s, l, c]) => ({ label: l, backgroundColor: c, borderRadius: 3, data: keys.map((k) => +(d.rep_series.find((x) => x.b === k && x.finished === s)?.n || 0)) })),
          },
          options: { interaction: { mode: 'index', intersect: false }, scales: { x: { stacked: true, grid: { display: false }, ticks: { maxTicksLimit: 10 } }, y: { stacked: true, ticks: { precision: 0 } } } },
        });
      }
      if (d.by_location.length) {
        App.chart($('#ch-loc', ctx.el), {
          type: 'bar',
          data: { labels: d.by_location.map((x) => x.label || 'Not set'), datasets: [{ data: d.by_location.map((x) => +x.value), backgroundColor: pal[0], borderRadius: 4 }] },
          options: { indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: { ticks: { precision: 0 } }, y: { grid: { display: false } } } },
        });
      }
    };
    ctx.refresh = () => { App.destroyCharts(); load().catch(() => {}); };
    await load();
  }, { title: 'Overview', admin: true, live: true });

  /* ---------------------------------------------------------- staff setup */
  const ROLE_CHOICES = [
    ['staff', 'Staff', 'Does the field work: jobs, reports, lessons, attendance.'],
    ['supervisor', 'Supervisor', 'Runs jobs, tasks, lessons and follow-ups. Proposes queries for management to issue; recommends extra time.'],
    ['subadmin', 'Sub admin', 'Runs jobs, tasks, lessons, queries and memos. No payroll or wallets; recommends extra time.'],
    ['manager', 'Manager', 'Everything a sub admin does, plus approving extra time, reviewing expenses, deciding funding requests and managing staff accounts.'],
    ['admin', 'Admin', 'Full access, including payroll, wallets, company and settings.'],
  ];
  /** Account modal: name, email, role, active, password. */
  function editUser(u, onSaved, opts = {}) {
    const isNew = !u;
    if (u && opts.leave && !u.leave_from) u = { ...u, leave_from: App.cfg.today };
    u = u || { name: '', email: '', phone: '', schools: [], role: 'staff', active: 1 };
    const el = App.modal(isNew ? 'Add staff' : `Edit ${esc(u.name)}`, `
      <form id="us-form" novalidate>
        <div class="form-row"><div class="field"><label for="us-n">Full name <span class="req">*</span></label><input id="us-n" name="name" value="${esc(u.name)}" autofocus></div>
          <div class="field"><label for="us-e">Email <span class="req">*</span></label><input type="email" id="us-e" name="email" value="${esc(u.email)}" placeholder="name@devtech.ng"></div></div>
        <div class="field"><label for="us-p">Phone</label><input type="tel" id="us-p" name="phone" value="${esc(u.phone)}" placeholder="0803 000 0000"></div>
        ${App.schoolsField(u.schools || [])}
        <div class="form-row"><div class="field" data-field="role"><div class="label">Role</div><div class="opts">
          ${ROLE_CHOICES.filter(([r]) => App.isAdmin() || ['staff', 'supervisor', 'subadmin'].includes(r)).map(([r, l, tip]) =>
            `<label class="opt" title="${esc(tip)}"><input type="radio" name="role" value="${r}" ${(u.role || 'staff') === r ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
          <div class="field"><div class="label">Status</div><label class="check-row" style="padding:9px 12px"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}><span>Active (can sign in)</span></label>
            <div class="help">Untick for someone who has left: they can't sign in and drop off every list.</div></div></div>
        <label class="check-row"><input type="checkbox" name="on_leave" id="us-leave" ${u.leave_from ? 'checked' : ''}><span>On leave (still has an account, but is left off the dashboard, attendance, absence charges and payments)</span></label>
        <div id="us-leave-f" class="form-row" style="${u.leave_from ? '' : 'display:none'}">
          <div class="field"><label for="us-lf">From</label><input type="date" id="us-lf" name="leave_from" value="${esc(u.leave_from || App.cfg.today)}"></div>
          <div class="field" data-field="leave_to"><label for="us-lt">Back on</label><input type="date" id="us-lt" name="leave_to" value="${esc(u.leave_to || '')}"><div class="help">The last day of leave. Leave blank if not known.</div></div>
          <div class="field"><label for="us-ln">Note</label><input id="us-ln" name="leave_note" maxlength="200" value="${esc(u.leave_note || '')}" placeholder="e.g. Annual leave"></div></div>
        <div class="field"><label for="us-pw">${isNew ? 'Starting password' : 'Set a new password'} ${isNew ? '<span class="req">*</span>' : ''}</label>
          <div style="display:flex;gap:8px"><input type="text" id="us-pw" name="password" placeholder="${isNew ? 'At least 8 characters' : 'Leave blank to keep the current one'}" autocomplete="new-password">
          <button type="button" class="btn" id="us-gen" title="Generate"><i class="ti ti-wand"></i></button></div>
          <div class="help">Share it with them privately. They can change it under Profile.</div></div>
        <label class="check-row"><input type="checkbox" name="send_welcome" ${isNew ? 'checked' : ''}><span>Email them their sign-in details (when a password is set and email is configured)</span></label>
      </form>`, `<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="us-save">${isNew ? 'Create account' : 'Save'}</button>`);
    const form = $('#us-form', el);
    $('#us-gen', el).addEventListener('click', () => { form.password.value = genPass(); });
    $('#us-leave', el).addEventListener('change', (e) => { $('#us-leave-f', el).style.display = e.target.checked ? '' : 'none'; });
    $('#us-save', el).addEventListener('click', async (ev) => {
      const d = App.formData(form);
      if (!isNew) d.id = u.id;
      try {
        await App.busy(ev.currentTarget, () => api('user_save', { data: d }));
        App.closeAll();
        toast(isNew ? 'Account created' : 'Saved');
        if (d.password) App.confirm('Password set', `Share these with ${esc(d.name)}:<br><br><b>Email:</b> ${esc(d.email)}<br><b>Password:</b> <code>${esc(d.password)}</code>`, { ok: 'Done' });
        onSaved && onSaved();
      } catch (err) { App.showErrors(form, err.fields); App.fail(err); }
    });
  }
  App.editUser = editUser;
  const genPass = () => {
    const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    const r = crypto.getRandomValues(new Uint32Array(10));
    return Array.from(r, (n) => a[n % a.length]).join('');
  };

  App.route('staff', async (ctx) => {
    const load = async () => {
      const items = (await api('users_list')).items;
      const noPass = items.filter((u) => !u.has_password && u.active);
      ctx.el.innerHTML = `
        <div class="page-head"><div><h1>Staff setup</h1><p class="muted">${items.filter((u) => u.active).length} active accounts</p></div>
          <div class="actions"><button class="btn primary" id="st-add"><i class="ti ti-user-plus"></i>Add staff</button></div></div>
        ${noPass.length ? `<div class="banner" style="margin-bottom:14px"><i class="ti ti-key"></i>${noPass.length} account${noPass.length > 1 ? 's have' : ' has'} no password yet (created by import). Set one so they can sign in.</div>` : ''}
        <div class="card"><div class="table-wrap"><table class="tbl"><thead><tr><th>Name</th><th class="hide-sm">Email</th><th class="hide-sm">Phone</th><th>School</th>${App.isAdmin() ? '<th class="r">Balance</th>' : ''}<th class="hide-sm">Last report</th><th>Status</th><th></th></tr></thead><tbody>
          ${items.map((u) => `<tr class="click" data-u="${u.id}" style="${u.active ? '' : 'opacity:.55'}">
            <td><div style="display:flex;gap:8px;align-items:center"><div class="avatar sm">${esc(App.initials(u.name))}</div><div><div style="font-weight:500">${esc(u.name)}</div><div class="faint small mobile-only">${esc(u.email)}</div></div></div></td>
            <td class="hide-sm">${esc(u.email)}</td><td class="hide-sm">${esc(u.phone)}</td><td>${esc(u.location)}</td>
            ${'balance' in u ? `<td class="r num ${u.balance < 0 ? 'bad' : ''}">${money(u.balance)}</td>` : ''}
            <td class="hide-sm">${u.last_report ? esc(fmtDate(u.last_report)) : '<span class="faint">—</span>'}</td>
            <td>${u.role !== 'staff' ? `<span class="pill ${u.role === 'admin' ? 'brand' : 'info'}">${esc(App.roleLabel(u.role))}</span>` : ''} ${u.suspended_until ? `<span class="pill bad">Suspended until ${esc(fmtDate(u.suspended_until, false))}</span> ` : ''}${u.active && u.on_leave ? `<span class="pill out" title="${esc(u.leave_note || '')}">On leave${u.leave_to ? ' until ' + esc(fmtDate(u.leave_to, false)) : ''}</span> ` : ''}${!u.active ? '<span class="pill">Inactive</span>' : !u.has_password ? '<span class="pill out">No password</span>' : u.last_login ? `<span class="faint small">${esc(ago(u.last_login))}</span>` : '<span class="pill info">Never signed in</span>'}</td>
            <td style="white-space:nowrap">${App.isAdmin() || !['admin', 'manager'].includes(u.role) ? '<button class="btn sm ghost" data-edit-u aria-label="Account and password" title="Account &amp; password"><i class="ti ti-key"></i></button>' : ''}<i class="ti ti-chevron-right faint"></i></td></tr>`).join('')}</tbody></table></div></div>`;
      $('#st-add', ctx.el).addEventListener('click', () => editUser(null, load));
      $$('[data-u]', ctx.el).forEach((r) => r.addEventListener('click', (e) => {
        if (e.target.closest('[data-edit-u]')) editUser(items.find((u) => u.id === +r.dataset.u), load);
        else App.go(`staff/${r.dataset.u}`);
      }));
    };
    ctx.refresh = () => load().catch(() => {});
    await load();
  }, { title: 'Staff setup', can: App.canManageAccounts });

  /** Sub admin: the team list, view only. Accounts, passwords and balances stay with the admin. */
  App.route('staff', async (ctx) => {
    const load = async () => {
      const items = (await api('users_list')).items.filter((u) => u.active);
      ctx.el.innerHTML = `
        <div class="page-head"><div><h1>Staff</h1><p class="muted">${items.length} active people. Open someone to see their jobs, attendance, reports and queries.</p></div></div>
        <div class="card"><div class="table-wrap"><table class="tbl"><thead><tr><th>Name</th><th class="hide-sm">Phone</th><th>School</th><th class="hide-sm">Last report</th><th></th></tr></thead><tbody>
          ${items.map((u) => `<tr class="click" data-u="${u.id}">
            <td><div style="display:flex;gap:8px;align-items:center"><div class="avatar sm">${esc(App.initials(u.name))}</div><div><div style="font-weight:500">${esc(u.name)}</div><div class="faint small">${u.role !== 'staff' ? esc(App.roleLabel(u.role)) : esc(u.email)}</div></div></div></td>
            <td class="hide-sm">${u.phone ? `<a href="tel:${esc(u.phone)}">${esc(u.phone)}</a>` : ''}</td><td>${esc(u.location)}</td>
            <td class="hide-sm">${u.last_report ? esc(fmtDate(u.last_report)) : '<span class="faint">—</span>'}</td>
            <td><i class="ti ti-chevron-right faint"></i></td></tr>`).join('')}</tbody></table></div></div>`;
      $$('[data-u]', ctx.el).forEach((r) => r.addEventListener('click', () => App.go(`staff/${r.dataset.u}`)));
    };
    ctx.refresh = () => load().catch(() => {});
    await load();
  }, { title: 'Staff', manager: true });

  /* --------------------------------------------------------------- import */
  App.route('import', async (ctx) => {
    ctx.el.innerHTML = `
      <div class="page-head"><div><h1>Import history</h1><p class="muted">Bring in your Google Sheets data. Re-importing the same file skips rows that are already in.</p></div></div>
      <div class="grid g2">
        <div class="card"><div class="card-head"><h3><i class="ti ti-clipboard-text"></i> Daily work reports</h3></div><div class="card-body">
          <ol class="muted small" style="padding-left:18px;margin:0 0 12px">
            <li>Open the "Daily Staff Work Progress Report" sheet.</li>
            <li>Go to the <b>Form responses 1</b> tab, then File → Download → Comma-separated values (.csv).</li>
            <li>Upload it here. Staff accounts are created from the email column (set their passwords afterwards in Staff setup).</li></ol>
          <form id="im-rep"><input type="file" name="csv" accept=".csv,text/csv,.tsv" required>
          <button class="btn primary" style="margin-top:12px" type="submit"><i class="ti ti-upload"></i>Import reports</button></form>
          <div id="im-rep-out" style="margin-top:12px"></div></div></div>
        <div class="card"><div class="card-head"><h3><i class="ti ti-wallet"></i> Expense console history</h3></div><div class="card-body">
          <ol class="muted small" style="padding-left:18px;margin:0 0 12px">
            <li>Open your expense console sheet and download each tab (payments, expenses, adjustments) as CSV.</li>
            <li>Upload one file, match its columns, check the preview, then import.</li>
            <li>Add staff accounts first so names can be matched.</li></ol>
          <form id="im-exp"><input type="file" name="csv" accept=".csv,text/csv,.tsv" required>
          <button class="btn primary" style="margin-top:12px" type="submit"><i class="ti ti-table-import"></i>Preview file</button></form>
          <div id="im-exp-out" style="margin-top:12px"></div></div></div>
      </div>`;
    const summary = (r, extra = '') => `<div class="note-box" style="white-space:normal"><b class="in"><i class="ti ti-circle-check"></i> ${r.added} added</b> · ${r.skipped} skipped${extra}
      ${r.users_created?.length ? `<div style="margin-top:8px"><b>${r.users_created.length} staff accounts created</b> (no password yet): ${r.users_created.map(esc).join(', ')}. <a href="#/staff">Set passwords</a></div>` : ''}
      ${r.unknown_staff?.length ? `<div style="margin-top:8px" class="bad"><b>Unmatched staff names</b> (rows skipped): ${r.unknown_staff.map(esc).join(', ')}. Add them in <a href="#/staff">Staff setup</a> and import again.</div>` : ''}
      ${r.unmatched_columns?.length ? `<div style="margin-top:8px" class="faint small">Columns kept as extra answers: ${r.unmatched_columns.map(esc).join('; ')}</div>` : ''}
      ${r.problems?.length ? `<div style="margin-top:8px" class="small bad">${r.problems.map(esc).join('<br>')}</div>` : ''}</div>`;

    $('#im-rep', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target.csv.files[0];
      if (!f) { toast('Choose a CSV file first.', true); return; }
      try {
        const r = await App.busy(e.submitter, () => api('import_reports', { data: {}, files: [{ field: 'csv', file: f }] }));
        $('#im-rep-out', ctx.el).innerHTML = summary(r);
        toast(`${r.added} reports imported`);
      } catch (err) { App.fail(err); }
    });

    $('#im-exp', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target.csv.files[0];
      if (!f) { toast('Choose a CSV file first.', true); return; }
      let p;
      try { p = await App.busy(e.submitter, () => api('import_expenses_preview', { data: {}, files: [{ field: 'csv', file: f }] })); } catch (err) { App.fail(err); return; }
      const cols = p.header.map((h, i) => [i, h || `Column ${i + 1}`]);
      const sel = (k, label, req = false) => `<div class="field"><label>${label}${req ? ' <span class="req">*</span>' : ''}</label><select name="${k}">${App.opts(cols, p.guess[k] ?? '', { placeholder: '— not in file —' })}</select></div>`;
      const out = $('#im-exp-out', ctx.el);
      out.innerHTML = `<form id="im-map" class="note-box" style="white-space:normal"><b>${p.total} rows found.</b> Match the columns:
        <div class="form-row" style="margin-top:10px">${sel('date', 'Date', true)}${sel('amount', 'Amount', true)}</div>
        <div class="form-row">${sel('staff', 'Staff name')}${sel('email', 'Staff email')}</div>
        <div class="form-row">${sel('kind', 'Type (sent / spent / adjustment)')}${sel('category', 'Category')}</div>
        <div class="form-row">${sel('description', 'Purpose / description')}${sel('receipt', 'Receipt link')}</div>
        <div class="form-row"><div class="field"><label>If there's no type column, every row is…</label><select name="fixed_kind">${App.opts([['credit', 'Money sent to staff'], ['debit', 'Staff expense'], ['adjust', 'Adjustment (+/-)']], '', { placeholder: 'Use the type column' })}</select></div>
          <div class="field"><label>Dates are written</label><select name="date_order">${App.opts([['dmy', 'Day first (13/01/2026)'], ['mdy', 'Month first (01/13/2026)']], 'dmy')}</select></div></div>
        <div class="table-wrap" style="max-height:240px;margin:6px 0 12px;background:var(--surface);border-radius:8px"><table class="tbl"><thead><tr>${p.header.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
          <tbody>${p.rows.map((r) => `<tr>${p.header.map((_, i) => `<td class="ellipsis">${esc(r[i] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <button class="btn primary" type="submit"><i class="ti ti-database-import"></i>Import ${p.total} rows</button></form>`;
      $('#im-map', out).addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const d = App.formData(ev.target);
        const map = {};
        ['date', 'amount', 'staff', 'email', 'kind', 'category', 'description', 'receipt'].forEach((k) => { if (d[k] !== '') map[k] = +d[k]; });
        try {
          const r = await App.busy(ev.submitter, () => api('import_expenses_commit', { data: { token: p.token, map, fixed_kind: d.fixed_kind, date_order: d.date_order } }));
          out.innerHTML = summary(r);
          toast(`${r.added} transactions imported`);
        } catch (err) { App.fail(err); }
      });
    });
  }, { title: 'Import history', admin: true });

  /* ------------------------------------------------------------- settings */
  /** Visibility switches (company setting and per-staff override share this markup). */
  function visFields(v, cats) {
    const row = (name, on, label) => `<label class="check-row" style="margin-bottom:8px"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
    return row('statement', v.statement, 'Show the <b>My deductions</b> statement page')
      + row('amounts', v.amounts, 'Show amounts (₦). Off: staff see what they were charged for and why, but not how much')
      + row('before_publish', v.before_publish, 'Show amounts before you publish the month on the Payroll page (off: only published months show amounts)')
      + row('weekly_report', v.weekly_report, 'Send the weekly performance report')
      + `<div class="field" style="margin-top:6px"><div class="label">Deductions staff can see</div><div class="opts">${Object.entries(cats).map(([k, label]) =>
        `<label class="opt"><input type="checkbox" data-cat="${k}" ${v.categories[k] ? 'checked' : ''}><span>${esc(label)}</span></label>`).join('')}</div>
        <div class="help">A hidden kind is still charged, but isn't shown or alerted. Published payslips always show everything.</div></div>`;
  }
  function visRead(form) {
    const v = { categories: {} };
    ['statement', 'amounts', 'before_publish', 'weekly_report'].forEach((k) => { v[k] = !!form.querySelector(`[name=${k}]`)?.checked; });
    form.querySelectorAll('[data-cat]').forEach((c) => { v.categories[c.dataset.cat] = c.checked; });
    return v;
  }
  App.visFields = visFields;
  App.visRead = visRead;

  App.route('settings', async (ctx) => {
    const s = (await api('settings_get')).settings;
    const list = (k, label, help) => `<div class="field"><label for="se-${k}">${label}</label><textarea id="se-${k}" name="${k}" rows="6">${esc((s[k] || []).join('\n'))}</textarea><div class="help">${help}</div></div>`;
    const sm = s.smtp || {};
    const rm = s.reminders;
    const dr = s.due_reminders;
    const ml = (m) => (App.minLabel ? App.minLabel(m) : `${m} min`);
    const pr = s.pay_rules;
    const payField = (k, label, unit = 'money') => `<div class="field"><label for="se-pay-${k}">${label}${unit === 'money' ? ` (${esc(App.cfg.currency)})` : ''}</label><input type="number" id="se-pay-${k}" name="${k}" min="0" step="${unit === 'money' ? '0.01' : '1'}" value="${esc(pr[k])}"></div>`;
    ctx.el.innerHTML = `
      <div class="page-head"><div><h1>Settings</h1></div></div>
      <form class="card card-pad" id="se-co" style="margin-bottom:14px"><div style="display:flex;gap:14px;align-items:center;margin-bottom:14px">
        <img src="assets/logo.png" alt="" class="login-logo" style="height:48px;border:1px solid var(--border)"><div><h3>Company</h3><p class="muted small">Shown on the sign-in page, emails and the sidebar.</p></div></div>
        <div class="form-row"><div class="field"><label for="se-cn">Company name</label><input id="se-cn" name="company_name" value="${esc(s.company_name || '')}"></div>
          <div class="field"><label for="se-ca">Address</label><input id="se-ca" name="company_address" value="${esc(s.company_address || '')}"></div></div>
        <p class="muted small" style="margin:4px 0 10px">Letterhead on staff statements of account (PDF): phone, email and who signs them.</p>
        <div class="form-row"><div class="field"><label for="se-lp">Phone</label><input id="se-lp" name="lh_phone" value="${esc(s.letterhead?.phone || '')}"></div>
          <div class="field"><label for="se-le">Email</label><input id="se-le" name="lh_email" value="${esc(s.letterhead?.email || '')}"></div></div>
        <div class="form-row"><div class="field"><label for="se-ls">Signed by</label><input id="se-ls" name="lh_signatory" value="${esc(s.letterhead?.signatory || '')}"></div>
          <div class="field"><label for="se-lt">Their title</label><input id="se-lt" name="lh_signatory_title" value="${esc(s.letterhead?.signatory_title || '')}"></div></div>
        <button class="btn primary" type="submit">Save company details</button></form>
      <div class="grid g2">
        <form class="card card-pad" id="se-lists"><h3 style="margin-bottom:14px">Lists</h3>
          ${list('locations', 'Schools / locations', 'One per line. Used in reports and staff profiles.')}
          ${list('expense_categories', 'Expense categories', 'One per line. Staff pick from these when logging expenses.')}
          ${list('credit_types', 'Payment types', 'One per line, e.g. Daily allowance, Work budget, Top-up.')}
          ${list('company_expense_categories', 'Company expense categories', 'One per line. Used for company wallet expenses, e.g. Inverter installation, CCTV installation, Procurement.')}
          ${list('project_categories', 'Project types', 'One per line. The kinds of contract work you take on.')}
          ${list('lesson_subjects', 'Lesson subjects', 'One per line, e.g. Coding, Robotics. Staff pick one for each lesson plan.')}
          ${list('class_levels', 'Classes / grades', 'One per line, e.g. Grade 1 … Grade 6, JSS1. Suggested when staff log the classes they taught.')}
          <div class="field"><label for="se-al">Default daily allowance (${esc(App.cfg.currency)})</label><input type="number" id="se-al" name="daily_allowance_default" value="${esc(s.daily_allowance_default || '')}" min="0" step="0.01"><div class="help">Pre-fills the amount on Send payment.</div></div>
          <button class="btn primary" type="submit">Save lists</button></form>
        <form class="card card-pad" id="se-smtp"><h3 style="margin-bottom:4px">Email notifications</h3>
          <p class="muted small" style="margin-bottom:14px">Use an email account from cPanel → Email Accounts → Connect Devices for these details.</p>
          <label class="check-row" style="margin-bottom:14px"><input type="checkbox" name="enabled" ${sm.enabled ? 'checked' : ''}><span>Send email notifications</span></label>
          <div class="form-row"><div class="field"><label>SMTP host</label><input name="host" value="${esc(sm.host || '')}" placeholder="mail.devtech.ng"></div>
            <div class="field"><label>Port</label><input type="number" name="port" value="${esc(sm.port || 465)}"></div></div>
          <div class="form-row"><div class="field"><label>Security</label><select name="secure">${App.opts([['ssl', 'SSL (port 465)'], ['tls', 'STARTTLS (port 587)'], ['none', 'None']], sm.secure || 'ssl')}</select></div>
            <div class="field"><label>Username</label><input name="user" value="${esc(sm.user || '')}" autocomplete="off"></div></div>
          <div class="form-row"><div class="field"><label>Password</label><input type="password" name="pass" value="${esc(sm.pass || '')}" autocomplete="new-password"></div>
            <div class="field"><label>From email</label><input type="email" name="from_email" value="${esc(sm.from_email || '')}" placeholder="portal@devtech.ng"></div></div>
          <div class="field"><label>From name</label><input name="from_name" value="${esc(sm.from_name || '')}"></div>
          <div class="actions"><button class="btn primary" type="submit">Save email settings</button><button class="btn" type="button" id="se-test"><i class="ti ti-mail-forward"></i>Send test email</button></div></form>
        <form class="card card-pad" id="se-ai"><h3 style="margin-bottom:4px">AI assistant</h3>
          <p class="muted small" style="margin-bottom:14px">The AI reads jobs, staff reports and attendance and suggests follow-ups for management. It only suggests; nothing is created until someone clicks Create.
            Usage is billed to the AI account whose key you enter. Save a key for both to switch between them on the AI page.</p>
          <label class="check-row" style="margin-bottom:10px"><input type="checkbox" name="enabled" ${s.ai.enabled ? 'checked' : ''}><span>Turn on the AI assistant</span></label>
          <label class="check-row" style="margin-bottom:14px"><input type="checkbox" name="daily_brief" ${s.ai.daily_brief ? 'checked' : ''}><span>Send management an AI morning brief at the reminder time</span></label>
          <div class="field"><label for="se-aiprov">Use</label><select id="se-aiprov" name="provider" style="max-width:280px">${App.opts([['claude', 'Claude (Anthropic)'], ['openai', 'ChatGPT (OpenAI)']], s.ai.provider)}</select>
            <div class="help">Used for the morning brief and as the default on the AI page.</div></div>
          ${s.ai.curl ? '' : '<p class="small" style="margin-bottom:12px;color:var(--bad, #A32D2D)">The AI assistant needs the PHP curl extension. Turn it on in cPanel → Select PHP Version.</p>'}
          <div data-ai-prov="claude">
            <div class="field"><label for="se-aikey">Claude API key</label><input type="password" id="se-aikey" name="key" value="${esc(s.ai.key)}" autocomplete="new-password" placeholder="sk-ant-…">
              <div class="help">From <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>. Model: ${esc(s.ai.model)}. Stored encrypted; leave as is to keep the saved key.</div></div>
            <button class="btn" type="button" data-ai-test="claude" style="margin-bottom:14px"><i class="ti ti-plug-connected"></i>Test Claude</button></div>
          <div data-ai-prov="openai">
            <div class="form-row"><div class="field"><label for="se-oaikey">OpenAI API key</label><input type="password" id="se-oaikey" name="openai_key" value="${esc(s.ai.openai_key)}" autocomplete="new-password" placeholder="sk-…">
              <div class="help">From <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener">platform.openai.com</a>. Stored encrypted.</div></div>
              <div class="field"><label for="se-oaimodel">ChatGPT model</label><input id="se-oaimodel" name="openai_model" value="${esc(s.ai.openai_model)}" placeholder="gpt-5">
              <div class="help">Type a newer model name here when OpenAI releases one.</div></div></div>
            <button class="btn" type="button" data-ai-test="openai" style="margin-bottom:14px"><i class="ti ti-plug-connected"></i>Test ChatGPT</button></div>
          <div class="actions"><button class="btn primary" type="submit">Save AI settings</button></div></form>
        <form class="card card-pad" id="se-google"><h3 style="margin-bottom:4px">Phone alerts &amp; Google Tasks</h3>
          <p class="muted small" style="margin-bottom:14px">Phone alerts need nothing set up: each staff member turns them on from their profile (${+s.push_devices} so far). They need the portal on HTTPS.</p>
          <p class="muted small" style="margin-bottom:10px">For Google Tasks, make an OAuth client in <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Google Cloud Console</a> (type <b>Web application</b>) and turn on the <b>Google Tasks API</b>. Staff then link their own Google account from their profile (${+s.google.linked} linked).</p>
          <div class="field"><label>Authorised redirect URI</label><input readonly value="${esc(s.google.redirect_uri)}" onclick="this.select()"><div class="help">Paste this into the OAuth client exactly. Set <b>base_url</b> in config.php if it shows the wrong address.</div></div>
          <div class="field"><label for="se-gid">Client ID</label><input id="se-gid" name="client_id" value="${esc(s.google.client_id)}" autocomplete="off" placeholder="…apps.googleusercontent.com"></div>
          <div class="field"><label for="se-gsec">Client secret</label><input type="password" id="se-gsec" name="client_secret" value="${esc(s.google.client_secret)}" autocomplete="new-password"></div>
          <button class="btn primary" type="submit">Save Google settings</button></form>
        <div class="card card-pad" id="se-gdrive"><h3 style="margin-bottom:4px">Sheets &amp; docs: company Google Drive</h3>
          <p class="muted small">Loading…</p></div>
        <form class="card card-pad" id="se-att"><h3 style="margin-bottom:4px">Attendance</h3>
          <p class="muted small" style="margin-bottom:14px">Staff clock in and out on their phone with a selfie and a fresh GPS reading. Phones only share location on HTTPS.
            School GPS points are set on each <a href="#/clients">client</a>.</p>
          <div class="form-row"><div class="field"><label for="se-ws">Work starts at</label><input type="time" id="se-ws" name="work_start" value="${esc(s.work_start)}"></div>
            <div class="field"><label for="se-we">Work ends at</label><input type="time" id="se-we" name="work_end" value="${esc(s.work_end)}"></div></div>
          <div class="field"><label for="se-grace">Grace period (minutes)</label><input type="number" id="se-grace" name="late_grace" min="0" max="120" value="${esc(s.late_grace)}" style="max-width:160px">
            <div class="help">Clock-ins after the start time plus this grace are marked late and need a reason. Leaving before the end time needs a reason too.</div></div>
          <div class="field"><div class="label">Working days</div><div class="opts">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d, i) =>
            `<label class="opt"><input type="checkbox" data-multi="1" name="work_days" value="${i + 1}" ${s.work_days.includes(i + 1) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div>
            <div class="help">A working day with no clock-in counts as absent in the attendance report.</div></div>
          <label class="check-row" style="margin-bottom:14px"><input type="checkbox" name="require_signoff" ${s.require_signoff ? 'checked' : ''}><span>Jobs need the client's signature when completed (staff must give a reason if the client can't sign)</span></label>
          <button class="btn primary" type="submit">Save attendance settings</button></form>
        <form class="card card-pad" id="se-pay"><h3 style="margin-bottom:4px">Pay rules</h3>
          <p class="muted small" style="margin-bottom:14px">How <a href="#/payroll">Payroll</a> adjusts each month's salary from attendance. Lateness uses the work start and grace above.</p>
          <div class="form-row">${payField('late', 'Late, per day')}${payField('very_late', 'Very late, instead')}</div>
          <div class="form-row">${payField('very_late_min', 'Very late after (minutes)', 'min')}${payField('absent', 'Absent without approval')}</div>
          <div class="form-row">${payField('absent_notified', 'Failed to clock in, notified')}${payField('report_missing', 'No daily report')}</div>
          <div class="form-row"><div class="field"><label for="se-pay-rd">Report deadline</label><input type="time" id="se-pay-rd" name="report_deadline" value="${esc(pr.report_deadline)}"></div>${payField('job_failure', 'Job order failure (preset)')}</div>
          <h4 style="margin:16px 0 4px">Overtime</h4>
          <p class="muted small" style="margin-bottom:10px">Clocking out late only records overtime. Staff file an <a href="#/overtime">overtime report</a> with what they did, what it achieved and evidence; an admin or manager then approves the productive hours. Only verified hours are paid.</p>
          <div class="form-row">${payField('overtime_rate', 'Overtime, per verified hour')}${payField('overtime_min', 'Overtime after closing (minutes)', 'min')}</div>
          <div class="form-row">${payField('overtime_report_days', 'Days staff have to file a skipped report', 'days')}<div class="field"><label for="se-pay-of">Overtime reports start from</label><input type="date" id="se-pay-of" name="overtime_reports_from" value="${esc(pr.overtime_reports_from)}">
            <div class="help">Overtime on earlier days is paid per approved day, below.</div></div></div>
          <div class="form-row">${payField('overtime', 'Overtime per approved day (days before reports started)')}<div></div></div>
          <div class="field"><label for="se-pay-ef">Rules apply from</label><input type="date" id="se-pay-ef" name="effective_from" value="${esc(pr.effective_from)}" style="max-width:220px">
            <div class="help">Days before this date are never charged.</div></div>
          <h4 style="margin:16px 0 4px">Automatic deductions for broken rules</h4>
          <p class="muted small" style="margin-bottom:10px">Charged automatically, with the reason, and the staff member is alerted on their phone. Set an amount to 0 to turn that rule off. You can waive any single deduction from the staff member's payroll drawer.</p>
          <div class="form-row">${payField('missed_clockout', 'Did not clock out, per day')}${payField('no_gps', 'Clocked in/out without GPS, per day')}</div>
          <div class="form-row">${payField('signoff_skipped', 'Job completed without client sign-off')}${payField('task_overdue', 'Job order item left overdue, each')}</div>
          <div class="form-row">${payField('job_returned', 'Job sent back for rework, each person')}<div class="field"><label for="se-pay-df">Automatic deductions start from</label><input type="date" id="se-pay-df" name="discipline_from" value="${esc(pr.discipline_from)}"></div></div>
          <button class="btn primary" type="submit">Save pay rules</button></form>
        <form class="card card-pad" id="se-vis"><h3 style="margin-bottom:4px">What staff see in their portal</h3>
          <p class="muted small" style="margin-bottom:14px">Controls the <b>My deductions</b> statement, deduction alerts and the weekly performance report for every staff member. You can give one person different settings from their profile (Staff → open a person → Portal visibility).</p>
          ${visFields(s.portal_visibility, s.visibility_categories)}
          <div class="field" style="margin-top:12px"><label for="se-wrt">Send the weekly report on Mondays at</label><input type="time" id="se-wrt" name="weekly_report_time" value="${esc(s.weekly_report_time)}" style="max-width:160px">
            <div class="help">Each staff member gets last week's report on their phone and sees it when they open the portal or clock in. You get a team summary. <a href="#/weekly">See weekly reports</a>.</div></div>
          <button class="btn primary" type="submit">Save portal visibility</button></form>
        <form class="card card-pad" id="se-due"><h3 style="margin-bottom:4px">Before-due reminders</h3>
          <p class="muted small" style="margin-bottom:14px">Everyone on a task (or on a job with no tasks) is reminded before it's due, in the portal and on their phone.
            They can say Got it, ask again in 10 minutes, snooze, or escalate to the job creator and managers. Each job or task can change these times or turn them off.</p>
          <label class="check-row" style="margin-bottom:14px"><input type="checkbox" name="enabled" ${dr.enabled ? 'checked' : ''}><span>Send reminders before tasks are due</span></label>
          <div class="field"><div class="label">Default reminder times</div><div class="opts">${dr.choices.map((m) => `<label class="opt">
            <input type="checkbox" data-multi="1" name="offsets" value="${m}" ${dr.offsets.includes(m) ? 'checked' : ''}><span>${esc(ml(m))} before</span></label>`).join('')}</div></div>
          <label class="check-row" style="margin-bottom:10px"><input type="checkbox" name="auto_escalate" ${dr.auto_escalate ? 'checked' : ''}><span>Escalate automatically when a task reaches its due time unfinished and nobody answered the reminder</span></label>
          <label class="check-row" style="margin-bottom:14px"><input type="checkbox" name="email" ${dr.email ? 'checked' : ''}><span>Also email each reminder</span></label>
          <button class="btn primary" type="submit">Save before-due reminders</button></form>
        <form class="card card-pad" id="se-rem"><h3 style="margin-bottom:4px">Follow-up reminders</h3>
          <p class="muted small" style="margin-bottom:14px">A daily email listing overdue, stalled, high-priority and unchecked jobs plus yesterday's lateness, so you can follow up before clients complain. Each staff member also gets their own list.</p>
          ${rm.mail_enabled ? '' : '<div class="note-box warn" style="margin-bottom:12px">Email is turned off. Turn on email notifications above, or reminders only show inside the portal.</div>'}
          <label class="check-row" style="margin-bottom:14px"><input type="checkbox" name="reminders_enabled" ${rm.enabled ? 'checked' : ''}><span>Send the daily follow-up email</span></label>
          <div class="form-row"><div class="field"><label for="se-rt">Send at</label><input type="time" id="se-rt" name="reminder_time" value="${esc(rm.time)}"></div>
            <div class="field"><label for="se-sd">Flag jobs with no update for (days)</label><input type="number" id="se-sd" name="stale_days" min="1" max="60" value="${esc(rm.stale_days)}"></div></div>
          <div class="field"><label for="se-re">Also send to</label><textarea id="se-re" name="reminder_emails" rows="2" placeholder="operations@devtech.ng">${esc(rm.emails.join('\n'))}</textarea>
            <div class="help">One email per line. All admins get it automatically.</div></div>
          <div class="note-box small" style="margin-bottom:14px;white-space:normal"><b>Set up a cron job</b> (cPanel → Cron Jobs → Every 5 minutes) so reminders go out on time:<br>
            <code style="word-break:break-all">/usr/local/bin/php ${esc(rm.cron_path)} &gt;/dev/null 2&gt;&amp;1</code>, or<br>
            <code style="word-break:break-all">${esc(location.origin + location.pathname.replace(/[^/]*$/, ''))}cron.php?key=${esc(rm.cron_key)}</code><br>
            Without it, reminders are only sent while someone has the portal open.${rm.last_run ? ` Last digest: ${esc(fmtDate(rm.last_run))}.` : ''}</div>
          <div class="actions"><button class="btn primary" type="submit">Save reminders</button><button class="btn" type="button" id="se-rtest"><i class="ti ti-mail-forward"></i>Send digest now</button></div></form>
        <form class="card card-pad" id="se-faults"><h3 style="margin-bottom:4px">Maintenance faults</h3>
          <p class="muted small" style="margin-bottom:14px">The device list and fault checklist staff see when they report maintenance and repair work.</p>
          <div class="field"><label for="se-ft">Devices and faults</label><textarea id="se-ft" name="fault_types" rows="10">${esc(Object.entries(s.fault_types || {}).map(([dev, list]) => `${dev}: ${list.join('; ')}`).join('\n'))}</textarea>
            <div class="help">One device per line: <b>Device: fault; fault; fault</b>.</div></div>
          <button class="btn primary" type="submit">Save faults</button></form>
        <form class="card card-pad" id="se-stock"><h3 style="margin-bottom:4px">Handover stock list</h3>
          <p class="muted small" style="margin-bottom:14px">The robotics components and lab items staff count before leaving a school on a lesson day. They can add a row for anything not listed.</p>
          <div class="field"><label for="se-st">Items to count</label><textarea id="se-st" name="stock_items" rows="10">${esc((s.stock_items || []).join('\n'))}</textarea>
            <div class="help">One item per line, e.g. <b>Arduino Uno boards</b>.</div></div>
          <button class="btn primary" type="submit">Save stock list</button></form>
        <form class="card card-pad" id="se-lock" novalidate><h3 style="margin-bottom:4px">Edit lock</h3>
          <p class="muted small" style="margin-bottom:14px">Staff can change or delete their daily reports, expenses, overtime reports, job requests, lesson plans, class logs and stock takeovers
            for a while after entering them. After that only an admin can, or they ask on <a href="#/edit-requests">Edit requests</a>.</p>
          <div class="form-row"><div class="field" data-field="hours"><label for="se-lk">Staff can change what they enter for (hours)</label>
              <input type="number" id="se-lk" name="hours" min="0.25" max="168" step="0.25" value="${esc(s.edit_lock.hours)}">
              <div class="help">0.5 is 30 minutes. A change applies straight away, to records already entered too.</div></div>
            <div class="field" data-field="reopen_hours"><label for="se-lr">An approved request reopens it for (hours)</label>
              <input type="number" id="se-lr" name="reopen_hours" min="1" max="168" step="1" value="${esc(s.edit_lock.reopen_hours)}"></div></div>
          <button class="btn primary" type="submit">Save edit lock</button></form>
      </div>`;
    $('#se-att', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = App.formData(e.target);
      try {
        await App.busy(e.submitter, () => api('settings_save', { data: { work_start: d.work_start, work_end: d.work_end, late_grace: d.late_grace,
          work_days: (d.work_days || []).map(Number), require_signoff: d.require_signoff } }));
        Object.assign(App.cfg, { work_start: d.work_start, work_end: d.work_end, late_grace: +d.late_grace || 0 });
        toast('Attendance settings saved');
      } catch (err) { App.fail(err); }
    });
    $('#se-lock', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = App.formData(e.target);
      try {
        await App.busy(e.submitter, () => api('settings_save', { data: { edit_lock: { hours: d.hours, reopen_hours: d.reopen_hours } } }));
        App.cfg.edit_lock = { minutes: Math.round(+d.hours * 60), reopen_hours: +d.reopen_hours };
        toast('Edit lock saved');
      } catch (err) {
        if (err.fields) App.showErrors(e.target, err.fields);
        App.fail(err);
      }
    });
    $('#se-vis', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await App.busy(e.submitter, () => api('settings_save', { data: { portal_visibility: visRead(e.target), weekly_report_time: e.target.weekly_report_time.value } }));
        toast('Portal visibility saved');
      } catch (err) { App.fail(err); }
    });
    $('#se-pay', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await App.busy(e.submitter, () => api('settings_save', { data: { pay_rules: App.formData(e.target) } })); toast('Pay rules saved'); } catch (err) { App.fail(err); }
    });
    $('#se-due', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = App.formData(e.target);
      const due = { enabled: d.enabled, offsets: (d.offsets || []).map(Number), auto_escalate: d.auto_escalate, email: d.email };
      try {
        await App.busy(e.submitter, () => api('settings_save', { data: { due_reminders: due } }));
        if (App.cfg.remind) App.cfg.remind.default = due.offsets.sort((a, b) => b - a);
        toast('Before-due reminder settings saved');
      } catch (err) { App.fail(err); }
    });
    $('#se-rem', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = App.formData(e.target);
      try {
        await App.busy(e.submitter, () => api('settings_save', { data: { reminders_enabled: d.reminders_enabled, reminder_time: d.reminder_time, stale_days: d.stale_days,
          reminder_emails: d.reminder_emails.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean) } }));
        toast('Reminder settings saved');
      } catch (err) { App.fail(err); }
    });
    $('#se-rtest', ctx.el).addEventListener('click', async (e) => {
      try { const r = await App.busy(e.currentTarget, () => api('reminders_test', { data: {} })); toast(r.message); } catch (err) { App.fail(err); }
    });
    $('#se-faults', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const types = {};
      for (const line of App.formData(e.target).fault_types.split('\n').map((x) => x.trim()).filter(Boolean)) {
        const i = line.indexOf(':');
        if (i < 1) { toast(`Can't read this line: "${line}". Use Device: fault; fault.`, true); return; }
        types[line.slice(0, i).trim()] = line.slice(i + 1).split(';').map((x) => x.trim()).filter(Boolean);
      }
      try {
        await App.busy(e.submitter, () => api('settings_save', { data: { fault_types: types } }));
        App.cfg = (await api('session')).config;
        toast('Fault list saved');
      } catch (err) { App.fail(err); }
    });
    $('#se-stock', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const items = App.formData(e.target).stock_items.split('\n').map((x) => x.trim()).filter(Boolean);
      try {
        await App.busy(e.submitter, () => api('settings_save', { data: { stock_items: items } }));
        App.cfg = (await api('session')).config;
        toast('Stock list saved');
      } catch (err) { App.fail(err); }
    });
    $('#se-co', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = App.formData(e.target);
      const d = { company_name: f.company_name, company_address: f.company_address,
        letterhead: { phone: f.lh_phone, email: f.lh_email, signatory: f.lh_signatory, signatory_title: f.lh_signatory_title } };
      try {
        await App.busy(e.submitter, () => api('settings_save', { data: d }));
        App.cfg = (await api('session')).config;
        const bn = $('.sidebar .brand-name');
        if (bn) bn.textContent = App.cfg.company;
        toast('Company details saved');
      } catch (err) { App.fail(err); }
    });
    $('#se-lists', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = App.formData(e.target);
      const split = (v) => v.split('\n').map((x) => x.trim()).filter(Boolean);
      try {
        await App.busy(e.submitter, () => api('settings_save', { data: { locations: split(d.locations), expense_categories: split(d.expense_categories), credit_types: split(d.credit_types),
          company_expense_categories: split(d.company_expense_categories), project_categories: split(d.project_categories),
          lesson_subjects: split(d.lesson_subjects), class_levels: split(d.class_levels), daily_allowance_default: d.daily_allowance_default } }));
        Object.assign(App.cfg, { locations: split(d.locations), categories: split(d.expense_categories), credit_types: split(d.credit_types), allowance: +d.daily_allowance_default || 0 });
        const sess = await api('session');
        App.cfg = sess.config;
        toast('Settings saved');
      } catch (err) { App.fail(err); }
    });
    $('#se-smtp', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await App.busy(e.submitter, () => api('settings_save', { data: { smtp: App.formData(e.target) } })); toast('Email settings saved'); } catch (err) { App.fail(err); }
    });
    gdriveCard($('#se-gdrive', ctx.el));
    $('#se-google', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await App.busy(e.submitter, () => api('settings_save', { data: { google: App.formData(e.target) } })); toast('Google settings saved'); } catch (err) { App.fail(err); }
    });
    $('#se-ai', ctx.el).addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await App.busy(e.submitter, () => api('settings_save', { data: { ai: App.formData(e.target) } })); toast('AI settings saved'); } catch (err) { App.fail(err); }
    });
    const aiProv = () => $$('[data-ai-prov]', ctx.el).forEach((d) => { d.hidden = d.dataset.aiProv !== $('#se-aiprov', ctx.el).value; });
    $('#se-aiprov', ctx.el).addEventListener('change', aiProv);
    aiProv();
    $$('[data-ai-test]', ctx.el).forEach((b) => b.addEventListener('click', async (e) => {
      const p = b.dataset.aiTest;
      const data = p === 'openai' ? { provider: p, key: $('#se-oaikey', ctx.el).value, model: $('#se-oaimodel', ctx.el).value } : { provider: p, key: $('#se-aikey', ctx.el).value };
      try { const r = await App.busy(e.currentTarget, () => api('ai_test', { data })); toast(r.message); } catch (err) { App.fail(err); }
    }));
    $('#se-test', ctx.el).addEventListener('click', async (e) => {
      try { const r = await App.busy(e.currentTarget, () => api('smtp_test', { data: {} })); toast(r.message); } catch (err) { App.fail(err); }
    });
  }, { title: 'Settings', admin: true });

  App.start();
  /** Settings card: connect the company Google account that owns every Google Sheet and Doc made from the portal. */
  async function gdriveCard(box) {
    const flag = (location.hash.split('?')[1] || '').match(/gdrive=(\w+)/)?.[1];
    if (flag) {
      const msg = { linked: ['Google Drive connected', false], cancelled: ['Google Drive was not connected', true], failed: ['Google Drive couldn\'t be connected. Try again.', true],
        noscope: ['Tick the Google Drive box on Google\'s screen to connect it.', true], denied: ['Only an admin can connect Google Drive.', true] }[flag];
      if (msg) App.toast(msg[0], msg[1]);
      history.replaceState(null, '', location.hash.split('?')[0]);
    }
    let g;
    try { g = (await App.api('gdrive_status')).gdrive; } catch (e) { box.innerHTML = ''; return; }
    const esc = App.esc;
    box.innerHTML = `<h3 style="margin-bottom:4px">Sheets &amp; docs: company Google Drive</h3>
      <p class="muted small" style="margin-bottom:12px">Staff can always use the built-in spreadsheet and document editor. Connect a company Google account to also let them make
        Google Sheets and Docs: every file is created in that account's Drive (in a folder per job) and stays there, even when staff leave.</p>
      ${!g.client_ready ? `<form id="gd-client">
          <p class="small" style="margin-bottom:10px"><b>Step 1.</b> In <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Google Cloud Console → Credentials</a>, create an
            <b>OAuth client ID</b> (type <b>Web application</b>) and add the redirect URI below. Under <b>APIs &amp; Services → Library</b>, turn on the <b>Google Drive API</b>.</p>
          <div class="field"><label>Authorised redirect URI</label><input readonly value="${esc(g.redirect_uri)}" onclick="this.select()"><div class="help">Paste this into the OAuth client exactly.</div></div>
          <p class="small" style="margin-bottom:10px"><b>Step 2.</b> Paste the client's ID and secret here and save. Then a <b>Connect Google Drive</b> button appears.</p>
          <div class="field"><label for="gd-cid">Client ID</label><input id="gd-cid" name="client_id" value="${esc(g.client_id)}" autocomplete="off" placeholder="…apps.googleusercontent.com" required></div>
          <div class="field"><label for="gd-csec">Client secret</label><input type="password" id="gd-csec" name="client_secret" autocomplete="new-password" required></div>
          <div class="help" style="margin-bottom:10px">This is the same Google client as Google Tasks under Phone alerts, so it's saved there too.</div>
          <button class="btn primary" type="submit">Save and continue</button></form>`
        : g.connected ? `<div class="note-box ${g.broken ? 'bad' : ''}" style="margin-bottom:12px"><i class="ti ti-brand-google-drive"></i> Connected to <b>${esc(g.email || 'Google')}</b>${g.connected_at ? ` since ${esc(App.fmtDate(g.connected_at))}` : ''} · ${g.docs} Google file${g.docs === 1 ? '' : 's'}
            ${g.broken ? '<br>Google stopped accepting this connection. Connect it again.' : ''}</div>
          <form id="gd-form"><div class="form-row"><div class="field"><label for="gd-share">Who can open the Google files</label><select id="gd-share" name="share">
              ${App.opts([['people', 'Only the staff on the file (by their Google email)'], ['link', 'Anyone with the link can edit']], g.share)}</select>
              <div class="help">"Only the staff" is safer but each staff member needs a Google account. "Anyone with the link" works without one.</div></div>
            <div class="field"><label for="gd-eng">Default editor for new files</label><select id="gd-eng" name="default_engine">${App.opts([['builtin', 'Built-in editor'], ['google', 'Google Sheets / Docs']], g.default_engine)}</select></div></div>
          <div class="actions"><button class="btn ghost" type="button" id="gd-off">Disconnect</button><a class="btn" href="google.php?start=1&amp;drive=1">Connect a different account</a><button class="btn primary" type="submit">Save</button></div></form>`
        : `<p class="small" style="margin-bottom:12px">Sign in with the company Google account (for example <i>reports@yourcompany.com</i>) that should own all the files. The <b>Google Drive API</b> must be turned on for the Google client.
            If the OAuth app is in "Testing", add that account as a test user.</p>
          <a class="btn primary" href="google.php?start=1&amp;drive=1"><i class="ti ti-brand-google-drive"></i>Connect Google Drive</a>`}`;
    $('#gd-client', box)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = App.formData(e.target);
      if (!d.client_id.trim() || !d.client_secret.trim()) { App.toast('Paste both the Client ID and the Client secret.', true); return; }
      try {
        await App.busy(e.submitter, () => App.api('settings_save', { data: { google: d } }));
        App.toast('Google client saved. Now connect Google Drive.');
        const tasksId = $('#se-gid');
        if (tasksId) tasksId.value = d.client_id;
        const tasksSec = $('#se-gsec');
        if (tasksSec) tasksSec.value = '••••••••';
        gdriveCard(box);
      } catch (err) { App.fail(err); }
    });
    $('#gd-form', box)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await App.busy(e.submitter, () => App.api('gdrive_settings', { data: App.formData(e.target) })); App.toast('Google Drive settings saved'); } catch (err) { App.fail(err); }
    });
    $('#gd-off', box)?.addEventListener('click', async (e) => {
      if (!(await App.confirm('Disconnect Google Drive?', 'Files already made stay in the Google account. Staff can\'t make new Google files until you connect again.', { ok: 'Disconnect', danger: true }))) return;
      try { await App.busy(e.currentTarget, () => App.api('gdrive_disconnect', { data: {} })); gdriveCard(box); } catch (err) { App.fail(err); }
    });
    // Coming from "Connect Google Drive in Settings" or back from Google: show this card.
    if (flag) {
      box.style.scrollMarginTop = '80px';
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
      box.style.outline = '2px solid var(--brand)';
      setTimeout(() => { box.style.outline = ''; }, 2500);
    }
  }
})();
