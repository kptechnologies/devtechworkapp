/* DevTech Staff Portal — school stock: what was counted at each school in the report's Handover step, and every count before it */
(function () {
  'use strict';
  const { $, $$, esc, api, fmtDate, isManagement } = App;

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

  /** What changed since the count before: a coloured line, as on the report. */
  function changesHtml(c, prev) {
    if (c.changes === null) return '<div class="ho-check info"><i class="ti ti-flag"></i><div>The first count at this school.</div></div>';
    const who = prev ? `${esc(prev.user_name)}’s count on ${esc(fmtDate(prev.report_date))}` : 'the count before';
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
    if (!c.changes.length) return 'Matches the count before';
    const down = c.changes.filter((x) => x.now < x.before).length;
    const up = c.changes.length - down;
    return [down ? `${down} fewer` : '', up ? `${up} more` : ''].filter(Boolean).join(' · ') + ' than the count before';
  }
  const countDetail = (c) => App.stockListHtml({ laptops_total: c.laptops.total, laptops_ok: c.laptops.ok, laptops_faulty: c.laptops.faulty, stock: c.stock })
    + App.hoPhotosHtml(c.photos);
  /** A past count opened in the history: what changed, what was left, the photos (and the report, for management). */
  const detailHtml = (c, prev) => `${changesHtml(c, prev)}${countDetail(c)}
    ${isManagement() ? `<a class="btn sm" href="#/reports/${c.id}" style="margin-top:10px"><i class="ti ti-clipboard-text"></i>Open report</a>` : ''}`;

  /* ----------------------------------------------------------- the list */
  App.route('stock', async (ctx) => {
    const st = { q: '' };
    const r = await api('stock_schools');
    ctx.el.innerHTML = `
      <div class="page-head"><div><h1>School stock</h1><p class="muted">${r.all
        ? 'The last laptop and component count at every school, from the Handover step of the daily report.'
        : 'What was left at your schools at the last count. Check it when you arrive, and count it again in your report before you leave.'}</p></div></div>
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
            ${s.today.length || s.posted ? `<div class="sk-pills">${todayPills(s)}</div>` : ''}</div>
          ${l?.short ? `<span class="pill bad">${l.short} fewer</span>` : ''}<i class="ti ti-chevron-right faint"></i></li>`;
      }).join('')}</ul>`;
      $$('[data-school]', box).forEach((li) => li.addEventListener('click', () => App.go(`stock/${li.dataset.school}`)));
    };
    $('#sk-q', ctx.el)?.addEventListener('input', App.debounce((e) => { st.q = e.target.value; draw(); }, 200));
    ctx.refresh = async () => { try { Object.assign(r, await api('stock_schools')); draw(); } catch { /* keep what's shown */ } };
    draw();
  }, { title: 'School stock', live: true });

  App.route('stock/:id', async (ctx) => {
    await App.schoolStock(ctx.el, +ctx.params.id, { page: true });
  }, { title: 'School stock', nav: 'stock' });

  /* ------------------------------------------------------ one school */
  /** A school's stock: the latest count, a table of every item across the counts, and who counted when. */
  App.schoolStock = async (box, clientId, { page = false } = {}) => {
    let limit = 40;
    const open = new Set();
    const load = async () => {
      const r = await api('stock_school', { query: { client_id: clientId, limit } });
      const counts = r.counts;
      const latest = counts[0];
      if (page) App.setTitle(r.school.name);
      const head = page ? `<div class="page-head"><div><a href="#/stock" class="small"><i class="ti ti-arrow-left"></i> School stock</a>
          <h1>${esc(r.school.name)}</h1>${r.today.length || r.posted ? `<div class="sk-pills">${todayPills(r)}</div>` : ''}</div>
          ${App.isAdmin() && page ? `<div class="actions"><a class="btn" href="#/clients/${r.school.id}"><i class="ti ti-building-community"></i>School</a></div>` : ''}</div>` : '';
      if (!latest) {
        box.innerHTML = `${head}<div class="card">${App.empty('package', 'No stock count here yet',
          'Counts come from the Handover step of the daily report on lesson days. The first one sent from this school shows up here.')}</div>`;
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
      box.innerHTML = `${head}
        <div class="grid g-main">
          <div class="stack">
            <div class="card"><div class="card-head"><h3><i class="ti ti-package"></i> Latest count</h3>
              ${isManagement() ? `<a class="small" href="#/reports/${latest.id}">Open report</a>` : ''}</div>
              <div class="card-pad"><p class="small" style="margin:0 0 8px"><b>${esc(latest.user_name)}</b> counted this on ${esc(fmtDate(latest.report_date))}.
                ${r.today.length || r.posted ? 'Check what you find against it, and say in your work note if anything is missing.' : ''}</p>
                ${changesHtml(latest, counts[1])}${countDetail(latest)}</div></div>
            <div class="card"><div class="card-head"><h3><i class="ti ti-table"></i> Count by count</h3><span class="faint small">Newest first${counts.length > cols.length ? ` · last ${cols.length}` : ''}</span></div>
              <div class="table-wrap sk-matrix"><table class="tbl"><thead><tr><th>Item</th>${cols.map((c) => `<th class="r" title="${esc(c.user_name)}, ${esc(fmtDate(c.report_date))}">
                ${esc(fmtDate(c.report_date, false))}<div class="faint small" style="font-weight:400">${esc(firstName(c.user_name))}</div></th>`).join('')}</tr></thead>
                <tbody>${rows.map(([label, get]) => `<tr><td>${esc(label)}</td>${cols.map((_, i) => cell(get, i)).join('')}</tr>`).join('')}</tbody></table></div>
              <p class="faint small card-pad" style="margin:0"><span class="sk-key bad"></span>fewer than the count before <span class="sk-key up"></span>more than the count before</p></div>
            <div class="card"><div class="card-head"><h3><i class="ti ti-history"></i> Every count</h3><span class="faint small">${plural(counts.length, 'count')}${r.more ? ' shown' : ''}</span></div>
              <ul class="list sk-hist">${counts.map((c, i) => `<li data-count="${c.id}" class="${open.has(c.id) ? 'open' : ''}">
                <div class="li"><div class="li-icon ${c.short ? 'tone-bad' : c.changes === null ? 'tone-brand' : c.changes.length ? 'tone-info' : 'tone-in'}"><i class="ti ti-${c.short ? 'package-off' : 'package'}"></i></div>
                  <div class="main-col"><div class="t">${esc(fmtDate(c.report_date))} · ${esc(c.user_name)}</div>
                    <div class="s">${esc(countText(c.laptops, total(c.stock)))} · ${esc(changesLine(c))}</div></div>
                  ${c.short ? `<span class="pill bad">${c.short} fewer</span>` : ''}<i class="ti ti-chevron-down faint sk-chev"></i></div>
                <div class="sk-detail">${open.has(c.id) ? detailHtml(c, counts[i + 1]) : ''}</div></li>`).join('')}</ul>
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
      // Tap a count to see what was left that day and its photos.
      $$('[data-count] > .li', box).forEach((row) => row.addEventListener('click', () => {
        const li = row.parentElement;
        const id = +li.dataset.count;
        const i = counts.findIndex((c) => c.id === id);
        if (open.has(id)) open.delete(id); else open.add(id);
        li.classList.toggle('open', open.has(id));
        const detail = $('.sk-detail', li);
        detail.innerHTML = open.has(id) ? detailHtml(counts[i], counts[i + 1]) : '';
        App.bindGallery(detail);
      }));
      $('#sk-more', box)?.addEventListener('click', async (e) => {
        limit += 60;
        await App.busy(e.currentTarget, () => load().catch(App.fail));
      });
    };
    await load();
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
        ${s.last?.short ? `<span class="pill bad">${s.last.short} fewer</span>` : ''}<i class="ti ti-chevron-right faint"></i></li>`).join('')}</ul></div>`;
    $$('[data-school]', box).forEach((li) => li.addEventListener('click', () => App.go(`stock/${li.dataset.school}`)));
  };
})();
