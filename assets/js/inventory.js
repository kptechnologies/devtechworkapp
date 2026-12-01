/* DevTech Staff Portal — school stock: what was counted at each school in the report's Handover step or recorded by an admin, and every count before it */
(function () {
  'use strict';
  const { $, $$, esc, api, toast, fmtDate, fmtDateTime, isManagement } = App;

  const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
  const firstName = (n) => String(n || '').trim().split(/\s+/)[0];
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const todayPills = (s) => (s.today || []).map((w) => `<span class="pill brand"><i class="ti ti-calendar-event"></i>Today · ${esc(w)}</span>`).join('')
    + (s.posted ? '<span class="pill"><i class="ti ti-map-pin"></i>Posted here</span>' : '');

  /** "24 laptops · 58 components" from a count (laptops {total}, components or stock rows). */
  function countText(laptops, components) {
    const l = num(laptops?.total);
    return [l !== null ? plural(l, 'laptop') : '', plural(+components || 0, 'component')].filter(Boolean).join(' · ');
  }
  const total = (stock) => (stock || []).reduce((a, r) => a + (Number(r.count) || 0), 0);

  /**
   * What changed since the count before: a coloured line, as on the report. c.takeover: whoever made this count took
   * over the one before, so it's compared with what they found on arrival, not with that count.
   */
  function changesHtml(c, prev) {
    if (c.changes === null) return '<div class="ho-check info"><i class="ti ti-flag"></i><div>The first count at this school.</div></div>';
    const who = c.takeover ? `what ${esc(firstName(c.user_name))} found when taking over${prev ? ` from ${esc(prev.user_name)}` : ''}`
      : prev ? `${esc(prev.user_name)}’s count on ${esc(fmtDate(prev.report_date))}` : 'the count before';
    if (!c.changes.length) return `<div class="ho-check in"><i class="ti ti-circle-check"></i><div>Matches ${who}.</div></div>`;
    const fmt = (x) => `${esc(x.item)} ${esc(x.before)} → ${esc(x.now)}`;
    const down = c.changes.filter((x) => x.now < x.before);
    const up = c.changes.filter((x) => x.now > x.before);
    return `<div class="ho-check ${down.length ? 'bad' : 'info'}"><i class="ti ti-${down.length ? 'alert-triangle' : 'info-circle'}"></i><div>
      ${down.length ? `<b>Fewer than ${who}:</b> ${down.map(fmt).join(' · ')}` : ''}
      ${up.length ? `<div>${down.length ? 'More than before' : `<b>More than ${who}</b>`}: ${up.map(fmt).join(' · ')}</div>` : ''}</div></div>`;
  }
  /** One-line summary of the changes, for the history list. */
  function changesLine(c) {
    if (c.changes === null) return 'First count here';
    const than = c.takeover ? 'what was found at takeover' : 'the count before';
    if (!c.changes.length) return `Matches ${than}`;
    const down = c.changes.filter((x) => x.now < x.before).length;
    const up = c.changes.length - down;
    return [down ? `${down} fewer` : '', up ? `${up} more` : ''].filter(Boolean).join(' · ') + ` than ${than}`;
  }

  /* -------------------------------------------------------------- takeover */
  /** One takeover check of a count: who took over and when, whether it all matched, what was different, the note and photos. */
  function takeoverHtml(t) {
    const fmt = (x) => `${esc(x.item)} ${esc(x.before)} → ${esc(x.now)}`;
    const down = t.changes.filter((x) => x.now < x.before);
    const up = t.changes.filter((x) => x.now > x.before);
    const ok = t.status === 'confirmed';
    return `<div class="ho-check ${ok ? 'in' : down.length ? 'bad' : 'info'}"><i class="ti ti-${ok ? 'circle-check' : 'alert-triangle'}"></i><div>
      <b>${esc(t.user_name)}</b> took over on ${esc(fmtDateTime(t.at))} ${ok ? 'and confirmed everything was there.' : 'and found it different.'}
      ${down.length ? `<div><b>Fewer:</b> ${down.map(fmt).join(' · ')}</div>` : ''}${up.length ? `<div><b>More:</b> ${up.map(fmt).join(' · ')}</div>` : ''}
      ${t.note ? `<div class="sk-tk-note">“${esc(t.note)}”</div>` : ''}</div></div>${App.hoPhotosHtml(t.photos)}`;
  }
  /** Every takeover check of a count, under it. */
  const takeoversHtml = (c) => ((c.takeovers || []).length ? `<div class="sk-tk"><div class="sr-label"><i class="ti ti-arrows-exchange"></i>Taken over</div>
    ${c.takeovers.map(takeoverHtml).join('')}</div>` : '');
  /** On a count in a list: whether the next person confirmed it or found it different. */
  function takeoverPill(c) {
    const ts = c.takeovers || [];
    const names = (list) => list.map((t) => t.user_name).join(', ');
    const bad = ts.filter((t) => t.status === 'disputed');
    if (bad.length) return `<span class="pill bad" title="Found different at takeover by ${esc(names(bad))}"><i class="ti ti-arrows-exchange"></i>Disputed</span>`;
    return ts.length ? `<span class="pill in" title="Confirmed at takeover by ${esc(names(ts))}"><i class="ti ti-circle-check"></i>Confirmed</span>` : '';
  }
  /** Your own takeover check of a school's last count, in lists: still to do today, confirmed, or different. */
  const myCheckPill = (s) => (s.check_due ? '<span class="pill out" title="You’re going there today: check the stock when you arrive"><i class="ti ti-clipboard-check"></i>Check on arrival</span>'
    : s.checked === 'confirmed' ? '<span class="pill in"><i class="ti ti-circle-check"></i>You confirmed it</span>'
      : s.checked === 'disputed' ? '<span class="pill bad"><i class="ti ti-arrows-exchange"></i>You reported a difference</span>' : '');
  /** Counts come from reports and from admins' records, whose ids can match: key them by both. */
  const key = (c) => (c.source === 'admin' ? 'a' : 'r') + c.id;
  /** An admin's record (not a report's Handover step) says so, with why it was made. */
  const reasonPill = (c) => (c.source === 'admin'
    ? `<span class="pill info" title="Recorded by an admin, not counted in a report"><i class="ti ti-pencil"></i>${esc(c.reason_label || 'Admin record')}</span>` : '');
  const countDetail = (c) => (c.note ? `<div class="sk-note"><i class="ti ti-note"></i><div>${esc(c.note)}</div></div>` : '')
    + App.stockListHtml({ laptops_total: c.laptops.total, laptops_ok: c.laptops.ok, laptops_faulty: c.laptops.faulty, stock: c.stock })
    + App.hoPhotosHtml(c.photos);
  /** Under a count: its report (management, or whoever sent it), the school's history, and Delete for an admin's record. */
  function countActions(c, { schoolLink = false } = {}) {
    const links = [];
    if (c.source !== 'admin' && (isManagement() || c.user_id === App.user.id)) links.push(`<a class="btn sm" href="#/reports/${c.id}"><i class="ti ti-clipboard-text"></i>Open report</a>`);
    if (schoolLink && c.client_id) links.push(`<a class="btn sm" href="#/stock/${c.client_id}"><i class="ti ti-package"></i>${esc(c.school)} stock history</a>`);
    if (c.source === 'admin' && App.isAdmin()) links.push(`<button class="btn sm danger" data-del-record="${c.id}"><i class="ti ti-trash"></i>Delete record</button>`);
    return links.length ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${links.join('')}</div>` : '';
  }
  /** A past count opened in the history: what changed, what was left, the photos, the takeover checks of it, and its links. */
  const detailHtml = (c, prev) => `${changesHtml(c, prev)}${countDetail(c)}${takeoversHtml(c)}${countActions(c)}`;
  /** Delete buttons on admins' records under root. */
  function bindDeletes(root, done) {
    $$('[data-del-record]', root).forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      const ok = await App.confirm('Delete this stock record?', 'It comes off the school’s stock history, with its photos. Counts made after it keep what they were checked against.', { ok: 'Delete', danger: true });
      if (!ok) return;
      try { await api('stock_record_delete', { data: { id: +b.dataset.delRecord } }); toast('Stock record deleted'); done(); } catch (err) { App.fail(err); }
    }));
  }

  /** Schools | My stock reports (staff) or Stock reports (management), at the top of both stock pages. */
  const stockTabs = (on) => `<div class="seg" style="margin-bottom:12px">
    <button data-go="stock" class="${on === 'stock' ? 'on' : ''}"><i class="ti ti-building-community"></i> Schools</button>
    <button data-go="stock-counts" class="${on === 'stock-counts' ? 'on' : ''}"><i class="ti ti-history"></i> ${isManagement() ? 'Stock reports' : 'My stock reports'}</button></div>`;
  const bindTabs = (el) => $$('[data-go]', el).forEach((b) => b.addEventListener('click', () => App.go(b.dataset.go)));

  /* ----------------------------------------------------------- the list */
  App.route('stock', async (ctx) => {
    const st = { q: '' };
    const r = await api('stock_schools');
    ctx.el.innerHTML = `
      <div class="page-head"><div><h1>School stock</h1><p class="muted">${r.all
        ? 'The last laptop and component count at every school, from the Handover step of the daily report.'
        : 'What was left at your schools at the last count. Check it when you arrive, and count it again in your report before you leave.'}</p></div></div>
      ${stockTabs('stock')}
      ${r.all ? '<div class="filters"><input type="search" id="sk-q" placeholder="Search schools…"></div>' : ''}
      <div class="card" id="sk-list"></div>`;
    const draw = () => {
      const q = st.q.trim().toLowerCase();
      const items = r.items.filter((s) => !q || s.name.toLowerCase().includes(q));
      const box = $('#sk-list', ctx.el);
      if (!items.length) {
        box.innerHTML = App.empty('package', r.items.length ? 'No schools match' : 'No schools yet',
          r.items.length ? '' : 'Schools you\'re posted to, and the ones you\'re going to today, show up here.');
        return;
      }
      box.innerHTML = `<ul class="list">${items.map((s) => {
        const l = s.last;
        return `<li class="li" data-school="${s.id}"><div class="li-icon ${l?.short ? 'tone-bad' : l ? 'tone-brand' : ''}"><i class="ti ti-package${l?.short ? '-off' : ''}"></i></div>
          <div class="main-col"><div class="t">${esc(s.name)}</div>
            <div class="s">${l ? `${esc(countText(l.laptops, l.components))} · ${esc(firstName(l.user_name))}, ${esc(fmtDate(l.report_date, false))}` : 'No count yet'}</div>
            ${s.today.length || s.posted || s.checked ? `<div class="sk-pills">${myCheckPill(s)}${todayPills(s)}</div>` : ''}</div>
          ${l?.short ? `<span class="pill bad">${l.short} fewer</span>` : ''}<i class="ti ti-chevron-right faint"></i></li>`;
      }).join('')}</ul>`;
      $$('[data-school]', box).forEach((li) => li.addEventListener('click', () => App.go(`stock/${li.dataset.school}`)));
    };
    bindTabs(ctx.el);
    $('#sk-q', ctx.el)?.addEventListener('input', App.debounce((e) => { st.q = e.target.value; draw(); }, 200));
    ctx.refresh = async () => { try { Object.assign(r, await api('stock_schools')); draw(); } catch { /* keep what's shown */ } };
    draw();
  }, { title: 'School stock', live: true });

  App.route('stock/:id', async (ctx) => {
    await App.schoolStock(ctx.el, +ctx.params.id, { page: true });
  }, { title: 'School stock', nav: 'stock' });

  /* ------------------------------------------------------ one school */
  /** A school's stock: the latest count, a table of every item across the counts, and who counted when. Admins can record stock here. */
  App.schoolStock = async (box, clientId, { page = false } = {}) => {
    let limit = 40;
    const open = new Set();
    const load = async () => {
      const r = await api('stock_school', { query: { client_id: clientId, limit } });
      const counts = r.counts;
      const latest = counts[0];
      if (page) App.setTitle(r.school.name);
      const recordBtn = r.can_record ? `<button class="btn primary" data-record><i class="ti ti-pencil-plus"></i>Record stock</button>` : '';
      // Taking over: staff posted or going here are asked to check the last count when they arrive; anyone else who may, from the page head.
      const tk = r.takeover || {};
      const ask = !!(latest && tk.can && !tk.mine && (!isManagement() || r.today.length || r.posted));
      const tkBtn = page && latest && tk.can && !tk.mine && !ask ? '<button class="btn" data-takeover><i class="ti ti-clipboard-check"></i>Confirm takeover</button>' : '';
      const head = page ? `<div class="page-head"><div><a href="#/stock" class="small"><i class="ti ti-arrow-left"></i> School stock</a>
          <h1>${esc(r.school.name)}</h1>${r.today.length || r.posted ? `<div class="sk-pills">${todayPills(r)}</div>` : ''}</div>
          <div class="actions">${App.isAdmin() ? `<a class="btn" href="#/clients/${r.school.id}"><i class="ti ti-building-community"></i>School</a>` : ''}${tkBtn}${recordBtn}</div></div>`
        : (recordBtn && latest ? `<div style="display:flex;justify-content:flex-end;margin-bottom:12px">${recordBtn}</div>` : '');
      const record = () => App.recordStock({ school: r.school, latest, items: r.items, reasons: r.reasons }, () => load().catch(App.fail));
      if (!latest) {
        box.innerHTML = `${head}<div class="card">${App.empty('package', 'No stock count here yet', r.can_record
          ? 'Record a starting count, or wait for the first Handover count from a staff report on a lesson day.'
          : 'Counts come from the Handover step of the daily report on lesson days. The first one sent from this school shows up here.',
        r.can_record && !page ? `<button class="btn primary" data-record><i class="ti ti-pencil-plus"></i>Record a starting count</button>` : '')}</div>`;
        $$('[data-record]', box).forEach((b) => b.addEventListener('click', record));
        return;
      }
      const cols = counts.slice(0, 10);
      const rows = [['Laptops', (c) => num(c.laptops.total)], ['Faulty laptops', (c) => num(c.laptops.faulty)],
        ...r.items.map((item) => [item, (c) => {
          const k = item.trim().toLowerCase();
          const hits = c.stock.filter((x) => String(x.item || '').trim().toLowerCase() === k);
          return hits.length ? total(hits) : null;
        }])].filter(([, get]) => cols.some((c) => get(c) !== null));
      // Lower than the count before (the column to its right) is red; higher is blue.
      const cell = (get, i) => {
        const v = get(cols[i]);
        const before = i + 1 < counts.length ? get(counts[i + 1]) : null;
        const tone = v === null || before === null || v === before ? '' : v < before ? 'bad' : 'up';
        return `<td class="r num ${tone}" ${tone ? `title="${before} at the count before"` : ''}>${v === null ? '<span class="faint">—</span>' : esc(v)}</td>`;
      };
      const admin = latest.source === 'admin';
      const mine = tk.mine;
      const tkCard = mine ? `<div class="card sk-takeover ${mine.status === 'confirmed' ? 'in' : 'bad'}">
          <i class="ti ti-${mine.status === 'confirmed' ? 'circle-check' : 'alert-triangle'} sk-tk-icon"></i>
          <div class="main-col"><b>${mine.status === 'confirmed' ? 'You confirmed this takeover' : 'You reported a difference when you took over'}</b>
            <div class="small">${esc(fmtDateTime(mine.at))}. ${mine.status === 'confirmed' ? `Everything ${esc(firstName(latest.user_name))} ${admin ? 'recorded' : 'left'} was here.`
              : 'Your manager has been told, with your photo.'} Your own count before you leave is checked against what you found.</div>
            ${tk.lock?.locked || tk.lock?.open_until ? `<div style="margin-top:6px">${App.lockNote(tk.lock)}</div>` : ''}</div>
          ${tk.can ? '<button class="btn sm" data-takeover><i class="ti ti-pencil"></i>Change</button>' : App.lockButton(tk.lock, 'edit', 'btn sm')}</div>`
        : ask ? `<div class="card sk-takeover out"><i class="ti ti-clipboard-check sk-tk-icon"></i>
          <div class="main-col"><b>Taking over here?</b><div class="small">Before you start, check that what ${esc(latest.user_name)} ${admin ? 'recorded' : 'left'}
            on ${esc(fmtDate(latest.report_date))} is all here. Anything already missing then stays on that handover, not on you.</div></div>
          <button class="btn primary" data-takeover><i class="ti ti-clipboard-check"></i>Confirm takeover</button></div>` : '';
      box.innerHTML = `${head}${tkCard}
        <div class="grid g-main">
          <div class="stack">
            <div class="card"><div class="card-head"><h3><i class="ti ti-package"></i> Latest count</h3>
              ${admin ? reasonPill(latest) : isManagement() ? `<a class="small" href="#/reports/${latest.id}">Open report</a>` : ''}</div>
              <div class="card-pad"><p class="small" style="margin:0 0 8px"><b>${esc(latest.user_name)}</b> ${admin
                ? `recorded this (${esc(String(latest.reason_label).toLowerCase())})` : 'counted this'} on ${esc(fmtDate(latest.report_date))}.
                ${(r.today.length || r.posted) && !tk.can && !mine ? 'Check what you find against it, and say in your work note if anything is missing.' : ''}</p>
                ${changesHtml(latest, counts[1])}${countDetail(latest)}${takeoversHtml(latest)}${admin && App.isAdmin() ? countActions(latest) : ''}</div></div>
            <div class="card"><div class="card-head"><h3><i class="ti ti-table"></i> Count by count</h3><span class="faint small">Newest first${counts.length > cols.length ? ` · last ${cols.length}` : ''}</span></div>
              <div class="table-wrap sk-matrix"><table class="tbl"><thead><tr><th>Item</th>${cols.map((c) => `<th class="r" title="${esc(c.user_name)}, ${esc(fmtDate(c.report_date))}${c.source === 'admin' ? ` · ${esc(c.reason_label)} (admin record)` : ''}">
                ${esc(fmtDate(c.report_date, false))}<div class="faint small" style="font-weight:400">${c.source === 'admin' ? '<i class="ti ti-pencil"></i>' : ''}${esc(firstName(c.user_name))}</div></th>`).join('')}</tr></thead>
                <tbody>${rows.map(([label, get]) => `<tr><td>${esc(label)}</td>${cols.map((_, i) => cell(get, i)).join('')}</tr>`).join('')}</tbody></table></div>
              <p class="faint small card-pad" style="margin:0"><span class="sk-key bad"></span>fewer than the count before <span class="sk-key up"></span>more than the count before
                ${cols.some((c) => c.source === 'admin') ? ' · <i class="ti ti-pencil"></i> recorded by an admin' : ''}</p></div>
            <div class="card"><div class="card-head"><h3><i class="ti ti-history"></i> Every count</h3><span class="faint small">${plural(counts.length, 'count')}${r.more ? ' shown' : ''}</span></div>
              <ul class="list sk-hist">${counts.map((c, i) => `<li data-count="${key(c)}" class="${open.has(key(c)) ? 'open' : ''}">
                <div class="li"><div class="li-icon ${c.short ? 'tone-bad' : c.changes === null ? 'tone-brand' : c.changes.length ? 'tone-info' : 'tone-in'}"><i class="ti ti-${c.short ? 'package-off' : c.source === 'admin' ? 'pencil' : 'package'}"></i></div>
                  <div class="main-col"><div class="t">${esc(fmtDate(c.report_date))} · ${esc(c.user_name)} ${reasonPill(c)}</div>
                    <div class="s">${esc(countText(c.laptops, total(c.stock)))} · ${esc(changesLine(c))}</div></div>
                  ${takeoverPill(c)}${c.short ? `<span class="pill bad">${c.short} fewer</span>` : ''}<i class="ti ti-chevron-down faint sk-chev"></i></div>
                <div class="sk-detail">${open.has(key(c)) ? detailHtml(c, counts[i + 1]) : ''}</div></li>`).join('')}</ul>
              ${r.more ? '<div class="card-pad"><button class="btn sm" id="sk-more"><i class="ti ti-history"></i>Show older counts</button></div>' : ''}</div>
          </div>
          <div class="stack">
            <div class="card"><div class="card-head"><h3><i class="ti ti-users"></i> Who counts here</h3></div>
              <ul class="list">${r.counters.map((p) => `<li class="li" style="cursor:default"><div class="avatar sm">${esc(App.initials(p.name))}</div>
                <div class="main-col"><div class="t">${esc(p.name)}</div><div class="s">${plural(+p.n, 'count')} · last ${esc(fmtDate(p.last_date, false))}</div></div></li>`).join('')}</ul></div>
            <div class="card card-pad"><div style="font-weight:600;margin-bottom:8px"><i class="ti ti-map-pin"></i> Posted here</div>
              <div class="chips">${r.staff.length ? r.staff.map((s) => `<span class="chip-user"><span class="avatar xs">${esc(App.initials(s.name))}</span>${esc(s.name)}</span>`).join('')
                : '<span class="faint small">Nobody is posted here yet.</span>'}</div></div>
          </div>
        </div>`;
      App.bindGallery(box);
      const reload = () => load().catch(App.fail);
      $$('[data-record]', box).forEach((b) => b.addEventListener('click', record));
      $$('[data-takeover]', box).forEach((b) => b.addEventListener('click', () => App.takeoverStock({ school: r.school, count: latest, mine }, reload)));
      App.bindLock(box, tk.lock || {}, reload);
      bindDeletes(box, reload);
      // Tap a count to see what was left that day and its photos.
      $$('[data-count] > .li', box).forEach((row) => row.addEventListener('click', () => {
        const li = row.parentElement;
        const k = li.dataset.count;
        const i = counts.findIndex((c) => key(c) === k);
        if (open.has(k)) open.delete(k); else open.add(k);
        li.classList.toggle('open', open.has(k));
        const detail = $('.sk-detail', li);
        detail.innerHTML = open.has(k) ? detailHtml(counts[i], counts[i + 1]) : '';
        App.bindGallery(detail);
        bindDeletes(detail, reload);
      }));
      $('#sk-more', box)?.addEventListener('click', async (e) => {
        limit += 60;
        await App.busy(e.currentTarget, () => load().catch(App.fail));
      });
    };
    await load();
  };

  /* ------------------------------------------------- record stock (admin) */
  /**
   * Admin: record the stock at a school without a report: a starting count, items delivered or collected, a check or a
   * correction. The numbers start from the last count, so only what's different needs changing, and each item shows the
   * change from the last count as you type. It becomes the count the next staff report there is checked against.
   */
  App.recordStock = ({ school, latest = null, items = [], reasons = {} }, done) => {
    const lastOf = (name) => {
      if (!latest) return null;
      const k = name.trim().toLowerCase();
      const hits = latest.stock.filter((x) => String(x.item || '').trim().toLowerCase() === k);
      return hits.length ? total(hits) : null;
    };
    const lap = latest?.laptops || {};
    const itemRow = (name, lastN) => `<div class="rs-row" data-last="${lastN ?? ''}">
      <div class="rs-name">${name === null ? '<input class="rs-item" placeholder="Item name" aria-label="Item name">'
        : `<div>${esc(name)}</div><input type="hidden" class="rs-item" value="${esc(name)}">`}
        <div class="faint small">${lastN !== null ? `Last count ${esc(lastN)}` : latest && name !== null ? 'Not at the last count' : ''}</div></div>
      <input class="rs-count" inputmode="numeric" value="${lastN ?? ''}" placeholder="none" aria-label="${esc(name || 'Item')}: how many now">
      <span class="rs-diff"></span></div>`;
    const lapField = (n, label, v) => `<label><span>${label}</span><input name="${n}" inputmode="numeric" value="${esc(v ?? '')}"></label>`;
    const el = App.modal(`Record stock at ${esc(school.name)}`, `<form id="rs-form" novalidate>
      <p class="muted small" style="margin:0 0 12px">${latest
        ? `The numbers start from ${esc(latest.user_name)}’s ${latest.source === 'admin' ? 'record' : 'count'} on ${esc(fmtDate(latest.report_date))}. Change only what’s different: add what you delivered, take off what you collected.`
        : 'There’s no count here yet, so this is the starting count the next staff report here is checked against.'}</p>
      <div class="form-row">
        <div class="field"><label for="rs-date">Date <span class="req">*</span></label><input type="date" id="rs-date" name="date" value="${esc(App.cfg.today)}" max="${esc(App.cfg.today)}"></div>
        <div class="field"><label for="rs-reason">What is this? <span class="req">*</span></label>
          <select id="rs-reason" name="reason">${App.opts(Object.entries(reasons), latest ? 'delivered' : 'start')}</select></div>
      </div>
      <div class="field"><div class="label">Laptops at the school</div>
        <div class="rs-laptops">${lapField('laptops_total', 'Total', lap.total)}${lapField('laptops_ok', 'Working', lap.ok)}${lapField('laptops_faulty', 'Faulty', lap.faulty)}</div></div>
      <div class="field" data-field="stock"><div class="label">Components at the school</div>
        <div class="rs-items" id="rs-items">${items.map((n) => itemRow(n, lastOf(n))).join('')}</div>
        <button type="button" class="btn sm ghost" id="rs-add"><i class="ti ti-plus"></i>Add another item</button>
        <div class="help">The full number at the school after this, not just what changed. Leave an item blank if there are none there.</div></div>
      <div class="field"><label for="rs-note">Note</label><textarea id="rs-note" name="note" rows="2" maxlength="1000" placeholder="e.g. Delivered 5 robot car kits for the new term"></textarea></div>
      <div class="field"><div class="label">Photos <span class="faint">(optional)</span></div><div id="rs-up"></div></div>
    </form>`, '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="rs-ok"><i class="ti ti-device-floppy"></i>Save</button>', { wide: true });
    const up = App.uploader($('#rs-up', el), { label: 'Add photos', accept: 'image/*', help: 'Photos of what you delivered, collected or counted' });
    const list = $('#rs-items', el);
    // The change from the last count, as you type: blue for more, red for fewer.
    const diff = (row) => {
      const v = $('.rs-count', row).value.trim();
      const last = row.dataset.last === '' ? null : Number(row.dataset.last);
      const d = $('.rs-diff', row);
      const now = v === '' ? (last === null ? null : 0) : Number(v);
      if (now === null || Number.isNaN(now) || !latest) { d.textContent = ''; d.className = 'rs-diff'; return; }
      const ch = now - (last ?? 0);
      d.textContent = ch === 0 ? '' : ch > 0 ? `+${ch}` : `−${-ch}`;
      d.className = `rs-diff ${ch > 0 ? 'up' : ch < 0 ? 'bad' : ''}`;
    };
    $$('.rs-row', list).forEach(diff);
    list.addEventListener('input', (e) => { const row = e.target.closest('.rs-row'); if (row) diff(row); });
    $('#rs-add', el).addEventListener('click', () => {
      list.insertAdjacentHTML('beforeend', itemRow(null, null));
      $('.rs-row:last-child .rs-item', list).focus();
    });
    $('#rs-ok', el).addEventListener('click', async (e) => {
      const form = $('#rs-form', el);
      const d = App.formData(form);
      d.client_id = school.id;
      d.stock = $$('.rs-row', list).map((row) => ({ item: $('.rs-item', row).value.trim(), count: $('.rs-count', row).value.trim() }));
      try {
        await App.busy(e.currentTarget, () => api('stock_record_save', { data: d, files: up.files() }));
        App.closeTop();
        toast('Stock recorded');
        done && done();
      } catch (err) { App.showErrors(form, err.fields); App.fail(err); }
    });
  };

  /* --------------------------------------------- take over a school's stock */
  /**
   * Check the last count at a school against what's there on arrival. The numbers start from that count, so only what's
   * different needs changing; each item shows the difference as you type. All the same: tick to confirm. Anything
   * different: a photo of what you found (and a note) goes to your manager. mine: your check so far, to change it.
   * Also used from the Handover step of the report (reports.js).
   */
  App.takeoverStock = ({ school, count, mine = null }, done) => {
    const who = `${esc(count.user_name)}’s ${count.source === 'admin' ? 'record' : 'count'} on ${esc(fmtDate(count.report_date))}`;
    // The items on the count, added up by name, in its order.
    const items = [];
    (count.stock || []).forEach((x) => {
      const name = String(x.item || '').trim();
      if (!name) return;
      const it = items.find((i) => i.k === name.toLowerCase());
      if (it) it.n += Number(x.count) || 0; else items.push({ k: name.toLowerCase(), name, n: Number(x.count) || 0 });
    });
    const foundOf = (k) => {
      const hits = (mine?.stock || []).filter((x) => String(x.item || '').trim().toLowerCase() === k);
      return hits.length ? total(hits) : null;
    };
    const lap = count.laptops || {};
    const had = mine?.laptops || {};
    const hasLaptops = num(lap.total) !== null;
    const itemRow = (it) => `<div class="rs-row" data-last="${it.n}"><div class="rs-name"><div>${esc(it.name)}</div>
        <input type="hidden" class="rs-item" value="${esc(it.name)}"><div class="faint small">Counted ${esc(it.n)}</div></div>
      <input class="rs-count" inputmode="numeric" value="${foundOf(it.k) ?? it.n}" aria-label="${esc(it.name)}: how many are here"><span class="rs-diff"></span></div>`;
    const lapField = (n, label, counted, v) => `<label><span>${label}${num(counted) !== null ? ` <span class="faint">(counted ${esc(counted)})</span>` : ''}</span>
      <input name="${n}" inputmode="numeric" value="${esc(v ?? counted ?? '')}"></label>`;
    const el = App.modal(`Take over at ${esc(school.name)}`, `<form id="tk-form" novalidate>
      <p class="muted small" style="margin:0 0 12px">Count what’s here now and check it against ${who}. The numbers start from that count:
        change any that are different, and put 0 for anything that isn’t here.</p>
      ${hasLaptops ? `<div class="field"><div class="label">Laptops</div><div class="rs-laptops">${lapField('laptops_total', 'Total', lap.total, mine ? had.total : null)}${
        lapField('laptops_ok', 'Working', lap.ok, mine ? had.ok : null)}${lapField('laptops_faulty', 'Faulty', lap.faulty, mine ? had.faulty : null)}</div></div>` : ''}
      ${items.length ? `<div class="field" data-field="stock"><div class="label">Components</div><div class="rs-items" id="tk-items">${items.map(itemRow).join('')}</div></div>` : ''}
      <div id="tk-sum"></div>
      <div class="field" id="tk-ok"><label class="check-row"><input type="checkbox" name="checked"><span>I counted everything here and it matches ${who}.</span></label></div>
      <div class="field"><label for="tk-note">Note</label><textarea id="tk-note" name="note" rows="2" maxlength="1000"
        placeholder="e.g. 2 servo motors missing; the teacher says they’re in the staff room">${esc(mine?.note || '')}</textarea></div>
      <div class="field" data-field="files"><div class="label" id="tk-ph"></div>
        ${mine?.photos?.length ? `<div class="faint small" style="margin-bottom:6px">Already sent:</div>${App.hoPhotosHtml(mine.photos)}` : ''}<div id="tk-up"></div></div>
    </form>`, '<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="tk-save"></button>', { wide: true });
    const up = App.uploader($('#tk-up', el), { label: 'Take photo', accept: 'image/*', capture: true, existing: mine?.photos?.length || 0,
      help: 'What you found: lay the components out so they can be seen' });
    App.bindGallery(el);
    const rows = () => $$('.rs-row', el);
    const value = (input) => (input.value.trim() === '' ? null : Number(input.value.trim()));
    // Differences from the count, as you type: blue for more, red for fewer. The summary, the tick and the photo follow.
    const update = () => {
      let down = 0;
      let upN = 0;
      rows().forEach((row) => {
        const now = value($('.rs-count', row));
        const ch = now === null || Number.isNaN(now) ? 0 : now - Number(row.dataset.last);
        const d = $('.rs-diff', row);
        d.textContent = ch === 0 ? '' : ch > 0 ? `+${ch}` : `−${-ch}`;
        d.className = `rs-diff ${ch > 0 ? 'up' : ch < 0 ? 'bad' : ''}`;
        if (ch < 0) down++; else if (ch > 0) upN++;
      });
      if (hasLaptops) {
        const now = value($('[name="laptops_total"]', el));
        if (now !== null && !Number.isNaN(now) && now !== Number(lap.total)) { if (now < Number(lap.total)) down++; else upN++; }
      }
      const same = !down && !upN;
      $('#tk-sum', el).innerHTML = same ? `<div class="ho-check in"><i class="ti ti-circle-check"></i><div>Everything matches ${who}.</div></div>`
        : `<div class="ho-check ${down ? 'bad' : 'info'}"><i class="ti ti-alert-triangle"></i><div><b>${[down ? `${plural(down, 'item')} fewer` : '', upN ? `${plural(upN, 'item')} more` : ''].filter(Boolean).join(', ')}</b>
          than ${who}. Take a photo of what you found, and say what you know in the note. Your manager and ${esc(firstName(count.user_name))} will be told.</div></div>`;
      $('#tk-ok', el).hidden = !same;
      $('#tk-ph', el).innerHTML = same ? 'Photos <span class="faint">(optional)</span>' : 'Photo of what you found <span class="req">*</span>';
      $('#tk-save', el).innerHTML = same ? '<i class="ti ti-clipboard-check"></i>Confirm takeover' : '<i class="ti ti-send"></i>Report the difference';
    };
    $('#tk-form', el).addEventListener('input', update);
    update();
    $('#tk-save', el).addEventListener('click', async (e) => {
      const form = $('#tk-form', el);
      const d = App.formData(form);
      Object.assign(d, { count_src: count.source || 'report', count_id: count.id });
      d.stock = rows().map((row) => ({ item: $('.rs-item', row).value, count: $('.rs-count', row).value.trim() }));
      try {
        const res = await App.busy(e.currentTarget, () => api('stock_takeover_save', { data: d, files: up.files() }));
        App.closeTop();
        toast(res.status === 'confirmed' ? 'Takeover confirmed' : 'Difference reported to your manager');
        done && done(res);
      } catch (err) { App.showErrors(form, err.fields); App.fail(err); }
    });
  };

  /* ------------------------------------------- stock reports: count by count */
  App.route('stock-counts', async (ctx) => {
    const mgr = isManagement();
    App.setTitle(mgr ? 'Stock reports' : 'My stock reports');
    ctx.el.innerHTML = `
      <div class="page-head"><div><h1>${mgr ? 'Stock reports' : 'My stock reports'}</h1><p class="muted">${mgr
        ? 'Every stock count, newest first: the ones staff send from the Handover step and the ones admins record. Who counted, where, what was left and what changed since the count before.'
        : 'Every stock count you have sent from the Handover step of your report: what you left at each school, your photos, and what changed since the count before.'}</p></div></div>
      ${stockTabs('stock-counts')}<div id="sc-box">${App.loading()}</div>`;
    bindTabs(ctx.el);
    const view = await App.stockCounts($('#sc-box', ctx.el));
    ctx.refresh = view.refresh;
  }, { title: 'Stock reports', nav: 'stock', live: true });

  /**
   * Stock counts one by one, with filters, totals and who counted where. Staff see the counts they sent; management
   * sees everyone's. userId: only that person's counts (their profile's Stock tab). Returns { refresh }.
   */
  App.stockCounts = async (box, { userId = null } = {}) => {
    const mgr = isManagement();
    const st = { user_id: userId || '', school: '', from: '', to: '', short: '', disputed: '', limit: 50 };
    const open = new Set();
    const filtered = () => !!((st.user_id && !userId) || st.school || st.from || st.to || st.short || st.disputed);
    let r = null;
    const fetchCounts = () => api('stock_counts', { query: { ...st, user_id: st.user_id || '' } });

    const rowHtml = (c, showWho) => `<li data-count="${key(c)}" class="${open.has(key(c)) ? 'open' : ''}">
      <div class="li"><div class="li-icon ${c.short ? 'tone-bad' : c.changes === null ? 'tone-brand' : c.changes.length ? 'tone-info' : 'tone-in'}"><i class="ti ti-${c.short ? 'package-off' : c.source === 'admin' ? 'pencil' : 'package'}"></i></div>
        <div class="main-col"><div class="t">${esc(c.school)} · ${esc(fmtDate(c.report_date))} ${reasonPill(c)}</div>
          <div class="s">${showWho ? `<b>${esc(c.user_name)}</b> · ` : ''}${esc(countText(c.laptops, total(c.stock)))} · ${esc(changesLine(c))}</div></div>
        ${takeoverPill(c)}${c.short ? `<span class="pill bad">${c.short} fewer</span>` : ''}<i class="ti ti-chevron-down faint sk-chev"></i></div>
      <div class="sk-detail">${open.has(key(c)) ? countHtml(c) : ''}</div></li>`;
    const countHtml = (c) => `${changesHtml(c, c.against ? { user_name: c.against.by, report_date: c.against.date } : null)}${countDetail(c)}
      ${takeoversHtml(c)}${countActions(c, { schoolLink: true })}`;

    const kpi = (icon, tone, label, value, sub) => `<div class="card kpi"><div class="kpi-icon ${tone}"><i class="ti ti-${icon}"></i></div>
      <div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;

    const drawBody = () => {
      const t = r.totals;
      const body = $('#sc-body', box);
      if (!t.counts) {
        body.innerHTML = `<div class="card">${filtered() ? App.empty('filter-off', 'No counts match', 'Try other dates or clear the filters.')
          : App.empty('package', userId || !mgr ? 'No stock counts yet' : 'No stock counts from staff yet',
            'Counts come from the Handover step of the daily report on lesson days. Each one shows up here when the report is sent.')}</div>`;
        return;
      }
      const showWho = mgr && !st.user_id;
      body.innerHTML = `
        <div class="grid g4" style="margin-bottom:14px">
          ${kpi('package', 'tone-brand', 'Counts', t.counts, t.last_date ? `Last ${esc(fmtDate(t.last_date, false))}` : '')}
          ${kpi('building-community', 'tone-info', 'Schools', t.schools, 'Counted at')}
          ${showWho ? kpi('users', 'tone-in', 'Staff counting', t.staff, 'Sent a count') : kpi('calendar-check', 'tone-in', 'Last count', t.last_date ? esc(fmtDate(t.last_date, false)) : '—', '')}
          ${kpi('package-off', t.short ? 'tone-bad' : 'tone-in', 'Fewer than before', t.short, `${t.short === 1 ? 'count' : 'counts'} with items missing${
            t.disputed ? ` · <span class="bad">${t.disputed} disputed at takeover</span>` : ''}`)}
        </div>
        <div class="grid g-main">
          <div class="card"><div class="card-head"><h3><i class="ti ti-history"></i> ${showWho ? 'Every count' : userId || !mgr ? 'Counts sent' : 'Their counts'}</h3>
              <span class="faint small">Newest first · ${plural(r.items.length, 'count')}${r.more ? ' shown' : ''}</span></div>
            <ul class="list sk-hist">${r.items.map((c) => rowHtml(c, showWho)).join('')}</ul>
            ${r.more ? '<div class="card-pad"><button class="btn sm" id="sc-more"><i class="ti ti-history"></i>Show older counts</button></div>' : ''}</div>
          <div class="stack">
            ${showWho && r.by_staff.length ? `<div class="card"><div class="card-head"><h3><i class="ti ti-users"></i> By staff</h3><span class="faint small">Tap to see their counts</span></div>
              <ul class="list">${r.by_staff.map((p) => `<li class="li" data-staff="${p.id}" style="${+p.active ? '' : 'opacity:.55'}"><div class="avatar sm">${esc(App.initials(p.name))}</div>
                <div class="main-col"><div class="t">${esc(p.name)}</div><div class="s">${plural(+p.n, 'count')} · ${plural(+p.schools, 'school')} · last ${esc(fmtDate(p.last_date, false))}</div></div>
                ${+p.disputed ? `<span class="pill bad" title="Counts the next person found different when they took over">${p.disputed} disputed</span>` : ''}
                ${+p.short ? `<span class="pill bad" title="Counts with items fewer than the count before">${p.short} short</span>` : ''}</li>`).join('')}</ul></div>` : ''}
            <div class="card"><div class="card-head"><h3><i class="ti ti-building-community"></i> By school</h3>${st.school ? '' : '<span class="faint small">Tap to filter</span>'}</div>
              <ul class="list">${r.by_school.map((s) => `<li class="li" data-filter-school="${esc(s.school)}"><div class="li-icon ${+s.short ? 'tone-bad' : 'tone-brand'}"><i class="ti ti-school"></i></div>
                <div class="main-col"><div class="t">${esc(s.school)}</div><div class="s">${plural(+s.n, 'count')} · last ${esc(fmtDate(s.last_date, false))}</div></div>
                ${+s.short ? `<span class="pill bad">${s.short} short</span>` : ''}</li>`).join('')}</ul></div>
          </div>
        </div>`;
      // Tap a count to see what was left that day, what changed and the photos.
      const reload = () => load().catch(App.fail);
      $$('[data-count] > .li', body).forEach((row) => row.addEventListener('click', () => {
        const li = row.parentElement;
        const k = li.dataset.count;
        if (open.has(k)) open.delete(k); else open.add(k);
        li.classList.toggle('open', open.has(k));
        const detail = $('.sk-detail', li);
        detail.innerHTML = open.has(k) ? countHtml(r.items.find((c) => key(c) === k)) : '';
        App.bindGallery(detail);
        bindDeletes(detail, reload);
      }));
      $$('.sk-detail', body).forEach((d) => d.innerHTML && App.bindGallery(d));
      bindDeletes(body, reload);
      $$('[data-staff]', body).forEach((li) => li.addEventListener('click', () => setFilter('user_id', li.dataset.staff)));
      $$('[data-filter-school]', body).forEach((li) => li.addEventListener('click', () => setFilter('school', li.dataset.filterSchool)));
      $('#sc-more', body)?.addEventListener('click', async (e) => {
        st.limit += 100;
        await App.busy(e.currentTarget, () => load().catch(App.fail));
      });
    };

    const drawFilters = () => {
      const o = r.options;
      const f = $('#sc-filters', box);
      f.innerHTML = `${mgr && !userId ? `<select name="user_id" aria-label="Staff">${App.opts(o.staff, st.user_id, { placeholder: 'All staff' })}</select>` : ''}
        <select name="school" aria-label="School">${App.opts(o.schools.includes(st.school) || !st.school ? o.schools : [...o.schools, st.school], st.school, { placeholder: 'All schools' })}</select>
        <input type="date" name="from" value="${esc(st.from)}" aria-label="From date"><input type="date" name="to" value="${esc(st.to)}" aria-label="To date">
        <label class="opt"><input type="checkbox" name="short" ${st.short ? 'checked' : ''}><span>Fewer than before</span></label>
        <label class="opt" title="Counts the next person found different when they took over"><input type="checkbox" name="disputed" ${st.disputed ? 'checked' : ''}><span>Disputed at takeover</span></label>
        ${filtered() ? '<button class="btn sm ghost" id="sc-clear"><i class="ti ti-x"></i>Clear</button>' : ''}`;
      $('#sc-clear', f)?.addEventListener('click', () => {
        Object.assign(st, { user_id: userId || '', school: '', from: '', to: '', short: '', disputed: '', limit: 50 });
        load().catch(App.fail);
      });
    };
    const setFilter = (k, v) => {
      st[k] = v;
      st.limit = 50;
      load().catch(App.fail);
      box.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    };
    const load = async () => {
      r = await fetchCounts();
      drawFilters();
      drawBody();
    };

    box.innerHTML = `<div class="filters" id="sc-filters"></div><div id="sc-body">${App.loading()}</div>`;
    $('#sc-filters', box).addEventListener('change', (e) => {
      const n = e.target.name;
      if (!n) return;
      st[n] = e.target.type === 'checkbox' ? (e.target.checked ? 1 : '') : e.target.value;
      st.limit = 50;
      load().catch(App.fail);
    });
    await load();
    return { refresh: () => load().catch(() => { /* keep what's shown */ }) };
  };

  /* ------------------------------------------------------- home card */
  /** Home: the stock at the schools you're going to today and the ones you're posted to. Hidden when you have none. */
  App.renderStockCard = async (box) => {
    if (!box) return;
    let r;
    try { r = await api('stock_schools', { query: { mine: 1 } }); } catch { box.innerHTML = ''; return; }
    if (!r.items.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="card"><div class="card-head"><h3><i class="ti ti-package"></i> Stock at your schools</h3><a href="#/stock" class="small">All</a></div>
      <ul class="list">${r.items.slice(0, 5).map((s) => `<li class="li" data-school="${s.id}">
        <div class="main-col"><div class="t">${esc(s.name)}</div>
          <div class="s">${s.today.length ? `<b>Today</b> · ${esc(s.today[0])} · ` : ''}${s.last ? `${esc(countText(s.last.laptops, s.last.components))}, ${esc(firstName(s.last.user_name))} ${esc(fmtDate(s.last.report_date, false))}` : 'No count yet'}</div></div>
        ${myCheckPill(s)}${s.last?.short ? `<span class="pill bad">${s.last.short} fewer</span>` : ''}<i class="ti ti-chevron-right faint"></i></li>`).join('')}</ul></div>`;
    $$('[data-school]', box).forEach((li) => li.addEventListener('click', () => App.go(`stock/${li.dataset.school}`)));
  };
})();
