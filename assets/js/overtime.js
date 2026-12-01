/* DevTech Staff Portal — overtime reports: the optional form after an after-hours clock-out, the review drawer,
   the management dashboard (recorded vs verified overtime) and the staff member's My overtime page. */
(function () {
  'use strict';
  const { $, $$, esc, api, toast, money, fmtDate, fmtDateTime, isAdmin } = App;

  const hm = (min) => { const m = Math.max(0, Math.round(min || 0)); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
  const timeOf = (dt) => (dt ? new Date(dt.replace(' ', 'T')).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }) : '');
  const STATUS = {
    open: ['Not reported', ''], skipped: ['Skipped', ''], submitted: ['Awaiting review', 'info'], approved: ['Approved', 'in'], rejected: ['Rejected', 'bad'],
  };
  const statusPill = (s) => { const [l, t] = STATUS[s] || [s, '']; return `<span class="pill ${t}">${esc(l)}</span>`; };
  const recoPill = (c) => (c.recommendation ? `<span class="pill ${c.recommendation === 'approve' ? 'in' : 'out'}" title="${esc(c.recommend_note || '')}"><i class="ti ti-thumb-${c.recommendation === 'approve' ? 'up' : 'down'}"></i>${c.recommendation === 'approve' ? 'Recommended' : 'Not recommended'}</span>` : '');
  const kpi = (label, value, sub, icon, tone) => `<div class="card kpi"><div class="kpi-icon ${tone}"><i class="ti ti-${icon}"></i></div><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;
  const EVIDENCE_ACCEPT = 'image/*,video/*,application/pdf,.doc,.docx,.xls,.xlsx';
  const hoursLine = (c) => `${hm(c.recorded_min)} recorded${c.status === 'approved' ? ` · <b>${hm(c.verified_min)} verified</b>` : ''}`;

  /**
   * The overtime report form: shown after a clock-out after hours, and from My overtime to file a skipped day or edit a
   * report that hasn't been decided. Staff can submit it or skip it; recorded hours are only paid once verified.
   */
  App.overtimeForm = (c, onDone) => {
    const editing = c.status === 'submitted';
    const otherDay = c.work_date !== App.cfg.today;
    let existing = (c.files || []).length;
    const el = App.modal(editing ? 'Edit overtime report' : 'Overtime report', `
      <div class="note-box" style="margin-bottom:14px;white-space:normal"><i class="ti ti-clock-plus"></i> You clocked out at <b>${esc(timeOf(c.out_at))}</b>${otherDay ? ` on ${esc(fmtDate(c.work_date))}` : ''}.
        Recorded overtime: <b>${hm(c.recorded_min)}</b>.
        <div class="small muted" style="margin-top:6px">Recorded hours aren't paid automatically. Management reads your report and evidence, then approves the hours that were productive.
          ${c.status === 'open' ? `The report is optional: if you skip it now you can still file it from <b>My overtime</b> until ${esc(fmtDate(c.deadline))}, but overtime without a report isn't paid.` : ''}</div></div>
      <form id="ot-form" novalidate>
        <div class="field" data-field="tasks"><label for="ot-tasks">Work completed <span class="req">*</span></label>
          <textarea id="ot-tasks" name="tasks" rows="3" placeholder="The tasks you did during the extra time, e.g. Finished cabling the second ICT lab and set up 12 laptops">${esc(c.tasks || '')}</textarea></div>
        <div class="field" data-field="achievements"><label for="ot-results">Achievements <span class="req">*</span></label>
          <textarea id="ot-results" name="achievements" rows="3" placeholder="The actual results, e.g. Lab ready for Monday's classes; all 12 laptops on the school network">${esc(c.achievements || '')}</textarea></div>
        <div class="field" data-field="evidence"><div class="label">Evidence of work <span class="req">*</span></div>
          <div class="help" style="margin:-2px 0 8px">Pictures, videos, screenshots, documents or links. Add at least one.</div>
          ${existing ? `<div id="ot-files" style="margin-bottom:8px">${App.gallery(c.files, { removable: true })}</div>` : ''}
          <div id="ot-up"></div><div id="ot-links" style="margin-top:8px"></div></div>
      </form>`,
    `${c.status === 'open' ? '<button class="btn ghost" id="ot-skip">Skip overtime report</button>' : '<button class="btn ghost" data-close>Cancel</button>'}
     <button class="btn primary" id="ot-ok"><i class="ti ti-send"></i>${editing ? 'Save report' : 'Submit overtime report'}</button>`);
    const form = $('#ot-form', el);
    const up = App.uploader($('#ot-up', el), { existing, label: 'Add evidence', accept: EVIDENCE_ACCEPT, help: 'Photos, screenshots, videos, PDF, Word or Excel' });
    const lf = App.linkField($('#ot-links', el));
    if (c.links?.length) {
      $('#ot-links input', el).value = c.links.join(' ');
      lf.links(); // draws the saved links as chips
    }
    App.bindGallery(el, () => { existing = Math.max(0, existing - 1); up.setExisting(existing); });

    $('#ot-ok', el).addEventListener('click', async (e) => {
      App.showErrors(form, null);
      const links = lf.links();
      if (!links) return;
      const d = App.formData(form);
      const errs = {};
      if (d.tasks.trim().length < 15) errs.tasks = 'Describe the tasks you did during the extra time.';
      if (d.achievements.trim().length < 10) errs.achievements = 'Say what you actually achieved: the results of the extra hours.';
      if (!existing && !up.count() && !links.length) errs.evidence = 'Add evidence: a photo, screenshot, video, document or link.';
      if (Object.keys(errs).length) { App.showErrors(form, errs); return; }
      try {
        const r = await App.busy(e.currentTarget, () => api('overtime_submit', { data: { id: c.id, tasks: d.tasks, achievements: d.achievements, links }, files: up.files() }));
        App.closeTop();
        toast(editing ? 'Overtime report saved' : 'Overtime report sent for review');
        App.poll();
        onDone && onDone(r.claim);
      } catch (err) { App.showErrors(form, err.fields); App.fail(err); }
    });
    $('#ot-skip', el)?.addEventListener('click', async (e) => {
      try {
        const r = await App.busy(e.currentTarget, () => api('overtime_skip', { data: { id: c.id } }));
        App.closeTop();
        toast(`Skipped. You can still file it from My overtime until ${fmtDate(r.deadline)}.`);
        App.poll();
        onDone && onDone();
      } catch (err) { App.fail(err); }
    });
  };

  /** One visit on the day: place, times, the work tagged at clock-out, and the selfies. */
  const visitHtml = (v) => {
    const selfies = [v.in_photo, v.out_photo].filter(Boolean).map((id) => ({ id, mime: 'image/jpeg', thumb: true, name: 'Selfie' }));
    return `<li class="li" style="display:block"><div class="t">${esc(v.location_label || 'Location')} <span class="num faint small">${esc(timeOf(v.in_at))} – ${v.out_at ? esc(timeOf(v.out_at)) : 'no clock-out'}</span></div>
      ${v.work_type || v.work_note ? `<div class="small muted" style="white-space:pre-wrap">${esc(v.work_type || '')}${v.work_type && v.work_note ? ': ' : ''}${esc(v.work_note || '')}</div>` : ''}
      ${selfies.length ? `<div class="gallery sm" style="margin-top:6px">${selfies.map((f) => `<div class="thumb" data-file="${f.id}" data-img="1" title="Selfie"><img src="file.php?id=${f.id}&thumb=1" alt="Selfie" loading="lazy"></div>`).join('')}</div>` : ''}</li>`;
  };

  /** Review drawer: the day's clock-ins, the report, the evidence, and the decision (or recommendation) controls. */
  App.openOvertime = async (id, onChange) => {
    const el = App.drawer('Overtime report', App.loading());
    const load = async () => {
      const r = await api('overtime_get', { query: { id } });
      const c = r.claim;
      const admin = isAdmin();
      $('.drawer-head h2', el).textContent = `${c.user_name} · ${fmtDate(c.work_date)}`;
      const reported = ['submitted', 'approved', 'rejected'].includes(c.status);
      const payLine = admin && c.status === 'approved'
        ? `<div class="small" style="margin-top:4px">Pay: <b>${money(c.amount)}</b> <span class="faint">(${hm(c.verified_min)} × ${money(c.rate)}/hour${c.bonus ? ` + ${money(c.bonus)} bonus` : ''})</span></div>` : '';
      const decided = c.decided_at && c.status !== 'submitted'
        ? `<div class="note-box ${c.status === 'rejected' ? 'bad' : ''}" style="margin-bottom:12px"><b>${c.status === 'approved' ? 'Approved' : 'Rejected'}</b> by ${esc(c.decided_by_name || 'management')} · ${esc(fmtDateTime(c.decided_at))}${c.decision_note ? `\n${esc(c.decision_note)}` : ''}</div>` : '';
      const reco = c.recommendation
        ? `<div class="note-box" style="margin-bottom:12px"><i class="ti ti-thumb-${c.recommendation === 'approve' ? 'up' : 'down'}"></i> ${esc(c.recommended_by_name || '')} recommends ${c.recommendation === 'approve' ? 'approving' : 'rejecting'}${c.recommend_note ? `: ${esc(c.recommend_note)}` : '.'}</div>` : '';
      const body = $('.drawer-body', el);
      body.innerHTML = `${App.lockNote(c.edit_lock)}
        <div class="card card-pad" style="margin-bottom:12px">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${statusPill(c.status)}${recoPill(c)}${c.locked ? '<span class="pill"><i class="ti ti-lock"></i>Payroll locked</span>' : ''}</div>
          <div style="margin-top:8px">Recorded overtime <b>${hm(c.recorded_min)}</b> <span class="faint small">· last clock-out ${esc(timeOf(c.out_at))}${r.work_day ? `, work ends ${esc(r.work_end)}` : ', day off (all time counts)'}</span></div>
          ${c.status === 'approved' ? `<div>Verified productive overtime <b>${hm(c.verified_min)}</b></div>` : ''}${payLine}
          ${!reported ? `<div class="small muted" style="margin-top:6px">${c.status === 'skipped' ? 'The staff member skipped the report' : 'No report yet'}, so this overtime isn't payable.${c.can_file ? ` It can be filed until ${esc(fmtDate(c.deadline))}.` : ''}</div>` : ''}
        </div>
        ${decided}${reco}
        <div class="sec-title">Clock-ins that day</div>
        <div class="card" style="margin-bottom:12px"><ul class="list">${r.visits.map(visitHtml).join('') || '<li class="li muted small">No clock-ins.</li>'}</ul></div>
        ${reported ? `<div class="sec-title">Report${c.submitted_at ? ` <span class="faint" style="text-transform:none;letter-spacing:0;font-weight:400">· sent ${esc(fmtDateTime(c.submitted_at))}</span>` : ''}</div>
          <div class="qa"><div class="q">Work completed</div><div class="a">${esc(c.tasks)}</div></div>
          <div class="qa" style="margin-bottom:12px"><div class="q">Achievements</div><div class="a">${esc(c.achievements)}</div></div>
          <div class="sec-title">Evidence</div>
          ${App.gallery(c.files)}
          ${c.links.length ? `<div class="link-list">${c.links.map((l) => App.linkChip(l)).join('')}</div>` : ''}` : ''}
        ${c.can_decide ? `<form class="card card-pad" id="ot-decide" novalidate style="margin-top:14px"><h3 style="margin-bottom:4px">${c.status === 'submitted' ? 'Decide' : 'Change decision'}</h3>
          <p class="muted small" style="margin-bottom:10px">Approve only the time that was productive, judged on the work, results and evidence. Clocking out late alone doesn't qualify.</p>
          <div class="field" data-field="verified"><label>Verified productive time</label>
            <div style="display:flex;gap:8px;align-items:center"><input type="number" name="vh" min="0" max="${Math.floor(c.recorded_min / 60)}" step="1" style="width:90px" value="${Math.floor((c.verified_min ?? c.recorded_min) / 60)}"> h
              <input type="number" name="vm" min="0" max="59" step="5" style="width:90px" value="${(c.verified_min ?? c.recorded_min) % 60}"> min
              <span class="faint small">of ${hm(c.recorded_min)} recorded</span></div></div>
          ${admin ? `<div class="field" data-field="bonus"><label>Productivity bonus (${esc(App.cfg.currency)}, optional)</label><input type="number" name="bonus" min="0" step="0.01" value="${c.bonus || ''}" placeholder="0">
            <div class="help" id="ot-pay"></div></div>` : ''}
          <div class="field" data-field="note"><label>Note</label><textarea name="note" rows="2" placeholder="Required when rejecting, or when accepting less than was recorded">${esc(c.status !== 'submitted' ? c.decision_note || '' : '')}</textarea></div>
          <div class="actions"><button type="button" class="btn danger" data-decide="reject"><i class="ti ti-x"></i>Reject</button>
            <button type="button" class="btn primary" data-decide="approve"><i class="ti ti-check"></i>Approve</button></div></form>` : ''}
        ${c.can_recommend ? `<form class="card card-pad" id="ot-reco" novalidate style="margin-top:14px"><h3 style="margin-bottom:4px">Recommend</h3>
          <p class="muted small" style="margin-bottom:10px">An admin or manager decides. Your recommendation shows on the claim.</p>
          <div class="field" data-field="note"><label>Note</label><textarea name="note" rows="2" placeholder="Required when recommending rejection">${esc(c.recommend_note || '')}</textarea></div>
          <div class="actions"><button type="button" class="btn" data-reco="reject"><i class="ti ti-thumb-down"></i>Recommend rejecting</button>
            <button type="button" class="btn primary" data-reco="approve"><i class="ti ti-thumb-up"></i>Recommend approving</button></div></form>` : ''}
        ${c.can_file ? `<div class="actions" style="margin-top:14px"><button class="btn primary" id="ot-edit"><i class="ti ti-edit"></i>${reported ? 'Edit report' : 'File report'}</button></div>`
          : App.lockButton(c.edit_lock) ? `<div class="actions" style="margin-top:14px">${App.lockButton(c.edit_lock)}</div>` : ''}`;
      App.bindGallery(body);
      const changed = async () => { await load(); onChange && onChange(); };
      App.bindLock(body, c.edit_lock || {}, changed);
      $('#ot-edit', body)?.addEventListener('click', async () => {
        const full = (await api('overtime_get', { query: { id } })).claim;
        App.overtimeForm(full, changed);
      });
      const df = $('#ot-decide', body);
      if (df) {
        const mins = () => (Number(df.vh.value) || 0) * 60 + (Number(df.vm.value) || 0);
        const pay = () => {
          const box = $('#ot-pay', df);
          if (!box) return;
          box.textContent = `Pay: ${money(mins() / 60 * (r.rate || 0) + (Number(df.bonus.value) || 0))} (${hm(mins())} × ${money(r.rate || 0)}/hour${Number(df.bonus.value) ? ' + bonus' : ''})`;
        };
        pay();
        df.addEventListener('input', pay);
        $$('[data-decide]', df).forEach((b) => b.addEventListener('click', async () => {
          App.showErrors(df, null);
          const approve = b.dataset.decide === 'approve';
          const note = df.note.value.trim();
          const v = mins();
          const errs = {};
          if (approve && v <= 0) errs.verified = 'Enter the time you accept as productive, or reject the claim.';
          if (approve && v > c.recorded_min) errs.verified = `Verified time can't be more than the ${hm(c.recorded_min)} recorded.`;
          if (approve && v < c.recorded_min && !note) errs.note = 'Say why less time is accepted than was recorded.';
          if (!approve && !note) errs.note = 'Say why the overtime is rejected.';
          if (Object.keys(errs).length) { App.showErrors(df, errs); return; }
          try {
            await App.busy(b, () => api('overtime_decide', { data: { id, decision: approve ? 'approve' : 'reject', verified_min: v, bonus: admin ? df.bonus.value : undefined, note } }));
            toast(approve ? `Approved ${hm(v)}` : 'Overtime rejected');
            App.poll();
            await changed();
          } catch (err) { App.showErrors(df, err.fields); App.fail(err); }
        }));
      }
      const rf = $('#ot-reco', body);
      $$('[data-reco]', rf || body).forEach((b) => b.addEventListener('click', async () => {
        App.showErrors(rf, null);
        const approve = b.dataset.reco === 'approve';
        const note = rf.note.value.trim();
        if (!approve && !note) { App.showErrors(rf, { note: 'Say why you recommend rejecting it.' }); return; }
        try {
          await App.busy(b, () => api('overtime_recommend', { data: { id, recommendation: approve ? 'approve' : 'reject', note } }));
          toast('Recommendation sent');
          await changed();
        } catch (err) { App.fail(err); }
      }));
    };
    try { await load(); } catch (e) { App.closeTop(); App.fail(e); }
  };

  /* ------------------------------------------------- management dashboard */
  const dashboard = async (ctx) => {
    const admin = isAdmin();
    const t = App.cfg.today;
    // Staff and status filters are remembered; the dates start at this month each visit.
    const st = { user_id: '', status: '', ...App.store.get('dt-otfilter', {}), from: t.slice(0, 8) + '01', to: t };
    let staff = [];
    try { staff = (await api('users_list')).items.filter((u) => u.active && u.role !== 'admin'); } catch { /* filter by staff is optional */ }
    ctx.el.innerHTML = `
      <div class="page-head"><div><h1>Overtime</h1><p class="muted">Overtime is recorded when staff clock out more than a set time after ${esc(App.cfg.work_end)}, or work on a day off.
        Recorded hours aren't paid: only the hours you verify from the staff member's report and evidence.</p></div>
        <div class="actions"><a class="btn" id="ot-export"><i class="ti ti-download"></i>Export CSV</a></div></div>
      <div class="filters" id="ot-filters">
        <label class="small muted" style="display:flex;gap:6px;align-items:center">From <input type="date" name="from" value="${esc(st.from)}" style="width:auto"></label>
        <label class="small muted" style="display:flex;gap:6px;align-items:center">To <input type="date" name="to" value="${esc(st.to)}" style="width:auto"></label>
        <select name="user_id">${App.opts(staff.map((u) => [u.id, u.name]), st.user_id, { placeholder: 'All staff' })}</select>
        <select name="status">${App.opts([['review', 'Awaiting review'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['unreported', 'Not reported']], st.status, { placeholder: 'All overtime' })}</select></div>
      <div id="ot-body">${App.loading()}</div>`;
    const load = async () => {
      const r = await api('overtime_list', { query: st });
      $('#ot-export', ctx.el).href = App.apiUrl('overtime_export', st);
      const T = r.totals;
      const staffRows = r.staff.map((s) => `<tr class="click" data-u="${s.user_id}"><td>${esc(s.name)}</td><td class="r num">${s.days}</td><td class="r num">${hm(s.recorded_min)}</td>
          <td class="r num hide-sm">${s.reported} <span class="faint small">(${hm(s.reported_min)})</span></td><td class="r num"><b>${hm(s.verified_min)}</b></td>
          <td class="r num hide-sm">${s.unreported || ''}</td><td class="r num hide-sm">${s.rejected || ''}</td>${admin ? `<td class="r num">${money(s.pay)}</td>` : ''}</tr>`).join('');
      const items = r.items.map((c) => `<li class="li" data-c="${c.id}" style="cursor:pointer">
          <div class="li-icon ${c.status === 'submitted' ? 'tone-info' : c.status === 'approved' ? 'tone-in' : c.status === 'rejected' ? 'tone-bad' : ''}"><i class="ti ti-clock-plus"></i></div>
          <div class="main-col"><div class="t">${esc(c.user_name)} · ${esc(fmtDate(c.work_date, false))} ${statusPill(c.status)} ${recoPill(c)}</div>
            <div class="s">${hoursLine(c)} · out ${esc(timeOf(c.out_at))}${c.file_count || c.links.length ? ` · <i class="ti ti-paperclip"></i>${c.file_count + c.links.length} evidence` : ''}</div>
            ${c.achievements ? `<div class="s" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.achievements)}</div>` : ''}</div>
          ${c.thumbs.some((f) => f.mime.startsWith('image/')) ? `<div class="gallery sm hide-sm">${c.thumbs.filter((f) => f.mime.startsWith('image/')).slice(0, 3).map((f) => `<div class="thumb"><img src="file.php?id=${f.id}${f.thumb ? '&thumb=1' : ''}" alt="" loading="lazy"></div>`).join('')}</div>` : ''}
          ${admin && c.status === 'approved' ? `<span class="num in">${money(c.amount)}</span>` : ''}</li>`).join('');
      $('#ot-body', ctx.el).innerHTML = `
        <div class="grid g4" style="margin-bottom:14px">
          ${kpi('Recorded overtime', hm(T.recorded_min), `${T.days} day${T.days === 1 ? '' : 's'} · from clock-outs`, 'clock', 'tone-brand')}
          ${kpi('Reports submitted', `${T.reported} / ${T.days}`, T.unreported ? `${T.unreported} not reported (not payable)` : 'Every overtime day reported', 'file-text', T.unreported ? 'tone-out' : 'tone-in')}
          ${kpi('Verified productive', hm(T.verified_min), `${T.approved} approved${T.rejected ? ` · ${T.rejected} rejected` : ''}${admin ? ` · ${money(T.pay, { short: true })}` : ''}`, 'circle-check', 'tone-in')}
          ${kpi('Awaiting review', T.awaiting, T.awaiting ? 'Read the report and evidence' : 'Nothing waiting', 'hourglass', T.awaiting ? 'tone-info' : 'tone-in')}</div>
        ${r.staff.length ? `<div class="card" style="margin-bottom:14px"><div class="card-head"><h3>Recorded vs verified, by staff</h3></div><div class="table-wrap"><table class="tbl"><thead><tr><th>Staff</th><th class="r">Days</th><th class="r">Recorded</th>
          <th class="r hide-sm">Reported</th><th class="r">Verified</th><th class="r hide-sm">Not reported</th><th class="r hide-sm">Rejected</th>${admin ? '<th class="r">Pay</th>' : ''}</tr></thead><tbody>${staffRows}</tbody></table></div></div>` : ''}
        <div class="card">${items ? `<ul class="list">${items}</ul>` : App.empty('clock-plus', 'No overtime in this period', 'Overtime shows here when staff clock out after hours.')}</div>
        <p class="faint small" style="margin-top:10px">Staff have ${r.rules.report_days} day${r.rules.report_days === 1 ? '' : 's'} to file a skipped report. Overtime counts from ${r.rules.overtime_min} minutes after work ends${admin && r.rules.rate !== undefined ? ` and is paid at ${money(r.rules.rate)} per verified hour (<a href="#/settings">Pay rules</a>)` : ''}.</p>`;
      const body = $('#ot-body', ctx.el);
      $$('[data-c]', body).forEach((li) => li.addEventListener('click', () => App.openOvertime(+li.dataset.c, () => load().catch(() => {}))));
      $$('[data-u]', body).forEach((tr) => tr.addEventListener('click', () => {
        st.user_id = tr.dataset.u;
        $('#ot-filters [name=user_id]', ctx.el).value = st.user_id;
        App.store.set('dt-otfilter', st);
        load().catch(App.fail);
      }));
    };
    $('#ot-filters', ctx.el).addEventListener('change', (e) => {
      if (!e.target.name) return;
      st[e.target.name] = e.target.value;
      App.store.set('dt-otfilter', st);
      load().catch(App.fail);
    });
    ctx.refresh = () => { if (!App.hasOverlay()) load().catch(() => {}); };
    await load();
    if (ctx.params.id) App.openOvertime(+ctx.params.id, () => load().catch(() => {}));
  };
  App.route('overtime', dashboard, { title: 'Overtime', manager: true, live: true });
  App.route('overtime/:id', dashboard, { title: 'Overtime', manager: true, live: true, nav: 'overtime' });

  /* ----------------------------------------------------------- My overtime */
  App.route('my-overtime', async (ctx) => {
    let month = App.cfg.today.slice(0, 7);
    ctx.el.innerHTML = `
      <div class="page-head"><div><h1>My overtime</h1><p class="muted">When you clock out after ${esc(App.cfg.work_end)} (or work on a day off), your overtime is recorded and you're asked for a short report.
        Recorded hours aren't paid on their own: management reads your report and evidence and approves the productive hours.</p></div></div>
      <div id="mo-due"></div>
      <div class="filters" id="mo-filters"><label class="small muted" style="display:flex;gap:6px;align-items:center">Month <input type="month" name="month" value="${esc(month)}" style="width:auto"></label></div>
      <div id="mo-body">${App.loading()}</div>`;
    const row = (c) => `<li class="li" style="display:block" data-c="${c.id}">
        <div style="display:flex;gap:10px;align-items:flex-start"><div class="main-col" style="flex:1;min-width:0">
          <div class="t">${esc(fmtDate(c.work_date))} ${statusPill(c.status)}</div>
          <div class="s">Out ${esc(timeOf(c.out_at))} · ${hoursLine(c)}</div>
          ${c.status === 'rejected' || (c.status === 'approved' && c.decision_note) ? `<div class="s ${c.status === 'rejected' ? 'bad' : ''}" style="white-space:pre-wrap">${esc(c.decision_note)}</div>` : ''}
          ${['open', 'skipped'].includes(c.status) ? `<div class="s">${c.can_file ? `Not paid without a report. You can file it until ${esc(fmtDate(c.deadline))}.` : 'Not reported, so not paid.'}</div>` : ''}</div>
          <div class="actions" style="flex-shrink:0">${c.can_file ? `<button class="btn sm ${c.status === 'submitted' ? '' : 'primary'}" data-file-ot="${c.id}"><i class="ti ti-${c.status === 'submitted' ? 'edit' : 'file-plus'}"></i>${c.status === 'submitted' ? 'Edit' : 'File report'}</button>` : ''}
            ${!c.can_file ? App.lockButton(c.edit_lock, 'edit', 'btn sm') : ''}
            ${['submitted', 'approved', 'rejected'].includes(c.status) ? `<button class="btn sm ghost" data-view-ot="${c.id}">View</button>` : ''}</div></div>
          ${c.edit_lock?.locked || c.edit_lock?.open_until ? `<div style="margin-top:6px">${App.lockNote(c.edit_lock)}</div>` : ''}</li>`;
    const load = async () => {
      const r = await api('overtime_mine', { query: { month } });
      const all = [...r.to_file, ...r.items];
      $('#mo-due', ctx.el).innerHTML = r.to_file.length ? `<div class="card" style="margin-bottom:14px"><div class="card-head"><h3><i class="ti ti-alert-circle"></i> Overtime you can still report</h3></div>
        <ul class="list">${r.to_file.map(row).join('')}</ul></div>` : '';
      const T = r.totals;
      $('#mo-body', ctx.el).innerHTML = `
        <div class="grid g4" style="margin-bottom:14px">
          ${kpi('Recorded', hm(T.recorded_min), `${T.days} day${T.days === 1 ? '' : 's'}`, 'clock', 'tone-brand')}
          ${kpi('Reported', `${T.reported} / ${T.days}`, T.unreported ? `${T.unreported} not reported` : 'All reported', 'file-text', T.unreported ? 'tone-out' : 'tone-in')}
          ${kpi('Verified', hm(T.verified_min), `${T.approved} approved`, 'circle-check', 'tone-in')}
          ${kpi('Awaiting review', T.awaiting, T.rejected ? `${T.rejected} rejected` : 'With management', 'hourglass', 'tone-info')}</div>
        <div class="card">${r.items.length ? `<ul class="list">${r.items.map(row).join('')}</ul>` : App.empty('clock-plus', 'No overtime this month', 'Overtime shows here when you clock out after hours.')}</div>
        <p class="faint small" style="margin-top:10px">Overtime counts from ${r.rules.overtime_min} minutes after ${esc(App.cfg.work_end)}. You have ${r.rules.report_days} day${r.rules.report_days === 1 ? '' : 's'} to file a skipped report. Pay for verified hours shows on <a href="#/my-pay">My pay</a> when the month is published.</p>`;
      $$('[data-file-ot]', ctx.el).forEach((b) => b.addEventListener('click', () => {
        const c = all.find((x) => x.id === +b.dataset.fileOt);
        App.overtimeForm(c, () => load().catch(() => {}));
      }));
      $$('[data-view-ot]', ctx.el).forEach((b) => b.addEventListener('click', () => App.openOvertime(+b.dataset.viewOt, () => load().catch(() => {}))));
      $$('[data-ask-edit]', ctx.el).forEach((b) => b.addEventListener('click', () => App.askEdit('overtime', +b.closest('[data-c]').dataset.c, 'edit', () => load().catch(() => {}))));
    };
    $('#mo-filters', ctx.el).addEventListener('change', (e) => {
      if (e.target.name !== 'month' || !e.target.value) return;
      month = e.target.value;
      load().catch(App.fail);
    });
    ctx.refresh = () => { if (!App.hasOverlay()) load().catch(() => {}); };
    await load();
  }, { title: 'My overtime', live: true });
})();
