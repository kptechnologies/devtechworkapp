/* DevTech Staff Portal — job spending: what each job order has cost, trips with no work done, and money sunk into unfinished jobs */
(function () {
  'use strict';
  const { $, $$, esc, api, money, fmtDate, canReviewMoney } = App;

  const f = { from: '', to: '', show: '', user_id: '' };

  App.route('job-spending', async (ctx) => {
    let staff = [];
    try { staff = (await api('users_list')).items.filter((u) => u.active); } catch { /* optional */ }
    ctx.el.innerHTML = `
      <div class="page-head"><div><h1>Job spending</h1>
        <p class="muted">Every expense is charged to a job order. See what each job has cost, how many trips ended with no work done, and how much has gone into jobs that still aren't finished.</p></div></div>
      <div class="filters" id="js-f">
        <label class="small faint">From <input type="date" name="from" value="${esc(f.from)}"></label>
        <label class="small faint">To <input type="date" name="to" value="${esc(f.to)}"></label>
        <select name="user_id">${App.opts(staff.map((s) => [s.id, s.name]), f.user_id, { placeholder: 'All staff' })}</select>
        <select name="show">${App.opts([['unfinished', 'Unfinished jobs only'], ['waste', 'Jobs with wasted spending']], f.show, { placeholder: 'All jobs' })}</select>
      </div>
      <div id="js-body">${App.loading()}</div>`;

    const load = async () => {
      const r = await api('job_spending', { query: f });
      const t = r.totals;
      const tile = (label, val, cls = '', sub = '') => `<div class="card card-pad"><div class="faint small">${label}</div>
        <div class="num ${cls}" style="font-size:22px;font-weight:600">${val}</div>${sub ? `<div class="faint small">${sub}</div>` : ''}</div>`;
      $('#js-body', ctx.el).innerHTML = `
        <div class="grid g4" style="margin-bottom:14px">
          ${tile('Total spent', money(t.spent))}
          ${tile('On jobs not finished yet', money(t.unfinished), t.unfinished ? 'out' : '')}
          ${tile('Wasted', money(t.wasted), t.wasted ? 'bad' : '', `${t.no_work_trips} trip${t.no_work_trips === 1 ? '' : 's'} with no work done, plus cancelled jobs`)}
          ${tile('Not linked to a job', money(t.unlinked), t.unlinked ? 'bad' : '', 'Expenses logged before job orders were required')}
        </div>
        <div class="card" style="margin-bottom:14px"><div class="card-pad" style="padding-bottom:0"><h3>By job order</h3></div>
        ${r.items.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Job</th><th>Status</th><th class="hide-sm">Staff</th>
          <th class="r">Expenses</th><th class="r">Days out</th><th class="r">No work done</th><th class="r">Spent</th><th class="r">Wasted</th></tr></thead><tbody>
          ${r.items.map((j) => `<tr class="click" data-job="${j.id}" style="${!j.finished && j.days > 1 ? 'background:var(--bad-soft)' : ''}">
            <td><div style="font-weight:500">${esc(j.title)}</div><div class="faint small">${esc(j.ref)}${j.client_name ? ' · ' + esc(j.client_name) : ''} · ${esc(fmtDate(j.first_spend, false))}${j.last_spend !== j.first_spend ? ' – ' + esc(fmtDate(j.last_spend, false)) : ''}</div></td>
            <td>${App.jobPill ? App.jobPill(j.status) : esc(j.status)}</td>
            <td class="hide-sm small">${esc(j.staff_names || '')}</td>
            <td class="r num">${j.spend_count}</td>
            <td class="r num ${!j.finished && j.days > 1 ? 'bad' : ''}" title="${!j.finished && j.days > 1 ? 'Several trips and the job still isn\'t finished' : ''}">${j.days}</td>
            <td class="r num ${j.no_work ? 'bad' : 'faint'}">${j.no_work || '—'}</td>
            <td class="r num" style="font-weight:600">${money(j.spent)}</td>
            <td class="r num ${j.wasted ? 'bad' : 'faint'}">${j.wasted ? money(j.wasted) : '—'}</td></tr>`).join('')}
          </tbody></table></div><p class="faint small card-pad">Rows in red: more than one day of spending and the job is still not finished.</p>`
          : App.empty('receipt-off', 'No spending on job orders', 'Expenses charged to job orders show up here.')}</div>
        <div class="card"><div class="card-pad" style="padding-bottom:0"><h3>By staff member</h3></div>
        ${r.staff.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Staff</th><th class="r">Expenses</th><th class="r">No work done</th><th class="r">Not linked</th><th class="r">Spent</th><th class="r">Wasted</th></tr></thead><tbody>
          ${r.staff.map((s) => `<tr><td>${esc(s.name)}</td><td class="r num">${+s.spend_count}</td>
            <td class="r num ${+s.no_work ? 'bad' : 'faint'}">${+s.no_work || '—'}</td><td class="r num ${+s.unlinked ? 'bad' : 'faint'}">${+s.unlinked || '—'}</td>
            <td class="r num">${money(s.spent)}</td><td class="r num ${+s.wasted ? 'bad' : 'faint'}" style="font-weight:600">${+s.wasted ? money(s.wasted) : '—'}</td></tr>`).join('')}
          </tbody></table></div>` : App.empty('users', 'No expenses in this period')}</div>`;
      $$('[data-job]', ctx.el).forEach((row) => row.addEventListener('click', () => { location.hash = '#/jobs/' + row.dataset.job; }));
    };
    $('#js-f', ctx.el).addEventListener('change', (e) => {
      if (!e.target.name) return;
      f[e.target.name] = e.target.value;
      load().catch(App.fail);
    });
    ctx.refresh = () => load().catch(() => {});
    await load();
  }, { title: 'Job spending', can: canReviewMoney, live: true });
}());
