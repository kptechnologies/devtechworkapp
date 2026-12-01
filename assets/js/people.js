/* DevTech Staff Portal — staff profiles, work tools register, attendance (clock in/out with GPS + selfie) */
(function () {
  'use strict';
  const { $, $$, esc, api, toast, money, fmtDate, fmtDateTime, ago, isAdmin, isManagement } = App;

  const timeOf = (dt) => (dt ? new Date(dt.replace(' ', 'T')).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }) : '');
  const hrs = (min) => (min === null || min === undefined ? '' : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`);
  const mapLink = (lat, lng, label) => (lat !== null && lat !== undefined ? `<a href="https://maps.google.com/?q=${encodeURIComponent(lat + ',' + lng)}" target="_blank" rel="noopener">${label}</a>` : '');
  const where = (site, dist, lat, lng) => {
    if (lat === null || lat === undefined) return '<span class="pill out">No location</span>';
    const txt = site ? `${esc(site)}${dist !== null ? ` · ${dist < 1000 ? dist + 'm' : (dist / 1000).toFixed(1) + 'km'}` : ''}` : 'Map';
    const far = site && dist > 300;
    return `${mapLink(lat, lng, `<i class="ti ti-map-pin"></i>${txt}`)}${far ? ' <span class="pill out" title="More than 300m from the nearest school">Far</span>' : ''}`;
  };
  App.avatar = (u, cls = '') => (u.photo_id
    ? `<img class="avatar ${cls}" src="file.php?id=${u.photo_id}&thumb=1" alt="">`
    : `<div class="avatar ${cls}">${esc(App.initials(u.name))}</div>`);

  /* ------------------------------------------------------- clock in/out */
  /** A fresh GPS fix (never a cached one): resolves to {lat, lng, acc, ts} or {error}. */
  function getPosition() {
    return new Promise((resolve) => {
      if (!navigator.geolocation) { resolve({ error: 'This phone or browser can\'t share location.' }); return; }
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy), ts: p.timestamp }),
        (e) => resolve({ error: e.code === 1 ? 'Location permission is blocked. Allow location for this site in your browser settings.' : 'Couldn\'t get your location. Move outside or near a window and try again.' }),
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    });
  }
  const todayAt = (hm) => { const [h, m] = hm.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); return d; };
  /** Metres between two GPS points. */
  const metres = (a, b) => {
    const rad = (d) => d * Math.PI / 180;
    const x = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return Math.round(6371000 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x)));
  };
  const isOffice = (name) => /^(office|other)\b/i.test(name);
  const lower = (s) => String(s).toLowerCase();

  /**
   * Strict clock in/out: a selfie taken now, a GPS fix taken when the button is pressed (its timestamp is checked
   * against the press time on the server), and a reason when late, leaving early or without location.
   * Each clock-in is one visit to a school; clocking out says what work was done there. Only the day's first
   * clock-in can be late and only the clock-out marked "last location today" can be early.
   */
  function clockDialog(action, info, onDone) {
    const isIn = action === 'in';
    const cfg = App.cfg;
    const firstToday = !(info.visits || []).length;
    const late = isIn && firstToday && Date.now() >= todayAt(cfg.work_start).getTime() + ((cfg.late_grace || 0) + 1) * 60000;
    const beforeEnd = !isIn && info.open?.work_date === cfg.today && Date.now() < todayAt(cfg.work_end).getTime();
    const radius = info.site_radius || 300;
    const mine = info.my_schools || [];
    const mineLower = mine.map(lower);
    let photo = null;
    let selfieTs = null;
    let noGps = false;
    let jobs = [];

    const locOpts = () => {
      const all = cfg.locations || [];
      const assigned = mine.filter((s) => all.some((a) => lower(a) === lower(s)));
      const office = all.filter((n) => isOffice(n));
      const rest = all.filter((n) => !isOffice(n) && !mineLower.includes(lower(n)));
      return (assigned.length ? `<optgroup label="My schools">${App.opts(assigned, '')}</optgroup>` : '')
        + (office.length ? `<optgroup label="Office">${App.opts(office, '')}</optgroup>` : '')
        + (rest.length ? `<optgroup label="Other schools">${App.opts(rest, '')}</optgroup>` : '');
    };
    const reasonLabel = () => {
      if (late) return `You're late (work starts at ${cfg.work_start}). Why?`;
      if (early()) return `Work ends at ${cfg.work_end}. Why are you leaving early?`;
      return 'Note (optional)';
    };
    const early = () => beforeEnd && !!$('#ck-last', el)?.checked;
    const lastDefault = !isIn && Date.now() >= todayAt(cfg.work_end).getTime() - 60 * 60000;

    const el = App.modal(isIn ? (firstToday ? 'Clock in' : 'Clock in at next location') : `Clock out of ${info.open?.location_label || 'this location'}`, `
      ${!window.isSecureContext ? '<div class="note-box bad" style="margin-bottom:12px">This page isn\'t on HTTPS, so the phone won\'t share location or open the camera. Ask your admin to turn on HTTPS.</div>' : ''}
      <form id="ck-form" novalidate>
      ${isIn ? `<div class="field" data-field="location"><label for="ck-where">Where are you? <span class="req">*</span></label>
        <select id="ck-where" name="location"><option value="">Choose the school or location…</option>${locOpts()}</select>
        <div class="help" id="ck-where-help">Finding the nearest school…</div></div>` : `
        <div class="field" data-field="checklist"><div class="label">Job-order checklist for today</div>
          <div class="help" style="margin:-2px 0 8px">Everything due today must be done, or have more time approved by an admin, before you end your day.</div>
          <div id="ck-due"></div></div>
        <div class="field" data-field="jobs"><div class="label">Job orders you worked on here</div><div id="ck-jobs" class="small muted">Loading your job orders…</div></div>
        <div class="field" data-field="work_type"><label for="ck-type">Type of work <span class="req">*</span></label>
          <select id="ck-type" name="work_type">${App.opts(info.work_types || [], '', { placeholder: 'Choose…' })}</select></div>
        <div class="note-box warn hide" id="ck-lesson" style="margin-bottom:12px"><i class="ti ti-school"></i> You haven't logged the classes you taught here today.
          <a href="#/lessons/log" data-close>Log them now</a> with photos of the pupils at work and their projects.</div>
        <div class="field" data-field="work_note"><label for="ck-note">What did you do here? <span class="req">*</span></label>
          <textarea id="ck-note" name="work_note" rows="3" placeholder="e.g. Fixed 4 projectors in the ICT lab; trained JSS2 teachers on Google Classroom"></textarea></div>
        <label class="check-row" style="margin-bottom:12px"><input type="checkbox" id="ck-last" name="last_stop" ${lastDefault ? 'checked' : ''}><span>This is my last location today</span></label>`}
      <div class="field" data-field="selfie"><div class="label">Selfie <span class="req">*</span></div>
        <label class="selfie" id="ck-selfie"><input type="file" accept="image/*" capture="user" class="sr">
          <span><i class="ti ti-camera" style="font-size:28px"></i><br>Tap to take a selfie now</span></label></div>
      <div class="field"><div class="label">Location</div><div id="ck-loc" class="note-box"><i class="ti ti-map-pin"></i> Your location is read when you press the button, so it's fresh.</div></div>
      <div class="field" data-field="reason"><label for="ck-reason" id="ck-reason-label"></label>
        <input id="ck-reason" name="reason" placeholder="${isIn ? 'e.g. Traffic at Garriki; went to Mayday first' : 'e.g. Going to a site visit at Soar High'}"></div>
      </form>`,
    `<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="ck-ok"><i class="ti ti-${isIn ? 'login' : 'logout'}"></i>${isIn ? 'Clock in now' : 'Clock out now'}</button>`);
    const form = $('#ck-form', el);
    const locBox = $('#ck-loc', el);
    const input = $('#ck-selfie input', el);
    const drawReason = () => {
      const need = late || early();
      $('#ck-reason-label', el).innerHTML = `${esc(reasonLabel())} ${need ? '<span class="req">*</span>' : ''}`;
    };
    drawReason();
    $('#ck-last', el)?.addEventListener('change', drawReason);

    // Job-order checklist: tasks and jobs due today. Leaving a school needs what's due there ticked done or more time
    // asked for; ending the day needs everything done or more time approved (or not answered by an admin within the hour).
    let dueItems = info.jobs_due || [];
    const doneKeys = new Set();
    const herePlace = info.open?.location_label || '';
    const atHere = (x) => herePlace !== '' && lower(x.client_name).trim() === lower(herePlace).trim();
    const blocking = () => {
      const last = !!$('#ck-last', el)?.checked;
      return dueItems.filter((x) => !doneKeys.has(x.key) && (last || (atHere(x) && !x.pending_extension)));
    };
    const dueRow = (x) => {
      const done = doneKeys.has(x.key);
      const pe = x.pending_extension;
      const pick = x.kind === 'task' && !done && !pe;
      return `<div class="due-item ${done ? 'ok' : pe ? 'wait' : ''}" data-due="${esc(x.key)}"><div style="display:flex;gap:10px;align-items:flex-start">
        ${pick ? `<input type="checkbox" data-pick="${x.id}" style="width:18px;height:18px;margin-top:2px;accent-color:var(--brand)" aria-label="Done: ${esc(x.title)}">` : ''}
        <div style="flex:1;min-width:0"><div><b>${esc(x.ref)}</b> ${esc(x.kind === 'task' ? x.title : x.job_title)}</div>
          <div class="small muted">${x.kind === 'task' ? `Task on ${esc(x.job_title)} · ` : ''}${esc(x.client_name)} · due ${esc(App.dueLabel(x.due_date, x.due_time))}</div>
          ${done ? '<div class="small in" style="margin-top:6px"><i class="ti ti-circle-check"></i> Done</div>' : `<div style="margin-top:4px">${App.timeLeftPill(x.due_date, x.due_time)}</div>`}
          ${done ? '' : pe ? `<div class="small" style="margin-top:6px"><i class="ti ti-clock-plus"></i> More time asked until ${esc(App.dueLabel(pe.new_due_date, pe.new_due_time))}.</div>${pe.user_id === App.user.id ? App.extWaitHtml(pe) : '<div class="faint small">Waiting for an admin to answer.</div>'}`
            : `<div class="due-acts">${x.kind === 'job' ? '<button type="button" class="btn sm success" data-due-open><i class="ti ti-camera-check"></i>Mark complete</button>' : ''}
              <button type="button" class="btn sm" data-due-more><i class="ti ti-clock-plus"></i>Not finished: ask for more time</button></div>`}</div></div></div>`;
    };
    const drawDue = () => {
      const box = $('#ck-due', el);
      if (!box) return;
      const last = !!$('#ck-last', el)?.checked;
      const left = blocking();
      const here = dueItems.filter(atHere);
      const other = dueItems.filter((x) => !atHere(x));
      const group = (title, list, help) => (list.length ? `<div class="small" style="font-weight:600;margin:10px 0 6px">${title}</div>
        ${help ? `<div class="help" style="margin:-2px 0 6px">${help}</div>` : ''}<div class="due-list">${list.map(dueRow).join('')}</div>` : '');
      box.innerHTML = (dueItems.length
        ? group(`At ${esc(herePlace || 'this location')}`, here, 'Tick what you finished here before you leave.')
          + group(here.length ? 'Other schools' : 'Due today', other, last ? '' : 'Needed before you end your day.')
          + `<button type="button" class="btn sm success hide" id="ck-pick-done" style="margin-top:10px"><i class="ti ti-checks"></i>Mark selected as done</button>`
        : '<div class="note-box"><i class="ti ti-circle-check in"></i> Nothing due today.</div>')
        + (left.length ? `<div class="note-box bad" style="margin-top:8px"><i class="ti ti-lock"></i> ${last
          ? `You can't end your day until ${left.length === 1 ? 'this is' : 'these are'} done or more time is approved.`
          : `Before you leave ${esc(herePlace)}, tick off what you finished here or ask for more time.`} <a href="#" data-due-refresh>Check again</a></div>` : '');
      const pickBtn = $('#ck-pick-done', box);
      const picked = () => $$('[data-pick]:checked', box).map((i) => +i.dataset.pick);
      $$('[data-pick]', box).forEach((i) => i.addEventListener('change', () => {
        const n = picked().length;
        pickBtn.classList.toggle('hide', !n);
        pickBtn.innerHTML = `<i class="ti ti-checks"></i>Mark ${n} selected as done`;
      }));
      pickBtn?.addEventListener('click', async (e) => {
        const ids = picked();
        try {
          await App.busy(e.currentTarget, () => api('job_tasks_done', { data: { task_ids: ids } }));
          dueItems.filter((x) => x.kind === 'task' && ids.includes(x.id)).forEach((x) => doneKeys.add(x.key));
          toast(`${ids.length} task${ids.length === 1 ? '' : 's'} done`);
          drawDue();
        } catch (err) { App.fail(err); }
      });
      $$('[data-due]', box).forEach((row) => {
        const x = dueItems.find((d) => d.key === row.dataset.due);
        $('[data-due-open]', row)?.addEventListener('click', () => App.openJob(x.job_id));
        $('[data-due-more]', row)?.addEventListener('click', () => App.requestExtension({ job_id: x.job_id, task_id: x.kind === 'task' ? x.id : 0, ref: x.ref, title: x.title, due_date: x.due_date }, refreshDue));
        $('[data-ext-proceed]', row)?.addEventListener('click', (e) => App.proceedExtension(e.currentTarget, +e.currentTarget.dataset.extProceed, refreshDue));
      });
      $('[data-due-refresh]', box)?.addEventListener('click', (e) => { e.preventDefault(); refreshDue(); });
      const ok = $('#ck-ok', el);
      if (ok) ok.disabled = left.length > 0;
    };
    const refreshDue = async () => {
      try { dueItems = (await api('jobs_due')).due; doneKeys.clear(); } catch { /* keep the last list */ }
      if (el.isConnected) drawDue();
    };
    if (!isIn) {
      drawDue();
      App.tickTimeLeft($('#ck-due', el));
      $('#ck-last', el).addEventListener('change', drawDue);
      // A job marked complete (or more time asked) from the job drawer on top of this dialog.
      const onJobs = () => { if (el.isConnected) refreshDue(); else document.removeEventListener('jobs:changed', onJobs); };
      document.addEventListener('jobs:changed', onJobs);
    }
    // Lesson delivery needs class evidence on the Lessons page: remind (don't block) when none was logged at this school today.
    $('#ck-type', el)?.addEventListener('change', (e) => {
      const here = lower(info.open?.location_label || '');
      const logged = (info.lessons || []).some((s) => lower(s.school) === here);
      $('#ck-lesson', el).classList.toggle('hide', e.target.value !== cfg.duties?.[0] || logged);
    });

    // Which school is this GPS fix at? Prefer the staff member's own schools, then any school with a GPS point.
    let lastFix = null;
    const whereHelp = () => {
      const help = $('#ck-where-help', el);
      if (!help) return;
      const name = form.location.value;
      const site = name && (info.sites || []).find((s) => lower(s.name) === lower(name));
      const bits = [];
      if (name && !isOffice(name) && !mineLower.includes(lower(name))) bits.push('<span class="pill out">Not one of your schools</span> Your admin will see this.');
      if (site && lastFix) {
        const d = metres(lastFix, site);
        bits.push(d > radius ? `<span class="pill out">Far</span> You seem to be ${d < 1000 ? d + 'm' : (d / 1000).toFixed(1) + 'km'} from ${esc(site.name)}.` : `You're at ${esc(site.name)} (${d}m).`);
      }
      help.innerHTML = bits.join(' ') || (lastFix ? 'Choose where you are.' : noGps ? 'Your location couldn\'t be read, so choose where you are.' : 'Finding the nearest school…');
    };
    const suggest = (fix) => {
      if (!isIn || form.location.value) return;
      const ranked = (info.sites || []).map((s) => ({ name: s.name, d: metres(fix, s) })).filter((s) => s.d <= radius).sort((a, b) => a.d - b.d);
      const pick = ranked.find((s) => mineLower.includes(lower(s.name))) || ranked[0];
      const option = pick && [...form.location.options].find((o) => lower(o.value) === lower(pick.name));
      if (option) form.location.value = option.value;
      else if (mine.length === 1) form.location.value = [...form.location.options].find((o) => lower(o.value) === lower(mine[0]))?.value || '';
    };
    form.location?.addEventListener('change', whereHelp);

    // Ask for location permission early so the press itself is quick; this reading only pre-selects the school.
    getPosition().then((p) => {
      if (!locBox.isConnected) return;
      if (p.error) {
        noGps = true;
        locBox.className = 'note-box warn';
        locBox.textContent = p.error + ' You can still continue if you say where you are below.';
        if (isIn && mine.length === 1 && !form.location.value) form.location.value = [...form.location.options].find((o) => lower(o.value) === lower(mine[0]))?.value || '';
      } else {
        lastFix = p;
        suggest(p);
      }
      whereHelp();
    });

    if (!isIn) {
      // The staff member's open job orders, with the ones at this school first.
      const here = lower(info.open?.location_label || '');
      api('jobs_list', { query: { mine: 1, open: 1 } }).then((r) => {
        jobs = r.items.filter((j) => j.assignees.some((a) => a.id === App.user.id));
        jobs.sort((a, b) => (lower(b.client_name) === here) - (lower(a.client_name) === here));
        const box = $('#ck-jobs', el);
        if (!box) return;
        box.className = '';
        box.innerHTML = jobs.length ? jobs.map((j) => `<label class="check-row"><input type="checkbox" name="jobs" value="${j.id}">
            <span><b>${esc(j.ref)}</b> ${esc(j.title)} <span class="faint small">· ${esc(j.client_name)}</span></span></label>`).join('')
          : '<span class="small muted">You have no open job orders. Just describe the work below.</span>';
      }).catch(() => { const box = $('#ck-jobs', el); if (box) box.textContent = 'Couldn\'t load your job orders.'; });
    }

    input.addEventListener('change', async () => {
      const f = input.files[0];
      if (!f) return;
      selfieTs = f.lastModified || Date.now();
      if (Date.now() - selfieTs > 10 * 60000) { toast('That photo is old. Take a new selfie now.', true); input.value = ''; return; }
      photo = await App.compressImage(f);
      const sp = $('#ck-selfie span', el);
      sp.innerHTML = '<img alt="">';
      sp.querySelector('img').src = URL.createObjectURL(photo);
    });
    const send = async (btn, attempt) => {
      const reason = form.reason.value.trim();
      locBox.className = 'note-box';
      locBox.innerHTML = '<span class="spinner" style="width:14px;height:14px;border-width:2px;display:inline-block;vertical-align:-2px"></span> Getting a fresh location…';
      const pos = await getPosition();
      const data = { action, reason, client_ts: Date.now(), selfie_ts: selfieTs };
      if (isIn) data.location = form.location.value;
      else {
        Object.assign(data, { work_type: form.work_type.value, work_note: form.work_note.value.trim(), last_stop: $('#ck-last', el).checked ? 1 : 0,
          jobs: $$('input[name="jobs"]:checked', form).map((i) => +i.value) });
      }
      if (pos.error) {
        noGps = true;
        locBox.className = 'note-box warn';
        locBox.textContent = pos.error;
        if (!reason) { App.showErrors(form, { reason: 'Your location couldn\'t be read. Say where you are and why.' }); return; }
      } else {
        Object.assign(data, { lat: pos.lat, lng: pos.lng, acc: pos.acc, gps_ts: pos.ts });
        locBox.innerHTML = `<i class="ti ti-map-pin in"></i> Location found (±${pos.acc}m). ${mapLink(pos.lat, pos.lng, 'Check on map')}`;
      }
      try {
        const r = await api('clock', { data, files: [photo] });
        App.closeTop();
        toast(isIn ? `Clocked in at ${r.record.location_label || 'work'}, ${timeOf(r.record.in_at)}` : `Clocked out at ${timeOf(r.record.out_at)}`);
        onDone && onDone();
        if (isIn) App.pendingJobsPopup();
        if (isIn) App.maybeShowWeekly?.();
        // Clocked out after hours: offer the optional overtime report.
        if (!isIn && r.overtime) App.overtimeForm(r.overtime, onDone);
      } catch (err) {
        if (err.code === 'jobs_due' || err.code === 'jobs_due_here') { if (err.code === 'jobs_due') dueItems = err.data?.items || dueItems; else refreshDue(); doneKeys.clear(); drawDue(); App.showErrors(form, { checklist: err.message }); return; }
        if (err.code === 'stale_gps' && attempt < 2) return send(btn, attempt + 1); // cached fix: try once more
        if (err.code === 'late_reason' || err.code === 'early_reason' || err.code === 'no_gps') App.showErrors(form, { reason: err.message });
        else if (err.code === 'selfie' || err.code === 'old_selfie') App.showErrors(form, { selfie: err.message });
        else if (err.code === 'location') App.showErrors(form, { location: err.message });
        else if (err.code === 'work_tag') App.showErrors(form, { work_note: err.message });
        App.fail(err);
      }
    };
    $('#ck-ok', el).addEventListener('click', async (e) => {
      App.showErrors(form, null);
      const errs = {};
      if (isIn && !form.location.value) errs.location = 'Choose where you are.';
      if (!isIn && !form.work_type.value) errs.work_type = 'Choose the type of work.';
      if (!isIn && form.work_note.value.trim().length < (info.work_note_min || 10)) errs.work_note = 'Say what you did here in a sentence.';
      if (!photo) errs.selfie = 'Take a selfie now.';
      if ((late || early()) && !form.reason.value.trim()) errs.reason = late ? 'Say why you\'re late.' : 'Say why you\'re leaving early.';
      if (!isIn && blocking().length) errs.checklist = $('#ck-last', el).checked ? 'Finish these job orders, or ask for more time and wait for approval.' : 'Tick off what you finished here, or ask for more time.';
      if (Object.keys(errs).length) { App.showErrors(form, errs); return; }
      await App.busy(e.currentTarget, () => send(e.currentTarget, 1));
    });
  }

  /** Pop-up of the staff member's pending job orders and tasks, shown at every clock-in and once a day on the home page. */
  App.pendingJobsPopup = async () => {
    let r;
    try { r = await api('jobs_due'); } catch { return; }
    App.store.set(`dt-jobs-popup-${App.user.id}-${App.cfg.today}`, 1);
    if (!r.due.length && !r.upcoming.length) return;
    const line = (x) => `<li class="li" data-job="${x.job_id}"><div class="li-icon ${x.overdue ? 'tone-bad' : x.due_date && x.due_date > App.cfg.today ? 'tone-brand' : 'tone-out'}">
        <i class="ti ti-${x.kind === 'task' ? 'checkbox' : 'clipboard-list'}"></i></div>
      <div class="main-col"><div class="t">${esc(x.ref)} · ${esc(x.title)}</div>
        <div class="s">${x.kind === 'task' ? esc(x.job_title) + ' · ' : ''}${esc(x.client_name)}</div>
        <div class="s ${x.overdue ? 'bad' : ''}">${x.overdue ? '<i class="ti ti-alert-triangle"></i> Overdue · ' : ''}Due ${esc(App.dueLabel(x.due_date, x.due_time))} ${App.timeLeftPill(x.due_date, x.due_time)}
          ${x.pending_extension ? ' <span class="pill out">More time asked</span>' : ''}</div></div></li>`;
    const el = App.modal('Your pending job orders', `
      ${r.due.length ? `<div class="note-box warn" style="margin-bottom:10px"><i class="ti ti-alert-triangle"></i> <b>${r.due.length} due today.</b>
        Finish ${r.due.length === 1 ? 'it' : 'them'} before you clock out for the day, or ask for more time early: work can't move to tomorrow without an admin's approval.</div>
        <ul class="list">${r.due.map(line).join('')}</ul>` : '<div class="note-box"><i class="ti ti-circle-check in"></i> Nothing due today.</div>'}
      ${r.upcoming.length ? `<div class="sec-title">Coming up</div><ul class="list">${r.upcoming.slice(0, 10).map(line).join('')}</ul>` : ''}`,
    '<a class="btn ghost" href="#/jobs" data-close>All my jobs</a><button class="btn primary" data-close>Got it</button>');
    $$('[data-job]', el).forEach((li) => li.addEventListener('click', () => { App.closeTop(); App.openJob(+li.dataset.job); }));
    App.tickTimeLeft(el);
  };

  /** One line per visit today: "School A 8:02am – 10:05am · Maintenance · JO-0012". */
  const visitLine = (v) => `<li><b>${esc(v.location_label || 'Location')}</b> <span class="num">${esc(timeOf(v.in_at))} – ${v.out_at ? esc(timeOf(v.out_at)) : 'now'}</span>
    ${v.work_type ? ` · ${esc(v.work_type)}` : ''}${v.jobs?.length ? ` · ${v.jobs.map((j) => esc(j.ref)).join(', ')}` : ''}</li>`;

  /** Clock card on the staff home page. */
  App.renderClockCard = async (box) => {
    if (!box) return;
    let r;
    try { r = await api('attendance_today'); } catch { box.innerHTML = ''; return; }
    const open = r.open;
    const visits = r.visits || [];
    const done = visits.filter((v) => v.out_at);
    const dayOver = done.some((v) => +v.last_stop);
    let tick = null;
    const draw = () => {
      if (!box.isConnected) { clearInterval(tick); return; }
      const list = visits.length ? `<ul class="small muted" style="margin:8px 0 0;padding-left:18px">${visits.map(visitLine).join('')}</ul>` : '';
      if (open) {
        const mins = Math.max(0, Math.round((Date.now() - new Date(open.in_at.replace(' ', 'T')).getTime()) / 60000));
        box.innerHTML = `<div class="clock-card on"><div><div class="small muted">At ${esc(open.location_label || 'work')} since ${esc(timeOf(open.in_at))}${visits[0]?.late ? ' <span class="pill out">Late</span>' : ''}</div>
          <div class="clock-time">${hrs(mins)}</div><div class="small muted">Work ends ${esc(r.work_end)}</div>${list}</div>
          <button class="btn danger solid" data-clock="out"><i class="ti ti-logout"></i>Clock out here</button></div>`;
      } else if (r.suspension) {
        box.innerHTML = `<div class="clock-card"><div><div style="font-weight:600;color:var(--bad)"><i class="ti ti-user-off"></i> You are suspended until ${esc(fmtDate(r.suspension.to))}</div>
          <div class="small muted">You can't clock in or work on job orders until then. See <a href="#/queries/${r.suspension.id}">${esc(r.suspension.ref)}</a>.</div></div></div>`;
      } else if (visits.length) {
        const total = done.reduce((a, v) => a + (v.minutes || 0), 0);
        box.innerHTML = `<div class="clock-card done"><div><div class="small muted">Today · ${visits.length} location${visits.length === 1 ? '' : 's'} · ${hrs(total)} on site</div>
          <div class="clock-time" style="font-size:18px">${esc(timeOf(visits[0].in_at))} – ${esc(timeOf(visits[visits.length - 1].out_at))}</div>${list}</div>
          <button class="btn sm ${dayOver ? '' : 'primary'}" data-clock="in"><i class="ti ti-login"></i>${dayOver ? 'Clock in again' : 'Clock in at next location'}</button></div>`;
      } else {
        box.innerHTML = `<div class="clock-card"><div><div style="font-weight:600">You haven't clocked in today</div><div class="small muted">Work starts at ${esc(r.work_start)}. Take a selfie at your first location.</div></div>
          <button class="btn primary" data-clock="in"><i class="ti ti-login"></i>Clock in</button></div>`;
      }
      $('[data-clock]', box)?.addEventListener('click', (e) => clockDialog(e.currentTarget.dataset.clock, r, () => App.renderClockCard(box)));
    };
    draw();
    if (open) tick = setInterval(draw, 60000);
    // Clocked in but hasn't seen today's pending job orders yet (e.g. clocked in on another phone).
    if (open && !App.hasOverlay() && !App.store.get(`dt-jobs-popup-${App.user.id}-${App.cfg.today}`)) App.pendingJobsPopup();
  };

  /* ------------------------------------------------------- attendance */
  const FLAG_TEXT = { no_gps: 'No GPS', admin_edit: 'Edited by admin', far: 'Far from school', unassigned: 'Not assigned here' };
  /** The work tagged at a clock-out: type, job orders and note. */
  const visitTag = (x) => (x.work_type || x.jobs?.length || x.work_note ? `<div class="small" style="margin-top:4px"><i class="ti ti-tool"></i> ${esc(x.work_type || 'Work')}${x.jobs?.length
    ? ' · ' + x.jobs.map((j) => `<a href="#/jobs/${j.id}" title="${esc(j.title)}">${esc(j.ref)}</a>`).join(', ') : ''}${x.work_note ? `<div class="muted" style="white-space:pre-wrap">${esc(x.work_note)}</div>` : ''}</div>` : '');
  const flagPills = (flags) => String(flags || '').split(',').filter(Boolean).map((f) => `<span class="pill out" title="${esc(FLAG_TEXT[f] || f)}">${esc(FLAG_TEXT[f] || f)}</span>`).join(' ');
  const pct = (v) => (v === null || v === undefined ? '—' : `${v}%`);

  /** Why a clock-in/out was refused, in plain words, with what the staff member should do. Phone problems first. */
  const PROBLEM = {
    no_gps: ['No location', 'phone', 'Location is off or blocked for the portal, or the browser can\'t share it. Turn on Location and allow it for this site.'],
    low_accuracy: ['Weak GPS signal', 'phone', 'Accuracy was worse than 200m. Move outside or near a window; on Android turn on "Use precise location".'],
    stale_gps: ['Old location reading', 'phone', 'The phone gave a saved location instead of a fresh one. The portal retries once by itself.'],
    clock_skew: ['Phone clock wrong', 'phone', 'Turn on automatic date & time in the phone settings.'],
    old_selfie: ['Old selfie', 'form', 'A photo from the gallery was used instead of a new selfie.'],
    selfie: ['No selfie', 'form', 'The selfie wasn\'t taken or didn\'t upload.'],
    reload: ['Page out of date', 'form', 'The page needs reloading.'],
    location: ['No school chosen', 'form', ''], late_reason: ['Late, no reason', 'form', ''], early_reason: ['Early, no reason', 'form', ''],
    work_tag: ['No work note', 'form', ''], jobs_due: ['Job orders still due', 'form', ''], jobs_due_here: ['Job orders due here', 'form', ''],
  };
  /** "Android 13 · Samsung Internet", "iPhone iOS 17.4 · Safari" from a user agent. */
  const phoneOf = (ua = '') => {
    const m = (re) => (ua.match(re) || [])[1] || '';
    const os = /iPhone|iPad/.test(ua) ? `${/iPad/.test(ua) ? 'iPad' : 'iPhone'} iOS ${m(/OS (\d+(?:_\d+)?)/).replace('_', '.')}`
      : /Android/.test(ua) ? `Android ${m(/Android (\d+(?:\.\d+)?)/)}` : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
    const br = /FBAN|FBAV/.test(ua) ? 'Facebook app' : /Instagram/.test(ua) ? 'Instagram app' : /; wv\)/.test(ua) ? 'In-app browser'
      : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Edg/.test(ua) ? 'Edge' : /OPR|Opera/.test(ua) ? 'Opera' : /CriOS|Chrome/.test(ua) ? 'Chrome'
        : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : '';
    return [os, br].filter(Boolean).join(' · ') || 'Unknown phone';
  };

  App.route('attendance', async (ctx) => {
    const admin = isManagement();
    const staff = admin ? (await api('users_list')).items.filter((u) => u.active) : [];
    const t = App.cfg.today;
    let tab = App.store.get('dt-attab', admin ? 'register' : 'report');
    if (tab === 'problems' && !isAdmin()) tab = 'register';
    const st = { from: admin ? t : t.slice(0, 8) + '01', to: t, user_id: '' };
    ctx.el.innerHTML = `
      <div class="page-head"><div><h1>${admin ? 'Attendance' : 'My attendance'}</h1>
        <p class="muted">Work hours ${esc(App.cfg.work_start)}–${esc(App.cfg.work_end)}${App.cfg.late_grace ? ` · ${App.cfg.late_grace} min grace` : ''}. Clock-ins after the start time are marked late.</p></div>
        <div class="actions">${admin ? '<a class="btn" id="at-export"><i class="ti ti-download"></i>Export CSV</a>' + (isAdmin() ? '<button class="btn primary" id="at-add"><i class="ti ti-plus"></i>Add manually</button>' : '') : ''}</div></div>
      <div class="seg" id="at-tabs" style="margin-bottom:12px"><button data-t="register"><i class="ti ti-list"></i> Clock-ins</button><button data-t="report"><i class="ti ti-chart-bar"></i> Report</button>${isAdmin() ? '<button data-t="problems"><i class="ti ti-map-pin-off"></i> Clock-in problems</button>' : ''}</div>
      <div class="filters" id="at-filters">
        <label class="small muted" style="display:flex;gap:6px;align-items:center">From <input type="date" name="from" value="${st.from}" style="width:auto"></label>
        <label class="small muted" style="display:flex;gap:6px;align-items:center">To <input type="date" name="to" value="${st.to}" style="width:auto"></label>
        ${admin ? `<select name="user_id">${App.opts(staff.map((s) => [s.id, s.name]), '', { placeholder: 'All staff' })}</select>` : ''}
        <div class="seg"><button type="button" data-q="today">Today</button><button type="button" data-q="week">7 days</button><button type="button" data-q="month">This month</button><button type="button" data-q="last">Last month</button></div>
      </div>
      <div id="at-body">${App.loading()}</div>`;
    const kpi = (label, value, sub, icon, tone) => `<div class="card kpi"><div class="kpi-icon ${tone}"><i class="ti ti-${icon}"></i></div><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;
    const setExport = () => {
      const exp = $('#at-export', ctx.el);
      if (exp) exp.href = App.apiUrl(tab === 'report' ? 'attendance_report_export' : 'attendance_export', st);
    };

    const loadProblems = async () => {
      const r = await api('clock_problems', { query: st });
      const body = $('#at-body', ctx.el);
      const label = (c) => (PROBLEM[c] || [c])[0];
      const phoneN = r.items.filter((x) => PROBLEM[x.code]?.[1] === 'phone').length;
      body.innerHTML = `${location.protocol !== 'https:' && location.hostname !== 'localhost' ? `<div class="note-box bad" style="margin-bottom:12px"><i class="ti ti-lock-open"></i>
          <b>The portal is open on plain HTTP.</b> Phones refuse to share location and open the camera on HTTP pages. Turn on SSL and the HTTPS redirect in .htaccess.</div>` : ''}
        <p class="muted small" style="margin-bottom:12px">Every refused clock-in or clock-out is saved here with the reason the phone gave, so you can check "my location doesn't work".
          ${r.items.length ? `${phoneN} of ${r.items.length} were phone or location problems.` : ''}</p>
        ${r.summary.length ? `<div class="card" style="margin-bottom:14px"><div class="table-wrap"><table class="tbl"><thead><tr><th>Staff</th><th class="r">Refused</th><th>Reasons</th><th class="hide-sm">Phone / browser</th><th class="hide-sm">Last</th></tr></thead><tbody>
          ${r.summary.map((x) => `<tr class="click" data-user="${x.user_id}"><td><b>${esc(x.name)}</b></td><td class="r num">${x.count}</td>
            <td><div class="chips">${Object.entries(x.codes).sort((a, b) => b[1] - a[1]).map(([c, n]) => `<span class="pill ${PROBLEM[c]?.[1] === 'phone' ? 'out' : ''}">${esc(label(c))} × ${n}</span>`).join('')}</div></td>
            <td class="small hide-sm">${esc(phoneOf(x.user_agent))}</td><td class="small hide-sm">${esc(ago(x.last))}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
        <div class="card">${r.items.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>When</th><th>Staff</th><th>Problem</th><th class="hide-sm">Details</th></tr></thead><tbody>
          ${r.items.map((x) => { const pr = PROBLEM[x.code]; return `<tr><td class="num small">${esc(fmtDateTime(x.created_at))}</td><td>${esc(x.user_name)}<div class="faint small">Clock ${x.kind === 'clock_out' ? 'out' : 'in'}</div></td>
            <td><span class="pill ${pr?.[1] === 'phone' ? 'out' : ''}">${esc(label(x.code))}</span>${pr?.[2] ? `<div class="small muted" style="margin-top:4px">${esc(pr[2])}</div>` : ''}</td>
            <td class="small hide-sm">${[x.acc !== null ? `Accuracy ±${x.acc}m` : '', x.gps_age !== null ? `GPS reading ${x.gps_age}s old` : '', x.skew !== null && Math.abs(x.skew) > 60 ? `Phone clock off by ${Math.round(Math.abs(x.skew) / 60)} min` : ''].filter(Boolean).map(esc).join('<br>')}
              <div class="faint">${esc(phoneOf(x.user_agent))}</div></td></tr>`; }).join('')}</tbody></table></div>`
          : App.empty('map-pin-check', 'No refused clock-ins', 'Nobody had a clock-in or clock-out refused in this period.')}</div>`;
      $$('[data-user]', body).forEach((tr) => tr.addEventListener('click', () => {
        st.user_id = tr.dataset.user;
        const sel = $('[name=user_id]', ctx.el);
        if (sel) sel.value = st.user_id;
        load().catch(App.fail);
      }));
    };

    const loadRegister = async () => {
      const r = await api('attendance_list', { query: st });
      const single = r.from === r.to;
      const firstIns = {};
      r.items.forEach((x) => { if (!firstIns[x.user_id + x.work_date]) firstIns[x.user_id + x.work_date] = x; });
      const firsts = Object.values(firstIns);
      const lateN = firsts.filter((x) => x.late).length;
      const excusedN = firsts.filter((x) => x.late && x.late_excused != null).length;
      // Late pill, green once excused (no late charge in payroll), with Excuse / Undo for admins.
      const latePill = (x) => {
        const ex = x.late_excused != null;
        const pill = ex ? `<span class="pill in" title="${esc('Permission to report late' + (x.late_excused ? ': ' + x.late_excused : ''))}">Late ${x.late_min}m · Excused</span>`
          : `<span class="pill out">Late ${x.late_min}m</span>`;
        const btn = r.can_excuse && !x.pay_locked ? ` <button class="btn sm ghost" data-excuse="${x.id}" data-on="${ex ? 0 : 1}" style="padding:0 6px" title="${ex ? 'Charge the lateness again' : 'Staff had permission to come late: no late charge'}">${ex ? 'Undo' : 'Excuse'}</button>` : '';
        return pill + btn;
      };
      const onSite = r.items.filter((x) => !x.out_at && !x.missed_out).length;
      const totalMin = r.items.reduce((a, x) => a + (x.minutes || 0), 0);
      $('#at-body', ctx.el).innerHTML = `
        <div class="grid g4" style="margin-bottom:14px">
          ${admin && single ? kpi('Clocked in', `${firsts.length} <span class="faint" style="font-size:15px">of ${firsts.length + r.absent.length}</span>`, `${r.absent.length} not in`, 'login', 'tone-brand')
            : kpi('Days present', new Set(firsts.map((x) => x.user_id + x.work_date)).size, `${fmtDate(r.from, false)} – ${fmtDate(r.to, false)}`, 'calendar-check', 'tone-brand')}
          ${kpi('Late arrivals', lateN, `After ${esc(r.work_start)}${excusedN ? ` · ${excusedN} excused` : ''}`, 'clock-exclamation', lateN > excusedN ? 'tone-out' : 'tone-in')}
          ${kpi('On site now', onSite, 'Not clocked out yet', 'map-pin', 'tone-info')}
          ${kpi('Hours logged', Math.round(totalMin / 6) / 10, 'Completed clock-outs', 'hourglass', 'tone-in')}
        </div>
        ${admin && single && r.absent.length ? `<div class="card card-pad" style="margin-bottom:14px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <span class="muted small"><i class="ti ti-user-off"></i> Not clocked in:</span>${r.absent.map((s) => s.suspended ? `<span class="pill" title="Suspended">${esc(s.name)} · suspended</span>` : `<button class="pill bad" data-add="${s.id}" title="Add manually">${esc(s.name)}</button>`).join('')}</div>` : ''}
        <div class="card">${r.items.length ? `<div class="table-wrap"><table class="tbl"><thead><tr>${single ? '' : '<th>Date</th>'}${admin ? '<th>Staff</th>' : ''}<th>Arrived</th><th>Left</th><th class="r">Hours</th><th>Location / work done</th><th>Selfies</th>${isAdmin() ? '<th></th>' : ''}</tr></thead><tbody>
          ${r.items.map((x) => `<tr>${single ? '' : `<td class="num">${esc(fmtDate(x.work_date, false))}</td>`}${admin ? `<td><a href="#/staff/${x.user_id}">${esc(x.user_name)}</a></td>` : ''}
            <td class="num">${esc(timeOf(x.in_at))} ${x.late && firstIns[x.user_id + x.work_date] === x ? latePill(x) : ''}</td>
            <td class="num">${x.out_at ? `${esc(timeOf(x.out_at))}${x.early ? ' <span class="pill out">Early</span>' : ''}` : x.missed_out ? '<span class="pill bad">No clock-out</span>' : '<span class="pill info">On site</span>'}</td>
            <td class="r num">${hrs(x.minutes)}</td>
            <td class="small">${x.location ? `<div style="font-weight:500">${esc(x.location)}</div>` : ''}${x.in_lat === null && x.source === 'admin' ? '' : where(x.in_site, x.in_dist, x.in_lat, x.in_lng)} ${flagPills(x.flags)}${visitTag(x)}
              ${x.in_reason ? `<div class="small"><b>In:</b> ${esc(x.in_reason)}</div>` : ''}${x.out_reason ? `<div class="small"><b>Out:</b> ${esc(x.out_reason)}</div>` : ''}
              ${x.note ? `<div class="faint small" style="white-space:pre-wrap">${esc(x.note)}</div>` : ''}</td>
            <td><div class="gallery sm">${x.in_photo ? `<div class="thumb" data-file="${x.in_photo}" data-img="1" title="Clock-in selfie"><img src="file.php?id=${x.in_photo}&thumb=1" alt="Clock-in selfie" loading="lazy"></div>` : ''}${x.out_photo ? `<div class="thumb" data-file="${x.out_photo}" data-img="1" title="Clock-out selfie"><img src="file.php?id=${x.out_photo}&thumb=1" alt="Clock-out selfie" loading="lazy"></div>` : ''}</div></td>
            ${isAdmin() ? `<td><button class="btn sm ghost" data-edit="${x.id}" aria-label="Edit"><i class="ti ti-edit"></i></button></td>` : ''}</tr>`).join('')}</tbody></table></div>`
          : App.empty('clock-off', 'No clock-ins', single ? 'Nobody has clocked in for this day yet.' : 'No records in this period.')}</div>`;
      App.bindGallery($('#at-body', ctx.el));
      $$('[data-edit]', ctx.el).forEach((b) => b.addEventListener('click', () => editAttendance(r.items.find((x) => x.id === +b.dataset.edit), staff, load)));
      $$('[data-add]', ctx.el).forEach((b) => b.addEventListener('click', () => editAttendance({ user_id: +b.dataset.add, work_date: r.from }, staff, load)));
      $$('[data-excuse]', ctx.el).forEach((b) => b.addEventListener('click', async () => {
        const x = r.items.find((i) => i.id === +b.dataset.excuse);
        const on = b.dataset.on === '1';
        let note = '';
        if (on) {
          note = await App.confirm('Excuse lateness', `${esc(x.user_name)} · ${esc(fmtDate(x.work_date))}. No late charge will be taken from their pay for this day.`,
            { ok: 'Excuse', input: { label: 'Reason', required: true, placeholder: 'e.g. Called the manager at 7:30am about a hospital visit', requiredMsg: 'Say why.' } });
          if (note === null) return;
        }
        try {
          await App.busy(b, () => api('payroll_mark', { data: { user_id: x.user_id, date: x.work_date, kind: 'late_approved', on, note } }));
          toast(on ? 'Lateness excused' : 'Late charge restored');
          await load();
        } catch (err) { App.fail(err); }
      }));
    };

    const loadReport = async () => {
      const r = await api('attendance_report', { query: st });
      const body = $('#at-body', ctx.el);
      if (!admin || st.user_id) {
        const x = r.rows[0];
        if (!x) { body.innerHTML = App.empty('calendar-off', 'No data'); return; }
        body.innerHTML = reportKpis(x, kpi) + `<div class="card card-pad">${calendarHtml(r.calendar)}</div>`;
        return;
      }
      const tot = r.rows.reduce((a, x) => ({ late: a.late + x.late, absent: a.absent + x.absent, missed: a.missed + x.missed_out, present: a.present + x.present, wd: a.wd + x.working_days }), { late: 0, absent: 0, missed: 0, present: 0, wd: 0 });
      body.innerHTML = `<div class="grid g4" style="margin-bottom:14px">
          ${kpi('Attendance', pct(tot.wd ? Math.round(tot.present / tot.wd * 100) : null), `${tot.present} of ${tot.wd} staff-days`, 'calendar-check', 'tone-brand')}
          ${kpi('Late arrivals', tot.late, 'Across all staff', 'clock-exclamation', tot.late ? 'tone-out' : 'tone-in')}
          ${kpi('Absences', tot.absent, 'Working days with no clock-in', 'user-off', tot.absent ? 'tone-bad' : 'tone-in')}
          ${kpi('Missed clock-outs', tot.missed, 'Forgot to clock out', 'logout-2', tot.missed ? 'tone-out' : 'tone-in')}</div>
        <div class="card"><div class="table-wrap"><table class="tbl"><thead><tr><th>Staff</th><th class="r">Present</th><th class="r">Absent</th><th class="r">Late</th><th class="r hide-sm">Min late</th>
          <th class="hide-sm">Avg arrival</th><th class="r hide-sm">Left early</th><th class="r hide-sm">No clock-out</th><th class="r">Hours</th><th class="r">Punctual</th></tr></thead><tbody>
          ${r.rows.map((x) => `<tr class="click" data-u="${x.id}"><td><div style="font-weight:500">${esc(x.name)}</div><div class="faint small">${pct(x.attendance_pct)} attendance</div></td>
            <td class="r num">${x.present}<span class="faint">/${x.working_days}</span></td><td class="r num ${x.absent ? 'bad' : ''}">${x.absent}</td>
            <td class="r num ${x.late ? 'out' : ''}">${x.late}</td><td class="r num hide-sm">${x.late_min}</td><td class="hide-sm num">${x.avg_arrival || '—'}</td>
            <td class="r num hide-sm">${x.early}</td><td class="r num hide-sm ${x.missed_out ? 'bad' : ''}">${x.missed_out}</td><td class="r num">${x.hours}</td>
            <td class="r"><span class="pill ${x.punctuality_pct === null ? '' : x.punctuality_pct >= 90 ? 'in' : x.punctuality_pct >= 70 ? 'out' : 'bad'}">${pct(x.punctuality_pct)}</span></td></tr>`).join('')}
          </tbody></table></div></div>`;
      $$('[data-u]', body).forEach((row) => row.addEventListener('click', () => staffCalendar(+row.dataset.u, st)));
    };

    const load = async () => {
      $$('#at-tabs button', ctx.el).forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
      setExport();
      const ex = $('#at-export', ctx.el);
      if (ex) ex.classList.toggle('hide', tab === 'problems');
      return tab === 'problems' ? loadProblems() : tab === 'report' ? loadReport() : loadRegister();
    };
    $$('#at-tabs button', ctx.el).forEach((b) => b.addEventListener('click', () => { tab = b.dataset.t; App.store.set('dt-attab', tab); load().catch(App.fail); }));
    $('#at-filters', ctx.el).addEventListener('change', (e) => {
      if (!e.target.name) return;
      st[e.target.name] = e.target.value;
      load().catch(App.fail);
    });
    $$('[data-q]', ctx.el).forEach((b) => b.addEventListener('click', () => {
      const d = new Date(t + 'T00:00:00');
      st.to = t;
      if (b.dataset.q === 'today') st.from = t;
      else if (b.dataset.q === 'week') st.from = App.addDays(t, -6);
      else if (b.dataset.q === 'month') st.from = t.slice(0, 8) + '01';
      else {
        const first = new Date(d.getFullYear(), d.getMonth() - 1, 1);
        st.from = App.iso8601(first);
        st.to = App.iso8601(new Date(d.getFullYear(), d.getMonth(), 0));
      }
      $('[name=from]', ctx.el).value = st.from;
      $('[name=to]', ctx.el).value = st.to;
      load().catch(App.fail);
    }));
    $('#at-add', ctx.el)?.addEventListener('click', () => editAttendance({ work_date: st.to }, staff, load));
    ctx.refresh = () => load().catch(() => {});
    await load();
  }, { title: 'Attendance', live: true });

  function reportKpis(x, kpi) {
    return `<div class="grid g4" style="margin-bottom:14px">
      ${kpi('Days present', `${x.present} <span class="faint" style="font-size:15px">of ${x.working_days}</span>`, `${pct(x.attendance_pct)} attendance · ${x.absent} absent`, 'calendar-check', x.absent ? 'tone-out' : 'tone-in')}
      ${kpi('Late days', x.late, `${x.late_min} min late in total · avg arrival ${x.avg_arrival || '—'}`, 'clock-exclamation', x.late ? 'tone-out' : 'tone-in')}
      ${kpi('Punctuality', pct(x.punctuality_pct), `${x.early} early leave${x.early === 1 ? '' : 's'} · ${x.missed_out} missed clock-out${x.missed_out === 1 ? '' : 's'}`, 'target', x.punctuality_pct >= 90 ? 'tone-in' : 'tone-out')}
      ${kpi('Hours worked', x.hours, `${x.avg_hours}h a day on average`, 'hourglass', 'tone-info')}</div>`;
  }

  const DAY_STATUS = { present: ['On time', 'in'], extra: ['Day off worked', 'in'], late: ['Late', 'out'], missed: ['No clock-out', 'bad'], absent: ['Absent', 'bad'], suspended: ['Suspended', 'bad'], leave: ['On leave', ''], off: ['Day off', ''], future: ['', ''], before_start: ['Not started', ''] };
  function calendarHtml(days) {
    if (!days.length) return '';
    const lead = (Number(new Date(days[0].date + 'T00:00:00').getDay()) + 6) % 7; // Monday first
    const cells = Array(lead).fill('<div class="cal-cell blank"></div>').concat(days.map((d) => {
      const [label] = DAY_STATUS[d.status] || ['', ''];
      const tip = [fmtDate(d.date), label, d.in ? `${timeOf(d.in)} – ${d.out ? timeOf(d.out) : '?'}` : '', d.late ? `${d.late_min} min late` : '', d.in_reason, d.out_reason].filter(Boolean).join('\n');
      return `<div class="cal-cell st-${d.status}" title="${esc(tip)}"><div class="cal-d">${+d.date.slice(8)}</div>
        ${d.in ? `<div class="cal-t">${esc(timeOf(d.in))}</div>` : d.status === 'absent' ? '<div class="cal-t">Absent</div>' : d.status === 'suspended' ? '<div class="cal-t">Susp.</div>' : d.status === 'leave' ? '<div class="cal-t">Leave</div>' : ''}
        ${d.late ? `<div class="cal-t">+${d.late_min}m</div>` : ''}${d.status === 'missed' ? '<div class="cal-t">No out</div>' : d.early ? '<div class="cal-t">Early</div>' : ''}</div>`;
    }));
    return `<div class="cal-head">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div>${d}</div>`).join('')}</div><div class="cal">${cells.join('')}</div>
      <div class="chips" style="margin-top:10px">${['present', 'late', 'missed', 'absent', 'suspended', 'leave', 'extra', 'off'].filter((s) => !['suspended', 'leave'].includes(s) || days.some((d) => d.status === s)).map((s) => `<span class="cal-key st-${s}">${DAY_STATUS[s][0]}</span>`).join('')}</div>`;
  }
  App.attendanceCalendar = calendarHtml;

  async function staffCalendar(uid, st) {
    const el = App.drawer('Attendance', App.loading());
    try {
      const r = await api('attendance_report', { query: { ...st, user_id: uid } });
      const x = r.rows[0];
      const kpi = (label, value, sub, icon, tone) => `<div class="card kpi"><div class="kpi-icon ${tone}"><i class="ti ti-${icon}"></i></div><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;
      $('.drawer-head h2', el).textContent = `${x.name} · ${fmtDate(r.from, false)} – ${fmtDate(r.to, false)}`;
      $('.drawer-body', el).innerHTML = reportKpis(x, kpi).replace('grid g4', 'grid g2') + calendarHtml(r.calendar)
        + `<a class="btn" style="margin-top:14px" href="#/staff/${uid}"><i class="ti ti-user"></i>Open profile</a>`;
    } catch (e) { App.closeTop(); App.fail(e); }
  }

  function editAttendance(rec, staff, done) {
    const isNew = !rec.id;
    const el = App.modal(isNew ? 'Add attendance' : `Edit ${esc(rec.user_name)} · ${esc(fmtDate(rec.work_date))}`, `
      <form id="ae-form" novalidate>
        ${isNew ? `<div class="form-row"><div class="field"><label>Staff</label><select name="user_id">${App.opts(staff.map((s) => [s.id, s.name]), rec.user_id, { placeholder: 'Choose…' })}</select></div>
          <div class="field"><label>Date</label><input type="date" name="work_date" value="${esc(rec.work_date)}"></div></div>` : ''}
        <div class="form-row"><div class="field"><label>Arrived</label><input type="time" name="in_time" value="${rec.in_at ? rec.in_at.slice(11, 16) : ''}"></div>
          <div class="field"><label>Left</label><input type="time" name="out_time" value="${rec.out_at ? rec.out_at.slice(11, 16) : ''}"></div></div>
        <div class="form-row"><div class="field"><label>Location</label><select name="location">${App.opts(App.cfg.locations || [], rec.location || '', { placeholder: 'Not set' })}</select></div>
          <div class="field"><label>Type of work</label><select name="work_type">${App.opts((App.cfg.duties || []).concat(['Other']), rec.work_type || '', { placeholder: 'Not set' })}</select></div></div>
        <div class="field"><label>Work done</label><textarea name="work_note" rows="2">${esc(rec.work_note || '')}</textarea></div>
        <div class="field"><label>Reason <span class="req">*</span></label><input name="note" placeholder="e.g. Phone was off, confirmed with school"><div class="help">Saved with the record and in the audit log.</div></div>
      </form>`, '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="ae-ok">Save</button>');
    $('#ae-ok', el).addEventListener('click', async (e) => {
      const form = $('#ae-form', el);
      const d = App.formData(form);
      if (!isNew) d.id = rec.id;
      try { await App.busy(e.currentTarget, () => api('attendance_edit', { data: d })); App.closeTop(); toast('Attendance saved'); done(); } catch (err) { App.showErrors(form, err.fields); App.fail(err); }
    });
  }

  /* ------------------------------------------------------------- tools */
  const COND = { good: ['Good', 'in'], fair: ['Fair', 'info'], faulty: ['Has issues', 'out'], repair: ['At repair', 'bad'], lost: ['Lost', 'bad'], retired: ['Retired', ''] };
  const condPill = (c) => `<span class="pill ${COND[c]?.[1] || ''}">${esc(COND[c]?.[0] || c)}</span>`;
  const REPAIR = { open: ['Issue reported', 'out'], at_repair: ['At repair', 'bad'], fixed: ['Fixed', 'in'], unfixable: ['Not fixable', 'bad'] };
  const repairPill = (s) => (s && REPAIR[s] ? `<span class="pill ${REPAIR[s][1]}">${REPAIR[s][0]}</span>` : '');
  const ACCESSORIES = ['Charger', 'Bag', 'Mouse', 'Power cable', 'Case', 'Manual'];
  const isComputer = (cat) => /laptop|desktop|computer|tablet|pc\b/i.test(cat || '');
  const toolThumb = (x) => `<div class="tool-thumb">${x.photo_id ? `<img src="file.php?id=${x.photo_id}&thumb=1" alt="" loading="lazy">` : `<i class="ti ti-${isComputer(x.category) ? 'device-laptop' : 'tools'}"></i>`}</div>`;
  const specLine = (x) => [[x.brand, x.model].filter(Boolean).join(' '), x.processor, x.ram && x.ram + ' RAM', x.storage].filter(Boolean).join(' · ');
  // What a laptop needs on record before it goes to staff (the server checks this too).
  const laptopMissing = (t) => {
    if (!t.laptop) return [];
    const need = [['brand', 'brand'], ['model', 'model'], ['serial_no', 'serial number'], ['ram', 'RAM'], ['storage', 'storage']].filter(([k]) => !String(t[k] || '').trim()).map(([, l]) => l);
    if (!(t.files || []).some((f) => /^image\//.test(f.mime))) need.push('a photo');
    return need;
  };

  App.route('tools', async (ctx) => {
    const staff = (await api('users_list')).items.filter((u) => u.active);
    const st = { q: '', holder: '', condition: '', category: '' };
    ctx.el.innerHTML = `
      <div class="page-head"><div><h1>Work tools</h1><p class="muted">Every laptop and tool, who holds it, its specs, condition and repairs.</p></div>
        <div class="actions"><a class="btn" id="tl-export"><i class="ti ti-download"></i>Export CSV</a><button class="btn primary" id="tl-add"><i class="ti ti-plus"></i>Add tool</button></div></div>
      <div id="tl-kpi"></div>
      <div class="filters" id="tl-filters"><input type="search" name="q" placeholder="Search name, brand, model, tag, serial…">
        <select name="category" id="tl-cat"><option value="">All categories</option></select>
        <select name="holder">${App.opts([['store', 'In store']].concat(staff.map((s) => [s.id, s.name])), '', { placeholder: 'Anyone' })}</select>
        <select name="condition">${App.opts([['issues', 'Has issues or at repair']].concat(Object.entries(COND).map(([k, [l]]) => [k, l])), '', { placeholder: 'Any condition' })}</select></div>
      <div id="tl-holders"></div>
      <div class="card" id="tl-list">${App.loading()}</div>`;
    let cats = [];
    const filters = $('#tl-filters', ctx.el);
    const load = async () => {
      const r = await api('tools_list', { query: st });
      cats = r.categories;
      const catSel = $('#tl-cat', ctx.el);
      catSel.innerHTML = `<option value="">All categories</option>${cats.map((c) => `<option value="${esc(c)}" ${c === st.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}`;
      $('#tl-export', ctx.el).href = App.apiUrl('tools_export', st);
      const t = r.totals;
      const issues = (+t.faulty || 0) + (+t.repair || 0);
      $('#tl-kpi', ctx.el).innerHTML = `<div class="grid g4" style="margin-bottom:14px">
        <div class="card kpi"><div class="kpi-icon tone-brand"><i class="ti ti-tools"></i></div><div class="label">Tools in use</div><div class="value">${+t.n || 0}</div><div class="sub">${+t.issued || 0} issued · ${(+t.n || 0) - (+t.issued || 0)} in store</div></div>
        <div class="card kpi"><div class="kpi-icon tone-info"><i class="ti ti-device-laptop"></i></div><div class="label">Laptops</div><div class="value">${+t.laptops || 0}</div><div class="sub">Not retired</div></div>
        <div class="card kpi click" id="tl-k-issues"><div class="kpi-icon ${issues ? 'tone-bad' : 'tone-in'}"><i class="ti ti-tool"></i></div><div class="label">Issues &amp; repairs</div><div class="value">${issues}</div><div class="sub">${+t.faulty || 0} with issues · ${+t.repair || 0} at repair${+t.lost ? ` · ${+t.lost} lost` : ''}</div></div>
        <div class="card kpi"><div class="kpi-icon tone-in"><i class="ti ti-cash"></i></div><div class="label">Total value</div><div class="value">${money(t.value, { short: true })}</div><div class="sub">Purchase value</div></div></div>`;
      $('#tl-k-issues', ctx.el).addEventListener('click', () => { st.condition = 'issues'; $('[name=condition]', filters).value = 'issues'; load().catch(App.fail); });
      $('#tl-holders', ctx.el).innerHTML = r.by_holder.length ? `<div class="card card-pad" style="margin-bottom:14px"><div class="label" style="margin-bottom:8px">Who holds what</div>
        <div class="chips">${r.by_holder.map((h) => `<button class="pill ${String(h.id) === String(st.holder) ? 'brand' : ''}" data-holder="${h.id}" style="cursor:pointer;border:0">
          <i class="ti ti-user"></i>${esc(h.name)} · ${+h.laptops ? `${+h.laptops} laptop${+h.laptops > 1 ? 's' : ''}` : ''}${+h.laptops && +h.n > +h.laptops ? ' + ' : ''}${+h.n > +h.laptops ? `${+h.n - +h.laptops} other` : ''}${+h.faulty ? ` · <span style="color:var(--bad)">${+h.faulty} with issues</span>` : ''}</button>`).join('')}</div></div>` : '';
      $$('[data-holder]', ctx.el).forEach((b) => b.addEventListener('click', () => {
        st.holder = String(st.holder) === b.dataset.holder ? '' : b.dataset.holder;
        $('[name=holder]', filters).value = st.holder;
        load().catch(App.fail);
      }));
      const box = $('#tl-list', ctx.el);
      if (!r.items.length) { box.innerHTML = App.empty('tools', 'No tools found', 'Add laptops, toolkits, testers and other equipment so you can track who holds them.'); return; }
      box.innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr><th style="width:52px"></th><th>Tool</th><th class="hide-sm">Specs</th><th class="hide-sm">Tag / serial</th><th>Condition</th><th>Held by</th><th class="r hide-sm">Value</th></tr></thead><tbody>
        ${r.items.map((x) => `<tr class="click" data-tool="${x.id}"><td>${toolThumb(x)}</td>
          <td><div style="font-weight:500">${esc(x.name)}</div><div class="faint small">${esc([x.category, [x.brand, x.model].filter(Boolean).join(' ')].filter(Boolean).join(' · '))}</div></td>
          <td class="hide-sm small">${esc([x.processor, x.ram && x.ram + ' RAM', x.storage].filter(Boolean).join(' · '))}</td>
          <td class="hide-sm num small">${esc(x.tag_code)}${x.serial_no ? `<div class="faint">${esc(x.serial_no)}</div>` : ''}</td>
          <td><div style="display:flex;gap:4px;flex-wrap:wrap">${condPill(x.condition)}${x.repair_status === 'open' && x.condition !== 'faulty' ? repairPill('open') : ''}</div></td>
          <td>${x.holder_name ? `${esc(x.holder_name)}<div class="faint small">since ${esc(fmtDate(x.issued_at, false))}</div>` : `<span class="faint">${x.condition === 'repair' ? 'With repairer' : 'In store'}</span>`}</td>
          <td class="r num hide-sm">${+x.value ? money(x.value, { short: true }) : ''}</td></tr>`).join('')}</tbody></table></div>`;
      $$('[data-tool]', box).forEach((row) => row.addEventListener('click', () => openTool(+row.dataset.tool, staff, () => load())));
    };
    filters.addEventListener('input', App.debounce((e) => { if (e.target.name) { st[e.target.name] = e.target.value; load().catch(App.fail); } }, 300));
    $('#tl-add', ctx.el).addEventListener('click', () => editTool(null, cats, () => load()));
    ctx.refresh = () => load().catch(() => {});
    await load();
  }, { title: 'Work tools', manager: true, live: true });

  const MOVE_ICON = { issue: ['tone-brand', 'arrow-up-right'], return: ['tone-in', 'arrow-down-left'], problem: ['tone-bad', 'alert-triangle'], repair: ['tone-bad', 'tool'], repaired: ['tone-in', 'circle-check'] };
  const moveText = (m) => ({
    issue: () => 'Issued to ' + esc(m.user_name),
    return: () => 'Returned by ' + esc(m.user_name || '—'),
    problem: () => 'Issue reported',
    repair: () => 'Sent for repair',
    repaired: () => 'Back from repair',
  }[m.action] || (() => 'Condition: ' + esc(COND[m.condition]?.[0] || m.condition)))();

  async function openTool(id, staff, done) {
    const mgmt = isManagement();
    const el = App.drawer('Tool', App.loading());
    const render = async () => {
      let t;
      try { t = (await api('tool_get', { query: { id } })).tool; } catch (e) { App.closeTop(); App.fail(e); return; }
      const open = t.repairs.find((r) => ['open', 'at_repair'].includes(r.status));
      const missing = laptopMissing(t);
      const kv = [['Category', t.category], ['Brand', t.brand], ['Model', t.model], ['Serial no.', t.serial_no], ['Tag', t.tag_code], ['Processor', t.processor],
        ['RAM', t.ram], ['Storage', t.storage], ['OS', t.os], ['Screen', t.screen], ['Accessories', t.accessories]].filter(([, v]) => v);
      const money2 = [['Value', +t.value ? money(t.value) : ''], ['Bought', t.purchase_date ? fmtDate(t.purchase_date) : ''], ['Supplier', t.supplier],
        ['Warranty until', t.warranty_until ? fmtDate(t.warranty_until) : ''], ['Issued', t.holder_name ? fmtDateTime(t.issued_at) : '']].filter(([, v]) => v);
      const repairCost = t.repairs.reduce((s, r) => s + (+r.cost || 0), 0);
      $('.drawer-head h2', el).textContent = t.name;
      $('.drawer-body', el).innerHTML = `
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">${condPill(t.condition)}${t.holder_name ? `<span class="pill brand"><i class="ti ti-user"></i>${esc(t.holder_name)}</span>` : `<span class="pill">${t.condition === 'repair' ? 'With repairer' : 'In store'}</span>`}</div>
        ${open ? `<div class="card card-pad" style="margin-bottom:12px;background:var(--${open.status === 'at_repair' ? 'bad' : 'out'}-soft);border:0">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:4px"><strong>${open.status === 'at_repair' ? 'At repair' : 'Issue reported'}</strong>${repairPill(open.status)}</div>
          <div style="white-space:pre-wrap">${esc(open.issue || '')}</div>
          <div class="faint small" style="margin-top:4px">Reported ${esc(fmtDateTime(open.reported_at))}${open.reported_by_name ? ' by ' + esc(open.reported_by_name) : ''}${open.holder_name ? ' · was with ' + esc(open.holder_name) : ''}</div>
          ${open.status === 'at_repair' ? `<div class="small" style="margin-top:6px">With <strong>${esc(open.repairer)}</strong>${open.repairer_phone ? ` · <a href="tel:${esc(open.repairer_phone)}">${esc(open.repairer_phone)}</a>` : ''} · sent ${esc(fmtDate(open.sent_at))}${open.expected_at ? ` · expected back ${esc(fmtDate(open.expected_at))}` : ''}</div>` : ''}</div>` : ''}
        ${mgmt && missing.length && !t.holder_id ? `<div class="card card-pad" style="margin-bottom:12px;background:var(--out-soft);border:0"><i class="ti ti-info-circle"></i> Before issuing this laptop, record its ${esc(missing.join(', '))}.</div>` : ''}
        <dl class="kv">${kv.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}${mgmt ? money2.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('') : ''}</dl>
        ${t.notes ? `<p style="white-space:pre-wrap;margin-top:8px">${esc(t.notes)}</p>` : ''}
        <div class="sec-title">Photos</div><div id="td-files">${App.gallery(t.files, { removable: mgmt })}</div>
        <div class="sec-title">Repairs &amp; issues${t.repairs.length ? ` <span class="faint small">· ${t.repairs.length}${mgmt && repairCost ? ' · ' + money(repairCost) + ' spent' : ''}</span>` : ''}</div>
        ${t.repairs.length ? `<ul class="list">${t.repairs.map((r) => `<li class="li" style="padding:8px 0;align-items:flex-start"><div class="li-icon ${['fixed'].includes(r.status) ? 'tone-in' : 'tone-bad'}"><i class="ti ti-tool"></i></div>
          <div class="main-col"><div class="t" style="white-space:normal">${esc(r.issue || 'No description')}</div>
          <div class="s" style="white-space:normal">${esc(fmtDate(r.reported_at, false))}${r.holder_name ? ' · with ' + esc(r.holder_name) : ''}${r.repairer ? ' · repairer ' + esc(r.repairer) : ''}${r.returned_at ? ' · back ' + esc(fmtDate(r.returned_at, false)) : ''}${mgmt && +r.cost ? ' · ' + money(r.cost) : ''}${r.resolution ? ' · ' + esc(r.resolution) : ''}</div></div>
          ${repairPill(r.status)}</li>`).join('')}</ul>` : '<p class="faint small">No issues reported.</p>'}
        <div class="sec-title">History</div>
        ${t.moves.length ? `<ul class="list">${t.moves.map((m) => { const [tone, icon] = MOVE_ICON[m.action] || ['tone-out', 'adjustments']; return `<li class="li" style="padding:8px 0"><div class="li-icon ${tone}"><i class="ti ti-${icon}"></i></div>
          <div class="main-col"><div class="t">${moveText(m)}</div>
          <div class="s" style="white-space:normal">${esc(fmtDateTime(m.created_at))}${m.by_name ? ' · by ' + esc(m.by_name) : ''}${m.items ? ' · with ' + esc(m.items) : ''}${m.note ? ' · ' + esc(m.note) : ''}</div></div>
          ${m.action === 'return' && m.condition ? condPill(m.condition) : ''}</li>`; }).join('')}</ul>` : '<p class="faint small">Not issued yet.</p>'}`;
      App.bindGallery($('#td-files', el));
      let foot = $('.drawer-foot', el);
      if (!foot) { foot = document.createElement('div'); foot.className = 'drawer-foot'; el.appendChild(foot); }
      const canIssue = !['lost', 'retired', 'repair'].includes(t.condition);
      foot.innerHTML = mgmt ? `${isAdmin() ? '<button class="btn danger" data-a="delete"><i class="ti ti-trash"></i></button>' : ''}<button class="btn ghost" data-a="edit"><i class="ti ti-edit"></i>Edit</button>
        ${!open ? '<button class="btn ghost" data-a="report"><i class="ti ti-alert-triangle"></i>Report issue</button>' : ''}
        ${!open || open.status === 'open' ? '<button class="btn" data-a="repair"><i class="ti ti-tool"></i>Send for repair</button>' : ''}
        ${open ? `<button class="btn" data-a="close"><i class="ti ti-circle-check"></i>${open.status === 'at_repair' ? 'Back from repair' : 'Close issue'}</button>` : ''}
        ${t.holder_id ? '<button class="btn" data-a="return"><i class="ti ti-arrow-down-left"></i>Return to store</button>' : ''}
        ${canIssue ? `<button class="btn primary" data-a="issue"><i class="ti ti-arrow-up-right"></i>${t.holder_id ? 'Reissue' : 'Issue to staff'}</button>` : ''}`
        : (!open ? '<button class="btn primary" data-a="report"><i class="ti ti-alert-triangle"></i>Report an issue</button>' : '<span class="faint small">Management has been told about this issue.</span>');
      $$('[data-a]', foot).forEach((b) => b.addEventListener('click', async () => {
        const a = b.dataset.a;
        const after = () => { render(); done && done(); };
        if (a === 'edit') editTool(t, [], after);
        else if (a === 'issue') issueTool(t, staff, after);
        else if (a === 'return') returnTool(t, after);
        else if (a === 'report') reportIssue(t, after);
        else if (a === 'repair') sendRepair(t, open, after);
        else if (a === 'close') closeRepair(t, open, after);
        else if (a === 'delete') {
          if (!(await App.confirm('Delete this tool?', 'Its history, repairs and photos will be permanently removed. To keep the record, mark it Retired instead.', { ok: 'Delete', danger: true }))) return;
          try { await api('tool_delete', { data: { id: t.id } }); App.closeAll(); toast('Tool deleted'); done && done(); } catch (e) { App.fail(e); }
        }
      }));
    };
    await render();
  }
  App.openTool = openTool;

  /** Tick boxes for the accessories a tool comes with, plus the usual ones. */
  const accessoryOpts = (t, name) => {
    const own = String(t.accessories || '').split(',').map((s) => s.trim()).filter(Boolean);
    const list = own.concat(ACCESSORIES.filter((a) => !own.some((o) => o.toLowerCase() === a.toLowerCase())));
    return `<div class="opts">${list.map((a) => `<label class="opt"><input type="checkbox" data-multi="1" name="${name}" value="${esc(a)}" ${own.includes(a) ? 'checked' : ''}><span>${esc(a)}</span></label>`).join('')}</div>`;
  };

  function issueTool(t, staff, done) {
    const missing = laptopMissing(t);
    if (missing.length) { toast(`Record this laptop's ${missing.join(', ')} before issuing it. Press Edit to add them.`, true); return; }
    const el = App.modal(`Issue ${esc(t.name)}`, `<form id="ti-form">
      ${specLine(t) || t.serial_no ? `<div class="card card-pad" style="margin-bottom:12px"><div style="font-weight:500">${esc(specLine(t) || t.name)}</div><div class="faint small">${esc([t.tag_code && 'Tag ' + t.tag_code, t.serial_no && 'S/N ' + t.serial_no].filter(Boolean).join(' · '))}</div></div>` : ''}
      <div class="field"><label>Give to</label><select name="user_id">${App.opts(staff.map((s) => [s.id, s.name]), t.holder_id || '', { placeholder: 'Choose staff…' })}</select></div>
      <div class="field"><div class="label">Handed over with</div>${accessoryOpts(t, 'items')}</div>
      <div class="field"><label>Note</label><input name="note" placeholder="e.g. For the Mayday installation this week"></div>
      <label class="check-row"><input type="checkbox" name="checked"><span>I checked it powers on and works, and the details above match the item.</span></label></form>`,
    '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="ti-ok">Issue</button>');
    $('#ti-ok', el).addEventListener('click', async (e) => {
      const d = App.formData($('#ti-form', el));
      if (!d.user_id) { toast('Choose a staff member.', true); return; }
      if (!d.checked) { toast('Check the item works before issuing it.', true); return; }
      try { await App.busy(e.currentTarget, () => api('tool_issue', { data: { id: t.id, ...d } })); App.closeTop(); toast('Tool issued'); done(); } catch (err) { App.fail(err); }
    });
  }

  function returnTool(t, done) {
    const el = App.modal(`Return ${esc(t.name)}`, `<form id="tr-form">
      <p class="muted" style="margin-bottom:12px">From ${esc(t.holder_name)}. Check it before taking it back.</p>
      <div class="field"><div class="label">Condition on return</div><div class="opts">${Object.entries(COND).filter(([k]) => !['retired', 'repair'].includes(k)).map(([k, [l]]) =>
        `<label class="opt"><input type="radio" name="condition" value="${k}" ${k === t.condition ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
      <div class="field"><div class="label">Returned with</div>${accessoryOpts(t, 'items')}</div>
      <div class="field"><label>Note</label><input name="note" placeholder="e.g. Charger missing"></div></form>`,
    '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="tr-ok">Return to store</button>');
    $('#tr-ok', el).addEventListener('click', async (e) => {
      try { await App.busy(e.currentTarget, () => api('tool_return', { data: { id: t.id, ...App.formData($('#tr-form', el)) } })); App.closeTop(); toast('Tool returned'); done(); } catch (err) { App.fail(err); }
    });
  }

  function reportIssue(t, done) {
    const el = App.modal(`Report an issue · ${esc(t.name)}`, `<form id="tq-form" novalidate>
      <div class="field"><label>What's wrong? <span class="req">*</span></label><textarea name="issue" rows="3" placeholder="e.g. Battery drains in 30 minutes; keyboard 'E' key not working"></textarea></div>
      <div class="field"><div class="label">Photos (optional)</div><div id="tq-up"></div></div></form>`,
    '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="tq-ok">Report</button>');
    const up = App.uploader($('#tq-up', el), { existing: t.files?.length || 0, label: 'Add photo' });
    $('#tq-ok', el).addEventListener('click', async (e) => {
      const form = $('#tq-form', el);
      try { await App.busy(e.currentTarget, () => api('tool_report_issue', { data: { id: t.id, ...App.formData(form) }, files: up.files() })); App.closeTop(); toast('Issue reported'); done(); } catch (err) { App.showErrors(form, err.fields); App.fail(err); }
    });
  }

  function sendRepair(t, open, done) {
    const el = App.modal(`Send ${esc(t.name)} for repair`, `<form id="tp-form" novalidate>
      ${t.holder_name ? `<p class="muted" style="margin-bottom:12px">It will be taken back from ${esc(t.holder_name)}.</p>` : ''}
      ${open ? `<div class="card card-pad" style="margin-bottom:12px"><div class="label">Reported issue</div><div style="white-space:pre-wrap">${esc(open.issue || '')}</div></div>` : ''}
      <div class="field"><label>${open ? 'Anything to add' : 'What\'s wrong? <span class="req">*</span>'}</label><textarea name="issue" rows="2"></textarea></div>
      <div class="form-row"><div class="field"><label>Repairer / shop <span class="req">*</span></label><input name="repairer" placeholder="e.g. Computer Village – Tunde"></div>
        <div class="field"><label>Repairer phone</label><input name="repairer_phone" type="tel"></div></div>
      <div class="form-row"><div class="field"><label>Date sent</label><input type="date" name="sent_at" value="${esc(App.cfg.today)}"></div>
        <div class="field"><label>Expected back</label><input type="date" name="expected_at"></div></div></form>`,
    '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="tp-ok">Send for repair</button>');
    $('#tp-ok', el).addEventListener('click', async (e) => {
      const form = $('#tp-form', el);
      try { await App.busy(e.currentTarget, () => api('tool_repair_send', { data: { id: t.id, ...App.formData(form) } })); App.closeTop(); toast('Marked as at repair'); done(); } catch (err) { App.showErrors(form, err.fields); App.fail(err); }
    });
  }

  function closeRepair(t, open, done) {
    const atRepair = open.status === 'at_repair';
    const el = App.modal(atRepair ? `${esc(t.name)} back from repair` : `Close issue · ${esc(t.name)}`, `<form id="tc-form" novalidate>
      <div class="field"><div class="label">Outcome</div><div class="opts"><label class="opt"><input type="radio" name="outcome" value="fixed" checked><span>Fixed</span></label>
        <label class="opt"><input type="radio" name="outcome" value="unfixable"><span>Could not be fixed</span></label></div></div>
      <div class="field"><div class="label">Condition now</div><div class="opts">${Object.entries(COND).filter(([k]) => k !== 'repair').map(([k, [l]]) =>
        `<label class="opt"><input type="radio" name="condition" value="${k}" ${k === 'good' ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
      <div class="field"><label>What was done</label><textarea name="resolution" rows="2" placeholder="e.g. Replaced battery and keyboard"></textarea></div>
      <div class="form-row"><div class="field"><label>${atRepair ? 'Date back' : 'Date closed'}</label><input type="date" name="returned_at" value="${esc(App.cfg.today)}"></div>
        <div class="field"><label>Repair cost (${esc(App.cfg.currency)})</label><input type="number" name="cost" min="0" step="0.01"></div></div>
      ${open.holder_name && !t.holder_id ? `<label class="check-row"><input type="checkbox" name="give_back" checked><span>Give it back to ${esc(open.holder_name)}</span></label>` : ''}</form>`,
    '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="tc-ok">Save</button>');
    const form = $('#tc-form', el);
    form.addEventListener('change', (e) => {
      if (e.target.name !== 'outcome') return;
      const c = e.target.value === 'fixed' ? 'good' : 'faulty';
      $$('[name=condition]', form).forEach((r) => { r.checked = r.value === c; });
    });
    $('#tc-ok', el).addEventListener('click', async (e) => {
      try { await App.busy(e.currentTarget, () => api('tool_repair_close', { data: { id: t.id, ...App.formData(form) } })); App.closeTop(); toast('Repair closed'); done(); } catch (err) { App.showErrors(form, err.fields); App.fail(err); }
    });
  }

  function editTool(t, cats, done) {
    const isNew = !t;
    t = t || { name: '', category: '', serial_no: '', tag_code: '', condition: 'good', value: '', purchase_date: '', notes: '' };
    const v = (k) => esc(t[k] || '');
    const el = App.modal(isNew ? 'Add tool' : `Edit ${esc(t.name)}`, `<form id="te-form" novalidate>
      <div class="form-row"><div class="field"><label>Name <span class="req">*</span></label><input name="name" value="${v('name')}" placeholder="e.g. HP ProBook 450 laptop" autofocus></div>
        <div class="field"><label>Category</label><input name="category" list="te-cats" value="${v('category')}" placeholder="e.g. Laptop, Toolkit, Tester">
          <datalist id="te-cats">${cats.concat(['Laptop', 'Desktop', 'Tablet', 'Toolkit', 'Drill', 'Tester / multimeter', 'Projector', 'Router / MiFi', 'Robotics kit']).filter((x, i, a) => a.indexOf(x) === i).map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div></div>
      <div class="form-row"><div class="field"><label>Brand</label><input name="brand" value="${v('brand')}" placeholder="e.g. HP, Dell, Lenovo"></div>
        <div class="field"><label>Model</label><input name="model" value="${v('model')}" placeholder="e.g. ProBook 450 G8"></div></div>
      <div class="form-row"><div class="field"><label>Tag / asset code</label><input name="tag_code" value="${v('tag_code')}" placeholder="e.g. DT-LAP-007"></div>
        <div class="field"><label>Serial number</label><input name="serial_no" value="${v('serial_no')}"></div></div>
      <div id="te-specs">
        <div class="form-row"><div class="field"><label>Processor</label><input name="processor" value="${v('processor')}" placeholder="e.g. Core i5 11th gen"></div>
          <div class="field"><label>RAM</label><input name="ram" list="te-ram" value="${v('ram')}" placeholder="e.g. 8GB"><datalist id="te-ram">${['4GB', '8GB', '12GB', '16GB', '32GB'].map((x) => `<option value="${x}">`).join('')}</datalist></div></div>
        <div class="form-row"><div class="field"><label>Storage</label><input name="storage" list="te-sto" value="${v('storage')}" placeholder="e.g. 256GB SSD"><datalist id="te-sto">${['128GB SSD', '256GB SSD', '512GB SSD', '1TB SSD', '500GB HDD', '1TB HDD'].map((x) => `<option value="${x}">`).join('')}</datalist></div>
          <div class="field"><label>Operating system</label><input name="os" list="te-os" value="${v('os')}" placeholder="e.g. Windows 11 Pro"><datalist id="te-os">${['Windows 10', 'Windows 11', 'Windows 11 Pro', 'macOS', 'ChromeOS', 'Ubuntu'].map((x) => `<option value="${x}">`).join('')}</datalist></div></div>
        <div class="form-row"><div class="field"><label>Screen size</label><input name="screen" value="${v('screen')}" placeholder="e.g. 15.6&quot;"></div>
          <div class="field"><label>Comes with</label><input name="accessories" value="${v('accessories')}" placeholder="e.g. Charger, Bag, Mouse"></div></div>
        <p class="faint small" style="margin:-4px 0 12px">Laptops need brand, model, serial number, RAM, storage and a photo before they can be issued.</p>
      </div>
      <div class="field"><div class="label">Condition</div><div class="opts">${Object.entries(COND).map(([k, [l]]) => `<label class="opt"><input type="radio" name="condition" value="${k}" ${k === t.condition ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
      <div class="form-row"><div class="field"><label>Value (${esc(App.cfg.currency)})</label><input type="number" name="value" min="0" step="0.01" value="${esc(+t.value || '')}"></div>
        <div class="field"><label>Purchase date</label><input type="date" name="purchase_date" value="${v('purchase_date')}"></div></div>
      <div class="form-row"><div class="field"><label>Supplier</label><input name="supplier" value="${v('supplier')}"></div>
        <div class="field"><label>Warranty until</label><input type="date" name="warranty_until" value="${v('warranty_until')}"></div></div>
      <div class="field"><label>Notes</label><textarea name="notes" rows="2">${esc(t.notes || '')}</textarea></div>
      <div class="field"><div class="label">Photos</div><div id="te-up"></div></div></form>`,
    `<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="te-ok">${isNew ? 'Add tool' : 'Save'}</button>`, { wide: true });
    const up = App.uploader($('#te-up', el), { existing: t.files?.length || 0, label: 'Add photo' });
    const specs = $('#te-specs', el);
    const cat = $('[name=category]', el);
    const syncSpecs = () => { specs.hidden = !isComputer(cat.value) && !['processor', 'ram', 'storage', 'os', 'screen'].some((k) => t[k]); };
    cat.addEventListener('input', syncSpecs);
    syncSpecs();
    $('#te-ok', el).addEventListener('click', async (e) => {
      const form = $('#te-form', el);
      const d = App.formData(form);
      if (!isNew) d.id = t.id;
      try { await App.busy(e.currentTarget, () => api('tool_save', { data: d, files: up.files() })); App.closeTop(); toast(isNew ? 'Tool added' : 'Tool saved'); done(); } catch (err) { App.showErrors(form, err.fields); App.fail(err); }
    });
  }

  /* ------------------------------------------------------------ profile */
  App.route('staff/:id', (ctx) => profileView(ctx, +ctx.params.id), { title: 'Staff profile', nav: 'staff', manager: true, live: true });
  App.route('profile', (ctx) => profileView(ctx, null), { title: 'Profile' });

  const PTABS = [['details', 'Details', 'id'], ['tools', 'Tools', 'tools'], ['attendance', 'Attendance', 'clock'], ['jobs', 'Jobs', 'clipboard-list'], ['reports', 'Reports', 'clipboard-text'], ['wallet', 'Wallet', 'wallet'], ['queries', 'Queries', 'alert-triangle'], ['lessons', 'Lessons', 'school'], ['stock', 'Stock counts', 'package']];

  async function profileView(ctx, id) {
    const admin = isAdmin();
    const self = !id || id === App.user.id;
    let tab = App.store.get('dt-ptab', 'details');
    const load = async () => {
      const p = await api('staff_profile', { query: { id: id || '' } });
      if (tab === 'wallet' && !p.wallet) tab = 'details';
      const u = p.user;
      const onLeave = !!u.leave_from && u.leave_from <= App.cfg.today && (!u.leave_to || u.leave_to >= App.cfg.today);
      const m = p.month;
      ctx.el.innerHTML = `
        <div class="card card-pad profile-head" style="margin-bottom:14px">
          ${admin || self ? `<label class="avatar-edit" title="Change photo">${App.avatar(u, 'xl')}<input type="file" accept="image/*" class="sr" id="pf-photo"><span><i class="ti ti-camera"></i></span></label>` : App.avatar(u, 'xl')}
          <div class="main-col" style="min-width:0;flex:1"><h1 style="margin-bottom:2px">${esc(u.name)}</h1>
            <div class="muted">${[u.job_title, u.role === 'admin' ? 'Administrator' : u.role !== 'staff' ? App.roleLabel(u.role) : '', u.location].filter(Boolean).map(esc).join(' · ') || 'Staff'}</div>
            <div class="small muted" style="margin-top:4px">${esc(u.email)}${u.phone ? ` · <a href="tel:${esc(u.phone)}">${esc(u.phone)}</a>` : ''}</div>
            ${u.duties.length ? `<div class="chips" style="margin-top:8px">${u.duties.map((d) => `<span class="pill brand">${esc(d)}</span>`).join('')}</div>` : ''}</div>
          <div class="actions">${(admin && !self) || managerEdits(u, self) ? '<button class="btn" id="pf-account"><i class="ti ti-key"></i>Account &amp; password</button>' : ''}${((admin && !self) || managerEdits(u, self)) && u.active
              ? (onLeave ? `<button class="btn" id="pf-leave" title="${esc(u.leave_note || 'Change or end the leave')}"><i class="ti ti-beach"></i>On leave${u.leave_to ? ' until ' + esc(fmtDate(u.leave_to, false)) : ''}</button>`
                : '<button class="btn" id="pf-leave"><i class="ti ti-beach"></i>Put on leave</button>') : ''}${admin && !self ? `<a class="btn" href="#/wallet/${u.id}"><i class="ti ti-wallet"></i>Wallet</a>` : ''}
            ${self ? '<button class="btn" id="pf-out"><i class="ti ti-logout"></i>Sign out</button>' : ''}${!u.active ? '<span class="pill">Inactive</span>' : ''}
            ${p.suspension ? `<a class="pill bad" href="#/queries/${p.suspension.id}">Suspended until ${esc(fmtDate(p.suspension.to, false))}</a>` : ''}</div>
        </div>
        ${self ? '<div id="pf-alerts"></div>' : ''}
        <div class="grid g4" style="margin-bottom:14px">
          <div class="card kpi"><div class="kpi-icon tone-brand"><i class="ti ti-calendar-check"></i></div><div class="label">Days present</div><div class="value">${m.days}</div><div class="sub">This month</div></div>
          <div class="card kpi"><div class="kpi-icon ${m.late ? 'tone-out' : 'tone-in'}"><i class="ti ti-clock-exclamation"></i></div><div class="label">Late days</div><div class="value">${m.late}</div><div class="sub">After ${esc(App.cfg.work_start)}</div></div>
          <div class="card kpi"><div class="kpi-icon tone-info"><i class="ti ti-hourglass"></i></div><div class="label">Avg hours / day</div><div class="value">${m.avg_hours}</div><div class="sub">${m.hours}h this month</div></div>
          ${p.wallet ? `<div class="card kpi"><div class="kpi-icon tone-in"><i class="ti ti-wallet"></i></div><div class="label">Wallet balance</div><div class="value">${money(p.wallet.balance)}</div><div class="sub">${p.tools.length} tool${p.tools.length === 1 ? '' : 's'} held</div></div>`
            : `<div class="card kpi"><div class="kpi-icon tone-brand"><i class="ti ti-tools"></i></div><div class="label">Tools held</div><div class="value">${p.tools.length}</div><div class="sub">Issued to them</div></div>`}
        </div>
        ${admin && !self && u.role !== 'admin' ? '<div id="pf-vis" style="margin-bottom:14px"></div>' : ''}
        <div class="seg scroll" id="pf-tabs" style="margin-bottom:12px">${PTABS.filter(([k]) => k !== 'wallet' || p.wallet).map(([k, l, i]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}"><i class="ti ti-${i}"></i> ${l}${k === 'queries' && p.queries.length ? ` <span class="pill ${p.queries.some((x) => ['open', 'replied'].includes(x.status)) ? 'bad' : ''}" style="padding:0 6px">${p.queries.length}</span>` : ''}</button>`).join('')}</div>
        <div id="pf-body"></div>`;
      const body = $('#pf-body', ctx.el);
      const draw = () => {
        $$('#pf-tabs button', ctx.el).forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
        body.innerHTML = tabHtml(tab, p, admin, self);
        bindTab(tab, body, p, admin, self, load);
      };
      $$('#pf-tabs button', ctx.el).forEach((b) => b.addEventListener('click', () => { tab = b.dataset.t; App.store.set('dt-ptab', tab); draw(); }));
      $('#pf-out', ctx.el)?.addEventListener('click', App.logout);
      App.renderAlertsCard?.($('#pf-alerts', ctx.el));
      if ($('#pf-vis', ctx.el)) App.renderStaffVisibility?.($('#pf-vis', ctx.el), u.id);
      $('#pf-account', ctx.el)?.addEventListener('click', async () => {
        const acct = (await api('users_list')).items.find((x) => x.id === u.id);
        App.editUser?.(acct, load);
      });
      $('#pf-leave', ctx.el)?.addEventListener('click', async () => {
        const acct = (await api('users_list')).items.find((x) => x.id === u.id);
        App.editUser?.(acct, load, { leave: true });
        setTimeout(() => document.getElementById('us-leave')?.scrollIntoView({ block: 'center' }), 50);
      });
      $('#pf-photo', ctx.el)?.addEventListener('change', async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        try { await api('staff_photo', { data: { id: u.id }, files: [await App.compressImage(f)] }); toast('Photo updated'); load(); } catch (err) { App.fail(err); }
      });
      draw();
    };
    ctx.refresh = null; // profile forms shouldn't redraw while someone is typing
    await load();
  }

  /** Tick-boxes for the schools a staff member works at (several allowed). */
  App.schoolsField = (selected = []) => {
    const list = App.cfg.locations.concat(selected.filter((s) => !App.cfg.locations.includes(s)));
    return `<div class="field"><div class="label">Schools / locations</div><div class="opts">${list.map((s) => `<label class="opt"><input type="checkbox" data-multi="1" name="schools" value="${esc(s)}" ${selected.includes(s) ? 'checked' : ''}>
      <span><i class="ti ti-check" style="font-size:14px"></i>${esc(s)}</span></label>`).join('')}</div><div class="help">Tick every school they work at. Add new schools under Clients.</div></div>`;
  };

  /** A manager may edit the work details of staff, supervisors and sub admins (never pay or bank details). */
  const managerEdits = (u, self) => !App.isAdmin() && !self && App.canManageAccounts() && ['staff', 'supervisor', 'subadmin'].includes(u.role);

  function tabHtml(tab, p, admin, self) {
    const u = p.user;
    const mgr = managerEdits(u, self);
    if (tab === 'details' && !admin && !self && !mgr) {
      // Sub admin looking at someone else: contact and work details, read only.
      const row = (label, val) => (val ? `<div style="margin-bottom:10px"><div class="muted small">${label}</div><div>${esc(val)}</div></div>` : '');
      return `<div class="card card-pad"><h3 style="margin-bottom:14px">Details</h3>
        ${row('Job title', u.job_title)}${row('Phone', u.phone)}${row('Schools', (u.schools || []).join(', '))}${row('Address', u.address)}
        ${row('Next of kin', [u.next_of_kin, u.next_of_kin_phone].filter(Boolean).join(' · '))}${row('Start date', u.start_date ? fmtDate(u.start_date, false) : '')}
        ${u.duties.length ? `<div class="muted small">Responsibilities</div><div class="chips" style="margin-top:4px">${u.duties.map((d) => `<span class="pill brand">${esc(d)}</span>`).join('')}</div>` : ''}
        <div class="help" style="margin-top:12px">Only the admin can change someone's account or details.</div></div>`;
    }
    if (tab === 'details') {
      const f = (name, label, val, attrs = '') => `<div class="field"><label for="pd-${name}">${label}</label><input id="pd-${name}" name="${name}" value="${esc(val || '')}" ${attrs}></div>`;
      return `<div class="grid g2">
        <form class="card card-pad" id="pd-form"><h3 style="margin-bottom:14px">Personal details</h3>
          ${admin || mgr ? `<div class="form-row">${f('job_title', 'Job title', u.job_title, 'placeholder="e.g. Field technician"')}
            <div class="field"><label for="pd-start">Start date</label><input type="date" id="pd-start" name="start_date" value="${esc(u.start_date || '')}"></div></div>` : ''}
          ${admin ? `<div class="field"><label for="pd-salary">Monthly salary (${esc(App.cfg.currency)})</label><input type="number" id="pd-salary" name="salary" min="0" step="0.01" value="${esc(+u.salary ? u.salary : '')}" style="max-width:220px">
              <div class="help">Payroll deducts attendance charges from this. See <a href="#/payroll">Payroll</a>.</div></div>` : ''}
          ${f('phone', 'Phone', u.phone, 'type="tel"')}
          ${App.schoolsField(u.schools)}
          ${f('address', 'Home address', u.address)}
          <div class="form-row">${f('next_of_kin', 'Next of kin', u.next_of_kin)}${f('next_of_kin_phone', 'Next of kin phone', u.next_of_kin_phone, 'type="tel"')}</div>
          ${mgr ? '' : `<div class="form-row">${f('bank_name', 'Bank', u.bank_name)}${f('bank_account', 'Account number', u.bank_account, 'inputmode="numeric"')}</div>`}
          ${admin || mgr ? `<div class="field"><div class="label">Responsibilities</div><div class="opts">${App.cfg.duties.map((d) => `<label class="opt"><input type="checkbox" data-multi="1" name="duties" value="${esc(d)}" ${u.duties.includes(d) ? 'checked' : ''}><span><i class="ti ti-check" style="font-size:14px"></i>${esc(d)}</span></label>`).join('')}</div>
            <div class="help">Pre-ticked on their daily report so they only see the questions for their kind of work.</div></div>` : u.duties.length ? '' : ''}
          <button class="btn primary" type="submit">Save details</button></form>
        ${self ? `<div class="stack"><form class="card card-pad" id="pw-form" novalidate><h3 style="margin-bottom:14px">Change password</h3>
          <div class="field"><label for="pw-c">Current password</label><input type="password" id="pw-c" name="current" autocomplete="current-password"></div>
          <div class="field"><label for="pw-n">New password</label><input type="password" id="pw-n" name="new" autocomplete="new-password" placeholder="At least 8 characters"></div>
          <div class="field"><label for="pw-n2">Repeat new password</label><input type="password" id="pw-n2" name="new2" autocomplete="new-password"></div>
          <button class="btn primary" type="submit">Change password</button></form>
          <div class="card card-pad"><h3 style="margin-bottom:10px">Appearance</h3><button class="btn" id="pf-theme"><i class="ti ti-moon"></i>Toggle dark mode</button></div></div>` : ''}
      </div>`;
    }
    if (tab === 'tools') {
      return `<div class="card"><div class="card-head"><h3>Tools held</h3>${isManagement() ? '<button class="btn sm primary" id="pt-issue"><i class="ti ti-arrow-up-right"></i>Issue a tool</button>' : ''}</div>
        ${p.tools.length ? `<ul class="list">${p.tools.map((t) => `<li class="li click" data-tool="${t.id}">${toolThumb(t)}
          <div class="main-col"><div class="t">${esc(t.name)}</div><div class="s">${[specLine(t), t.tag_code, t.serial_no].filter(Boolean).map(esc).join(' · ')} · since ${esc(fmtDate(t.issued_at, false))}</div></div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">${condPill(t.condition)}${t.repair_status === 'open' && t.condition !== 'faulty' ? repairPill('open') : ''}</div></li>`).join('')}</ul>`
          : App.empty('tools', 'No tools issued', isManagement() ? 'Issue tools from the store so you know who holds what.' : 'Tools your admin issues to you show up here. Tap one to report a problem with it.')}</div>`;
    }
    if (tab === 'attendance') {
      return `<div class="card card-pad" style="margin-bottom:14px"><h3 style="margin-bottom:10px">This month</h3><div id="pt-cal">${App.loading()}</div></div>
        <div class="card"><div class="card-head"><h3>Recent clock-ins</h3>${isManagement() ? `<a class="small" href="#/attendance">Attendance register</a>` : ''}</div>
        ${p.attendance.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Date</th><th>Arrived</th><th>Left</th><th class="r">Hours</th><th>Where</th></tr></thead><tbody>
          ${p.attendance.map((x) => `<tr><td class="num">${esc(fmtDate(x.work_date, false))}</td><td class="num">${esc(timeOf(x.in_at))} ${x.late ? '<span class="pill out">Late</span>' : ''}</td>
            <td class="num">${x.out_at ? esc(timeOf(x.out_at)) : '<span class="pill info">On site</span>'}</td><td class="r num">${hrs(x.minutes)}</td>
            <td class="small">${esc(x.location_label || (x.source === 'admin' ? 'Entered by admin' : ''))} ${flagPills(x.flags)}${visitTag(x)}</td></tr>`).join('')}</tbody></table></div>`
          : App.empty('clock-off', 'No clock-ins yet')}</div>`;
    }
    if (tab === 'jobs') {
      return `<div class="card"><div class="card-head"><h3>Job orders</h3><a class="small" href="#/jobs">All jobs</a></div>
        ${p.jobs.length ? `<ul class="list">${p.jobs.map((j) => `<li class="li" data-job="${j.id}"><div class="li-icon ${j.overdue ? 'tone-bad' : 'tone-brand'}"><i class="ti ti-clipboard-list"></i></div>
          <div class="main-col"><div class="t">${esc(j.title)}</div><div class="s">${esc(j.ref)} · ${esc(j.client_name)}${j.due_date ? ' · due ' + esc(fmtDate(j.due_date, false)) : ''}</div></div>${App.jobPill(j.status)}</li>`).join('')}</ul>`
          : App.empty('clipboard-list', 'No jobs assigned')}</div>`;
    }
    if (tab === 'reports') {
      return `<div class="card"><div class="card-head"><h3>Recent reports</h3><a class="small" href="#/reports">All reports</a></div>
        ${p.reports.length ? `<ul class="list">${p.reports.map((x) => `<li class="li" onclick="location.hash='#/reports/${x.id}'"><div class="li-icon tone-brand"><i class="ti ti-clipboard-text"></i></div>
          <div class="main-col"><div class="t">${esc(fmtDate(x.report_date))}</div><div class="s">${esc(x.location)} · ${esc(x.work_type)}</div></div>${App.finishedPill(x.finished)}</li>`).join('')}</ul>`
          : App.empty('clipboard', 'No reports yet')}</div>`;
    }
    if (tab === 'lessons') return `<div id="pl-box">${App.loading()}</div>`;
    if (tab === 'stock') return `<div id="ps-box">${App.loading()}</div>`;
    if (tab === 'queries') {
      const warnings = p.queries.filter((x) => x.status === 'warning').length;
      return `<div class="card"><div class="card-head"><h3>Queries${warnings ? ` <span class="pill bad">${warnings} warning${warnings === 1 ? '' : 's'}</span>` : ''}</h3>
        ${isManagement() && !self ? `<button class="btn sm primary" id="pq-new"><i class="ti ti-alert-triangle"></i>${App.canIssueQueries() ? 'Raise' : 'Propose'} a query</button>` : ''}</div>${App.queryList(p.queries)}</div>`;
    }
    const w = p.wallet;
    return `<div class="card card-pad"><div class="grid g3">
      <div><div class="muted small">Balance</div><div style="font-size:22px;font-weight:600" class="${w.balance < 0 ? 'bad' : ''}">${money(w.balance)}</div></div>
      <div><div class="muted small">Spent this month</div><div style="font-size:22px;font-weight:600">${money(w.spent_month)}</div></div>
      <div><div class="muted small">Awaiting review</div><div style="font-size:22px;font-weight:600">${w.pending || 0}</div></div></div>
      <a class="btn" style="margin-top:14px" href="#/${admin && !self ? 'wallet/' + p.user.id : 'wallet'}"><i class="ti ti-wallet"></i>Open wallet</a></div>`;
  }

  function bindTab(tab, body, p, admin, self, reload) {
    if (tab === 'details') {
      $('#pd-form', body)?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = App.formData(e.target);
        d.id = p.user.id;
        if ((admin || managerEdits(p.user, self)) && !d.duties) d.duties = [];
        try {
          const r = await App.busy(e.submitter, () => api('staff_profile_save', { data: d }));
          if (self) App.user = { ...App.user, phone: r.user.phone, location: r.user.location, schools: r.user.schools, duties: r.user.duties, job_title: r.user.job_title };
          toast('Details saved');
          reload();
        } catch (err) { App.showErrors(e.target, err.fields); App.fail(err); }
      });
      $('#pf-theme', body)?.addEventListener('click', App.toggleTheme);
      $('#pw-form', body)?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = App.formData(e.target);
        const errs = {};
        if (!d.current) errs.current = 'Enter your current password.';
        if ((d.new || '').length < 8) errs.new = 'Use at least 8 characters.';
        if (d.new !== d.new2) errs.new2 = 'The passwords don\'t match.';
        if (Object.keys(errs).length) { App.showErrors(e.target, errs); return; }
        try { await App.busy(e.submitter, () => api('password_change', { data: d })); e.target.reset(); App.showErrors(e.target, null); toast('Password changed'); } catch (err) { App.fail(err); }
      });
    }
    if (tab === 'tools') {
      $$('[data-tool]', body).forEach((li) => li.addEventListener('click', async () => {
        const staff = isManagement() ? (await api('users_list')).items.filter((u) => u.active) : [];
        openTool(+li.dataset.tool, staff, reload);
      }));
      $('#pt-issue', body)?.addEventListener('click', async () => {
        const store = (await api('tools_list', { query: { holder: 'store' } })).items.filter((t) => !['lost', 'retired'].includes(t.condition));
        if (!store.length) { toast('No tools in the store. Add one under Work tools.', true); return; }
        const el = App.modal(`Issue a tool to ${esc(p.user.name)}`, `<form id="pi-form">
          <div class="field"><label>Tool</label><select name="id">${App.opts(store.map((t) => [t.id, `${t.name}${t.tag_code ? ' · ' + t.tag_code : ''}`]), '', { placeholder: 'Choose…' })}</select></div>
          <div class="field"><label>Note</label><input name="note"></div></form>`, '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="pi-ok">Issue</button>');
        $('#pi-ok', el).addEventListener('click', async (e) => {
          const d = App.formData($('#pi-form', el));
          if (!d.id) { toast('Choose a tool.', true); return; }
          try { await App.busy(e.currentTarget, () => api('tool_issue', { data: { id: +d.id, user_id: p.user.id, note: d.note } })); App.closeTop(); toast('Tool issued'); reload(); } catch (err) { App.fail(err); }
        });
      });
    }
    if (tab === 'attendance') {
      api('attendance_report', { query: { from: App.cfg.today.slice(0, 8) + '01', to: App.cfg.today, user_id: p.user.id } })
        .then((r) => { const box = $('#pt-cal', body); if (box) box.innerHTML = calendarHtml(r.calendar); })
        .catch(() => { const box = $('#pt-cal', body); if (box) box.innerHTML = ''; });
    }
    if (tab === 'jobs') $$('[data-job]', body).forEach((li) => li.addEventListener('click', () => App.openJob(+li.dataset.job)));
    if (tab === 'lessons') App.lessonStats?.($('#pl-box', body), p.user.id);
    if (tab === 'stock') {
      // The stock counts they sent from the Handover step (inventory.js).
      const box = $('#ps-box', body);
      App.stockCounts?.(box, { userId: p.user.id }).catch((e) => { box.innerHTML = App.empty('alert-triangle', 'Couldn’t load the stock counts', e.message); });
    }
    if (tab === 'queries') {
      App.bindQueryList(body);
      $('#pq-new', body)?.addEventListener('click', () => App.queryForm({ user_id: p.user.id, name: p.user.name }));
    }
  }
})();
