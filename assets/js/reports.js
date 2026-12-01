/* DevTech Staff Portal — daily work reports: wizard, list, detail, issues board */
(function () {
  'use strict';
  const { $, $$, esc, api, toast, fmtDate, fmtDateTime, isAdmin, isManagement } = App;

  const fieldsById = () => {
    const out = {};
    App.cfg.schema.forEach((sec) => sec.fields.forEach((f) => { out[f.id] = { ...f, section: sec.id }; }));
    return out;
  };

  function visible(f, data) {
    return (f.show || []).every(([fid, op, val]) => {
      const raw = data[fid] ?? '';
      const list = Array.isArray(raw) ? raw.map(String) : [];
      const v = Array.isArray(raw) ? raw.join(', ') : String(raw);
      switch (op) {
        case 'eq': return v === String(val);
        case 'ne': return v !== String(val);
        case 'gt': return v !== '' && !isNaN(v) && Number(v) > Number(val);
        case 'nempty': return v !== '';
        case 'has': return list.includes(String(val));
        case 'hasany': return [].concat(val).some((x) => list.includes(String(x)));
        default: return true;
      }
    });
  }
  App.reportVisible = visible;
  /** A step is asked only when its section applies to what the person did today. */
  const secVisible = (sec, data) => visible({ show: sec.show }, data);

  /* ------------------------------------------- repeatable rows (devices) */
  const rowColOpts = (c, row) => (c.by ? (App.cfg.fault_types?.[row[c.by]] || []) : (Array.isArray(c.opts) ? c.opts : []));
  // The value of a list's "Other item (type it)…" choice: picking it swaps the list for a text box (see the wizard).
  const OTHER = '__other__';
  function rowHtml(f, row, i) {
    const cols = f.cols.map((c) => {
      const val = row[c.id] ?? (c.type === 'checks' ? [] : '');
      const req = c.req ? ' <span class="req">*</span>' : '';
      const opts = rowColOpts(c, row).slice();
      if (c.type === 'checks') (val || []).forEach((v) => { if (!opts.includes(v)) opts.push(v); });
      if (c.type === 'select' && val && !opts.includes(val)) opts.push(val); // typed in, or since taken off the list
      let ctl;
      if (c.type === 'select') {
        ctl = `<select data-col="${c.id}" aria-label="${esc(c.label)}">${App.opts(opts, val, { placeholder: 'Choose…' })}${
          c.other ? `<option value="${OTHER}">${esc(c.other)}</option>` : ''}</select>`;
      }
      else if (c.type === 'textarea') ctl = `<textarea data-col="${c.id}" rows="2" placeholder="${esc(c.ph || '')}">${esc(val)}</textarea>`;
      else if (c.type === 'number') ctl = `<input type="number" data-col="${c.id}" inputmode="numeric" min="0" value="${esc(val)}" placeholder="${f.compact ? esc(c.label) : '0'}" aria-label="${esc(c.label)}">`;
      else if (c.type === 'radio') ctl = `<div class="opts" data-col="${c.id}">${opts.map((o) => `<label class="opt"><input type="radio" name="${f.id}-${i}-${c.id}" value="${esc(o)}" ${o === val ? 'checked' : ''}><span>${esc(o)}</span></label>`).join('')}</div>`;
      else if (c.type === 'checks') {
        ctl = opts.length ? `<div class="opts" data-col="${c.id}">${opts.map((o) => `<label class="opt"><input type="checkbox" value="${esc(o)}" ${(val || []).includes(o) ? 'checked' : ''}><span><i class="ti ti-check" style="font-size:14px"></i>${esc(o)}</span></label>`).join('')}</div>`
          : `<div class="faint small" data-col="${c.id}">Choose the device first.</div>`;
      } else ctl = `<input type="text" data-col="${c.id}" value="${esc(val)}" placeholder="${esc(c.ph || '')}" aria-label="${esc(c.label)}">`;
      // Compact rows (the stock count) are one line each, under a shared header.
      return f.compact ? `<div data-rowcol="${c.id}">${ctl}</div>` : `<div class="field" data-rowcol="${c.id}"><div class="label">${esc(c.label)}${req}</div>${ctl}</div>`;
    }).join('');
    if (f.compact) {
      return `<div class="row-line" data-row="${i}">${cols}<button type="button" class="btn ghost sm" data-row-del="${i}" aria-label="Remove row"><i class="ti ti-x"></i></button></div>`;
    }
    return `<div class="row-card" data-row="${i}"><div class="row-card-head"><b>${esc(row.device || 'Device')} ${i + 1}</b>
      <button type="button" class="btn ghost sm" data-row-del="${i}" aria-label="Remove"><i class="ti ti-trash"></i>Remove</button></div>${cols}</div>`;
  }
  function rowsHtml(f, rows) {
    const head = f.compact ? `<div class="row-line head">${f.cols.map((c) => `<span>${esc(c.label)}${c.req ? ' <span class="req">*</span>' : ''}</span>`).join('')}<span></span></div>` : '';
    return `${head}${rows.map((r, i) => rowHtml(f, r, i)).join('')}
      <button type="button" class="btn" data-row-add="${f.id}"><i class="ti ti-plus"></i>${esc(f.add || 'Add another')}</button>`;
  }
  function readRows(box, f) {
    return $$('[data-row]', box).map((card) => {
      const row = {};
      f.cols.forEach((c) => {
        const el = $(`[data-col="${c.id}"]`, card);
        if (!el) { row[c.id] = c.type === 'checks' ? [] : ''; return; }
        if (c.type === 'checks') row[c.id] = $$('input:checked', el).map((x) => x.value);
        else if (c.type === 'radio') row[c.id] = $('input:checked', el)?.value || '';
        else row[c.id] = el.value.trim();
      });
      return row;
    });
  }
  function rowErrors(f, rows) {
    for (let i = 0; i < rows.length; i++) {
      for (const c of f.cols) {
        const v = rows[i][c.id];
        // Name the row by its item when it has one ("Servo motors: fill in Count"), as the server does.
        const name = (f.row_label && rows[i][f.row_label]) || `Device ${i + 1}`;
        if (c.req && (v === '' || v === undefined || (Array.isArray(v) && !v.length))) return `${name}: fill in "${c.label}".`;
      }
    }
    return null;
  }
  const filledRows = (rows) => (rows || []).filter((r) => Object.values(r).some((v) => (Array.isArray(v) ? v.length : v !== '' && v !== undefined)));

  const deviceTone = (s) => (s === 'Fixed' ? 'in' : /^Partially|^Pending/.test(s || '') ? 'out' : s ? 'bad' : '');
  App.deviceTone = deviceTone;
  const finishedTone = (v) => (v === 'Yes – completed' ? 'in' : v === 'Partially completed' ? 'out' : v ? 'bad' : '');
  const finishedShort = (v) => (v === 'Yes – completed' ? 'Completed' : v === 'Partially completed' ? 'Partial' : v ? 'Not completed' : '—');
  App.finishedPill = (v) => `<span class="pill ${finishedTone(v)}">${esc(finishedShort(v))}</span>`;

  /* --------------------------------------------- work note: words and links */
  // Same word rule as word_count() on the server.
  const wordCount = (s) => (String(s || '').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
  const wcText = (f, v) => {
    const n = wordCount(v);
    return n >= f.min_words ? `<i class="ti ti-check"></i> ${n} words` : `${n} of at least ${f.min_words} words`;
  };

  const URL_RE = /https?:\/\/[^\s<>"']+/g;
  const trimUrl = (u) => u.replace(/[.,;:!?)\]]+$/, '');
  /** Escape text and turn web addresses into links that open in a new tab. */
  function linkify(text) {
    const s = String(text ?? '');
    let out = '';
    let last = 0;
    for (const m of s.matchAll(URL_RE)) {
      const url = trimUrl(m[0]);
      out += esc(s.slice(last, m.index)) + `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a>`;
      last = m.index + url.length;
    }
    return out + esc(s.slice(last));
  }

  const LINK_LABELS = {
    links: 'Work links', lesson_drive: 'Lesson video folder', lesson_videos: 'Lesson videos', tech_evidence: 'Technical issue evidence',
    gc_links: 'Google Classroom', project_link: 'Project files', install_evidence: 'Installation evidence', video_link: 'Edited videos',
    photopea_link: 'Edited images', complaint_evidence: 'Complaint evidence',
  };
  const shortLabel = (l) => {
    const s = String(l).replace(/^COMPULSORY:\s*/i, '').replace(/\s*\([^)]*\)/g, '').trim();
    return s.length > 48 ? s.slice(0, 46) + '…' : s;
  };
  /** Every web address anywhere in a report, labelled by the question it answered. */
  function reportLinks(d) {
    const seen = new Set();
    const out = [];
    const add = (label, text) => {
      for (const m of String(text ?? '').matchAll(URL_RE)) {
        const url = trimUrl(m[0]);
        if (!seen.has(url)) { seen.add(url); out.push({ label, url }); }
      }
    };
    add(LINK_LABELS.links, d.links);
    App.cfg.schema.forEach((sec) => sec.fields.forEach((f) => {
      if (f.id === 'links' || !['text', 'textarea'].includes(f.type) || !visible(f, d)) return;
      add(LINK_LABELS[f.id] || shortLabel(f.label), d[f.id]);
    }));
    (d.devices || []).forEach((row) => add(`${row.device || 'Device'}${row.tag ? ' ' + row.tag : ''}`, row.action));
    return out;
  }
  const linkText = (u) => {
    try { const x = new URL(u); const s = (x.hostname.replace(/^www\./, '') + x.pathname).replace(/\/$/, ''); return s.length > 60 ? s.slice(0, 58) + '…' : s; } catch { return u.slice(0, 60); }
  };
  const linkIcon = (u) => (/drive\.google|docs\.google/.test(u) ? 'brand-google-drive' : /youtu\.?be/.test(u) ? 'brand-youtube'
    : /classroom\.google/.test(u) ? 'school' : 'link');
  function linksHtml(links) {
    return `<ul class="sr-links">${links.map((l) => `<li><i class="ti ti-${linkIcon(l.url)}"></i><span class="sr-link-label">${esc(l.label)}</span>
      <a href="${esc(l.url)}" target="_blank" rel="noopener" title="${esc(l.url)}">${esc(linkText(l.url))}</a></li>`).join('')}</ul>`;
  }

  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  /** Numbers worth seeing at a glance: classes taught, devices fixed and so on. */
  function reportFacts(d) {
    const n = (v) => Number(v) || 0;
    const out = [];
    if (n(d.classes_taught)) out.push(['school', `${plural(n(d.classes_taught), 'class', 'classes')} taught`]);
    const dev = d.devices || [];
    if (dev.length) out.push(['tool', `${plural(dev.length, 'device')} worked on · ${dev.filter((x) => x.status === 'Fixed').length} fixed`]);
    if (n(d.install_items)) out.push(['tools', `${plural(n(d.install_items), 'item')} installed`]);
    if (n(d.gc_classes)) out.push(['brand-google', `${plural(n(d.gc_classes), 'Classroom class', 'Classroom classes')} prepared`]);
    if (n(d.projects)) out.push(['bulb', plural(n(d.projects), 'project')]);
    if (d.training_topic) out.push(['presentation', `Training: ${d.training_topic}`]);
    if (n(d.video_count)) out.push(['movie', `${plural(n(d.video_count), 'video')} edited`]);
    if ((d.jobs_worked || []).length) out.push(['clipboard-list', plural(d.jobs_worked.length, 'job order')]);
    return out;
  }

  /** The written parts of a report sent before notes existed, so old days still read well. */
  function legacyHighlights(d) {
    const pick = [['topics', 'Topics covered'], ['classes_list', 'Classes taught'], ['project_titles', 'Projects'], ['install_desc', 'Installation work'],
      ['office_tasks', 'Office work'], ['maint_notes', 'Maintenance notes'], ['training_notes', 'Training'], ['challenges', 'Challenges'], ['remarks', 'Remarks']];
    const out = pick.filter(([k]) => String(d[k] ?? '').trim()).map(([k, label]) => [label, d[k]]);
    (d.devices || []).forEach((x) => { if (x.action) out.push([`${x.device || 'Device'}${x.tag ? ' ' + x.tag : ''}${x.status ? ' (' + x.status + ')' : ''}`, x.action]); });
    return out;
  }

  function noteHtml(d, { highlights = true } = {}) {
    if (!String(d.work_done ?? '').trim()) {
      const hl = highlights ? legacyHighlights(d) : [];
      return `<div class="sr-legacy"><i class="ti ti-info-circle"></i>Sent before work notes were required${hl.length ? '. Written answers from the form:' : '.'}</div>
        ${hl.map(([q, a]) => `<div class="qa"><div class="q">${esc(q)}</div><div class="a">${linkify(a)}</div></div>`).join('')}`;
    }
    return `<div class="sr-sec"><div class="sr-label">What was done today</div><div class="sr-text">${linkify(d.work_done)}</div></div>
      ${String(d.achieved ?? '').trim() ? `<div class="sr-sec sr-achieved"><div class="sr-label"><i class="ti ti-trophy"></i>What was achieved</div><div class="sr-text">${linkify(d.achieved)}</div></div>` : ''}`;
  }
  const pendingHtml = (d) => (d.finished && d.finished !== 'Yes – completed' && String(d.pending_reason ?? '').trim()
    ? `<div class="sr-pending"><i class="ti ti-hourglass"></i><div><b>Still pending:</b> ${linkify(d.pending_reason)}</div></div>` : '');

  /* --------------------------------------------- handover: stock and photos */
  const HO_PHOTOS = [['photo_front', 'Front of the class'], ['photo_back', 'Back of the class'], ['photo_kit', 'Components left behind']];
  const hasValue = (v) => v !== '' && v !== undefined && v !== null;
  function hoPhotosHtml(photos) {
    // An admin's stock record has a plain list of photos; a report has one per Handover question.
    if (Array.isArray(photos)) return photos.length ? `<div class="ho-photos">${photos.map((f) => `<figure><div class="thumb" data-file="${f.id}" data-img="1" data-video="0" title="Photo">
      <img src="file.php?id=${f.id}${f.thumb ? '&thumb=1' : ''}" alt="Stock photo" loading="lazy"></div></figure>`).join('')}</div>` : '';
    const list = HO_PHOTOS.filter(([fid]) => photos?.[fid]);
    return list.length ? `<div class="ho-photos">${list.map(([fid, label]) => {
      const f = photos[fid];
      return `<figure><div class="thumb" data-file="${f.id}" data-img="1" data-video="0" title="${esc(label)}">
        <img src="file.php?id=${f.id}${f.thumb ? '&thumb=1' : ''}" alt="${esc(label)}" loading="lazy"></div><figcaption>${esc(label)}</figcaption></figure>`;
    }).join('')}</div>` : '';
  }
  function stockListHtml(d) {
    const laptops = hasValue(d.laptops_total) ? `<div class="ho-laptops"><i class="ti ti-device-laptop"></i><b>${esc(d.laptops_total)} laptops</b>${
      hasValue(d.laptops_ok) ? ` · ${esc(d.laptops_ok)} working` : ''}${hasValue(d.laptops_faulty) ? ` · ${esc(d.laptops_faulty)} faulty` : ''}</div>` : '';
    const rows = (d.stock || []).filter((r) => r.item);
    return laptops + (rows.length ? `<ul class="ho-stock">${rows.map((r) => `<li><span>${esc(r.item)}</span><b class="num">${esc(r.count)}</b>${
      r.note ? `<span class="faint small">${esc(r.note)}</span>` : ''}</li>`).join('')}</ul>` : '');
  }
  /**
   * How this count compares with the last handover at the school (worked out by the server when the report was saved).
   * c.takeover: the sender checked that handover when they arrived, so this count is compared with what they found then.
   */
  function stockCheckHtml(c) {
    if (!c) return '';
    const fmt = (x) => `${esc(x.item)} ${esc(x.before)} → ${esc(x.now)}`;
    const count = `${esc(c.by)}’s ${c.source === 'admin' ? 'record' : 'count'} on ${esc(fmtDate(c.date))}`;
    const who = c.takeover ? `what was found at takeover from ${count}` : count;
    const t = c.takeover;
    const before = t?.status === 'disputed' && t.short ? `<div class="ho-check info"><i class="ti ti-arrows-exchange"></i><div>At takeover, ${t.short} item${t.short === 1 ? ' was' : 's were'}
      already fewer than ${count}. ${t.short === 1 ? 'That stays' : 'Those stay'} on that handover.</div></div>` : '';
    if (!c.changes.length) return `${before}<div class="ho-check in"><i class="ti ti-circle-check"></i><div>Matches ${who}.</div></div>`;
    const down = c.changes.filter((x) => x.now < x.before);
    const up = c.changes.filter((x) => x.now > x.before);
    return `${before}<div class="ho-check ${down.length ? 'bad' : 'info'}"><i class="ti ti-${down.length ? 'alert-triangle' : 'info-circle'}"></i><div>
      ${down.length ? `<b>Fewer than ${who}:</b> ${down.map(fmt).join(' · ')}` : `<b>More than ${who}:</b> ${up.map(fmt).join(' · ')}`}
      ${down.length && up.length ? `<div>More than before: ${up.map(fmt).join(' · ')}</div>` : ''}</div></div>`;
  }
  /** A report's handover: what was left at the school, how it compares with last time, and the photos. */
  function handoverHtml(d, photos) {
    if (!(d.stock || []).length && !HO_PHOTOS.some(([fid]) => photos?.[fid])) return '';
    return `<div class="sr-sec"><div class="sr-label"><i class="ti ti-package"></i>Handover: left at the school</div>
      ${stockCheckHtml(d.stock_check)}${stockListHtml(d)}${hoPhotosHtml(photos)}</div>`;
  }
  /** n: how many items are fewer than the last handover (a report's stock_check.short, or stock_short in lists). */
  const stockPill = (n) => (+n > 0 ? `<span class="pill bad" title="${+n} item${+n === 1 ? '' : 's'} fewer than the last handover at this school"><i class="ti ti-package-off"></i>Stock short</span>` : '');
  Object.assign(App, { stockListHtml, hoPhotosHtml }); // the School stock page (inventory.js) shows counts the same way
  function lastHandoverHtml(h) {
    if (!h) {
      return `<div class="sr-label"><i class="ti ti-arrows-exchange"></i>Last handover here</div>
        <p class="small muted">No earlier count at this school yet. Yours will be the first, so whoever comes next can check against it.</p>`;
    }
    const l = h.laptops || {};
    const t = h.takeover || {};
    return `<div class="sr-label"><i class="ti ti-arrows-exchange"></i>Last handover here</div>
      <p class="small"><b>${esc(h.user_name)}</b> ${h.source === 'admin' ? `recorded this (${esc(String(h.reason_label || 'stock record').toLowerCase())})` : 'left this'} on ${esc(fmtDate(h.report_date))}.
        ${t.mine || t.can ? '' : 'Check what you find against it, and say in your work note if anything is missing.'}</p>
      ${h.note ? `<p class="small muted" style="white-space:pre-wrap">${esc(h.note)}</p>` : ''}${stockListHtml({ laptops_total: l.total, laptops_ok: l.ok, laptops_faulty: l.faulty, stock: h.stock })}${hoPhotosHtml(h.photos)}
      ${takeoverStateHtml(t)}`;
  }
  /** In the Handover step: the sender's takeover check of the last handover, or a prompt to make it. */
  function takeoverStateHtml(t) {
    const m = t.mine;
    if (m) {
      const ok = m.status === 'confirmed';
      return `<div class="ho-check ${ok ? 'in' : 'bad'} ho-tk"><i class="ti ti-${ok ? 'circle-check' : 'alert-triangle'}"></i><div>
        ${t.self ? 'You' : 'They'} ${ok ? 'confirmed this when taking over' : `found ${m.short ? `${m.short} item${m.short === 1 ? '' : 's'} fewer` : 'it different'} when taking over`} (${esc(fmtDateTime(m.at))}).
        ${t.self ? 'Your count is checked against what you found.' : ''}</div>${t.can ? '<button type="button" class="btn sm" data-ho-takeover>Change</button>' : ''}</div>`;
    }
    return t.can ? `<div class="ho-check out ho-tk"><i class="ti ti-clipboard-check"></i><div><b>Did you check this when you arrived?</b>
      Confirm what you found, so anything already missing stays on that handover and not on you.</div>
      <button type="button" class="btn sm primary" data-ho-takeover>Confirm takeover</button></div>` : '';
  }

  /* ------------------------------------------------------ field renderer */
  function renderField(f, value) {
    const req = f.req ? ' <span class="req">*</span>' : '';
    const id = `f-${f.id}`;
    const val = value ?? (f.type === 'checks' ? [] : '');
    let control = '';
    const opts = Array.isArray(f.opts) ? f.opts.slice() : [];
    if ((f.type === 'radio' || f.type === 'select') && val && !opts.includes(val)) opts.push(val);
    if (f.type === 'checks') (val || []).forEach((v) => { if (!opts.includes(v)) opts.push(v); });
    switch (f.type) {
      case 'textarea':
        control = `<textarea id="${id}" name="${f.id}" rows="${f.rows || 3}" placeholder="${esc(f.ph || '')}">${esc(val)}</textarea>`;
        if (f.min_words) control += `<div class="help wc${wordCount(val) >= f.min_words ? ' ok' : ''}" data-wc="${f.id}">${wcText(f, val)}</div>`;
        break;
      case 'number':
        control = `<input type="number" id="${id}" name="${f.id}" inputmode="numeric" min="0" step="1" value="${esc(val)}" placeholder="0">`;
        break;
      case 'date': case 'time':
        control = `<input type="${f.type}" id="${id}" name="${f.id}" value="${esc(val)}">`;
        break;
      case 'select':
        control = `<select id="${id}" name="${f.id}">${App.opts(opts, val, { placeholder: 'Choose…' })}</select>`;
        break;
      case 'radio': {
        const long = opts.some((o) => o.length > 22) || opts.length > 4;
        control = `<div class="opts ${long ? 'col' : ''}" data-field="${f.id}" role="radiogroup">${opts.map((o) => `
          <label class="opt"><input type="radio" name="${f.id}" value="${esc(o)}" ${o === val ? 'checked' : ''}><span>${esc(o)}</span></label>`).join('')}</div>`;
        break;
      }
      case 'checks':
        control = `<div class="opts" data-field="${f.id}">${opts.map((o) => `
          <label class="opt"><input type="checkbox" data-multi="1" name="${f.id}" value="${esc(o)}" ${(val || []).includes(o) ? 'checked' : ''}><span><i class="ti ti-check" style="font-size:14px"></i>${esc(o)}</span></label>`).join('')}</div>`;
        break;
      case 'confirm':
        control = `<label class="check-row" data-field="${f.id}"><input type="checkbox" name="${f.id}" ${val ? 'checked' : ''}><span>${esc(f.text || 'I confirm')}</span></label>`;
        break;
      case 'jobs': {
        // The person's open job orders, plus any already saved on this report.
        const jobOpts = (App.myJobs || []).map((j) => `${j.ref} · ${j.title}`);
        (val || []).forEach((v) => { if (!jobOpts.includes(v)) jobOpts.push(v); });
        if (!jobOpts.length) return '';
        control = `<div class="opts col" data-field="${f.id}">${jobOpts.map((o) => `
          <label class="opt"><input type="checkbox" data-multi="1" name="${f.id}" value="${esc(o)}" ${(val || []).includes(o) ? 'checked' : ''}><span><i class="ti ti-check" style="font-size:14px"></i>${esc(o)}</span></label>`).join('')}</div>`;
        break;
      }
      case 'rows':
        control = `<div class="rows${f.compact ? ' compact' : ''}" data-field="${f.id}" data-rows="${f.id}">${rowsHtml(f, val && val.length ? val : [{}])}</div>`;
        break;
      case 'photo':
        // One camera photo; the wizard fills this box (it knows the photo taken or already saved).
        control = `<div class="photo-slot" data-field="${f.id}" data-photo="${f.id}"></div>`;
        break;
      default:
        control = `<input type="text" id="${id}" name="${f.id}" value="${esc(val)}" placeholder="${esc(f.ph || '')}">`;
    }
    const labelFor = ['radio', 'checks', 'confirm', 'jobs', 'rows', 'photo'].includes(f.type) ? '' : ` for="${id}"`;
    return `<div class="field" data-wrap="${f.id}"><label${labelFor} class="label">${esc(f.label)}${req}</label>
      ${f.help ? `<div class="help" style="margin:-2px 0 8px">${esc(f.help)}</div>` : ''}${control}</div>`;
  }

  function readStep(form, sec, data) {
    sec.fields.forEach((f) => {
      if (f.type === 'photo') return; // photos are files, kept by the wizard
      if (f.type === 'rows') { const box = $(`[data-rows="${f.id}"]`, form); if (box) data[f.id] = filledRows(readRows(box, f)); return; }
      if (f.type === 'jobs' && !$(`[data-field="${f.id}"]`, form)) return;
      if (f.type === 'checks' || f.type === 'jobs') data[f.id] = $$(`input[name="${f.id}"]:checked`, form).map((i) => i.value);
      else if (f.type === 'radio') data[f.id] = $(`input[name="${f.id}"]:checked`, form)?.value || '';
      else if (f.type === 'confirm') data[f.id] = $(`input[name="${f.id}"]`, form)?.checked ? (f.text || 'Yes') : '';
      else { const el = $(`[name="${f.id}"]`, form); if (el) data[f.id] = el.value.trim(); }
    });
  }

  const isBlank = (v) => v === '' || v === undefined || v === null || (Array.isArray(v) && !v.length);
  /**
   * before: the saved answers when editing. A 'new_only' question that was blank then (the report was sent
   * before it was asked) may stay blank, as on the server. photo(id): whether a photo question has a photo.
   */
  function validateStep(sec, data, { before = null, photo = () => false } = {}) {
    const errs = {};
    if (!secVisible(sec, data)) return errs;
    sec.fields.forEach((f) => {
      if (!visible(f, data)) return;
      const v = data[f.id];
      const empty = isBlank(v);
      const excused = before && f.new_only && empty && isBlank(before[f.id]);
      if (f.type === 'photo') {
        // Needed on a new report; when editing, the saved photo stays unless a new one is taken.
        if (f.req && !before && !photo(f.id)) errs[f.id] = 'Take this photo before you send the report.';
        return;
      }
      if (f.type === 'rows') {
        const e = empty ? (f.req && !excused ? (f.row_label === 'item' ? 'Add at least one item.' : 'Add at least one device.') : null) : rowErrors(f, v);
        if (e) errs[f.id] = e;
        return;
      }
      if (f.req && empty && !excused) errs[f.id] = f.type === 'confirm' ? 'Tick to confirm.' : 'This is required.';
      else if (f.type === 'number' && !empty && (isNaN(v) || Number(v) < 0)) errs[f.id] = 'Enter a number (0 or more).';
      else if (f.min_words && !empty && wordCount(v) < f.min_words) errs[f.id] = `Write a bit more: at least ${f.min_words} words (you have ${wordCount(v)}).`;
      else if (f.sum && !empty) {
        // A total its parts must add up to (working + faulty laptops = total), as on the server.
        const parts = Object.keys(f.sum).map((p) => data[p]);
        const names = Object.values(f.sum);
        const total = parts.reduce((a, b) => a + Number(b), 0);
        if (parts.every((x) => !isBlank(x) && !isNaN(x)) && total !== Number(v)) {
          errs[f.id] = `${names[0][0].toUpperCase() + names[0].slice(1)} (${parts[0]}) + ${names[1]} (${parts[1]}) = ${total}, but the total is ${v}. Check your count.`;
        }
      }
    });
    return errs;
  }

  /* --------------------------------------------------------------- wizard */
  App.route('report/new', (ctx) => wizard(ctx, null), { title: 'Daily report', nav: 'report' });
  App.route('report/:id/edit', (ctx) => wizard(ctx, +ctx.params.id), { title: 'Edit report', nav: 'reports' });

  async function wizard(ctx, id) {
    const schema = App.cfg.schema;
    const draftKey = `dt-draft-${App.user.id}`;
    let data = {};
    let existingFiles = [];
    let existingPhotos = {}; // handover photos already saved, by question
    let owner = App.user;
    if (id) {
      const r = (await api('report_get', { query: { id } })).report;
      if (r.lock?.locked) {
        // Sent more than 2 hours ago: only an admin changes it now, or reopens it on request (editlock.js).
        ctx.el.innerHTML = `<div class="card card-pad" style="max-width:640px">${App.lockNote(r.lock)}
          <div class="actions" style="justify-content:flex-start">${App.lockButton(r.lock, 'edit', 'btn primary')}<a class="btn" href="#/reports/${id}">Back to the report</a></div></div>`;
        App.bindLock(ctx.el, r.lock, () => App.go(`reports/${id}`));
        return;
      }
      data = r.data;
      existingFiles = r.attachments;
      existingPhotos = Array.isArray(r.handover_photos) ? {} : (r.handover_photos || {});
      owner = { name: r.user_name, email: r.user_email };
    } else {
      data = App.store.get(draftKey, null) || {};
      if (!data.report_date) data.report_date = App.cfg.today;
      // Pre-fill the school only when they work at just one.
      if (!data.location && App.user.schools?.length === 1) data.location = App.user.schools[0];
      if (!data.duties && App.user.duties?.length) data.duties = App.user.duties.slice();
    }
    // Open job orders to pick from, and today's clock-in to pre-fill the hours.
    App.myJobs = [];
    if (!id || !isManagement()) {
      try { App.myJobs = (await api('jobs_list', { query: { mine: 1, open: 1 } })).items; } catch { /* optional */ }
    }
    // Today's visits pre-fill the hours (first clock-in, last clock-out), the school, the work and the job orders tagged.
    if (!id && data.report_date === App.cfg.today) {
      try {
        const today = await api('attendance_today');
        const visits = today.visits || [];
        // Classes logged on the Lessons page fill the lesson section.
        const lessons = today.lessons || [];
        if (lessons.length) {
          if (!data.classes_taught) data.classes_taught = String(lessons.length);
          if (!data.classes_list) data.classes_list = lessons.map((s) => `${s.class_name} ${s.subject}`).join(', ');
          if (!data.topics) data.topics = [...new Set(lessons.map((s) => s.topic))].join('; ');
        }
        const first = visits[0];
        const last = visits[visits.length - 1];
        if (first && !data.check_in) data.check_in = first.in_at.slice(11, 16);
        if (last?.out_at && !data.check_out) data.check_out = last.out_at.slice(11, 16);
        if (first?.location && !data.location) data.location = first.location;
        const types = [...new Set(visits.map((v) => v.work_type).filter((t) => (App.cfg.duties || []).includes(t)))];
        if (types.length && !data.duties?.length) data.duties = types;
        if (lessons.length && !data.duties?.includes(App.cfg.duties[0])) data.duties = (data.duties || []).concat(App.cfg.duties[0]);
        const tagged = new Set(visits.flatMap((v) => (v.jobs || []).map((j) => j.id)));
        if (tagged.size && !data.jobs_worked?.length) data.jobs_worked = App.myJobs.filter((j) => tagged.has(j.id)).map((j) => `${j.ref} · ${j.title}`);
      } catch { /* optional */ }
    }
    // When editing, the saved answers decide which newer questions may stay blank (the report was sent before they were asked).
    const before = id ? JSON.parse(JSON.stringify(data)) : null;
    const slotPhotos = {}; // handover photos taken now, by question
    const vopts = { before, photo: (fid) => !!slotPhotos[fid] || !!existingPhotos[fid] };
    let step = 0;
    const hadDraft = !id && App.store.get(draftKey, null);
    const steps = () => schema.map((s, i) => i).filter((i) => secVisible(schema[i], data));
    const isLast = () => { const s = steps(); return s[s.length - 1] === step; };

    ctx.el.innerHTML = `<div class="wizard">
      <div class="page-head"><div><h1>${id ? 'Edit report' : 'Daily work report'}</h1>
        <p class="muted">${esc(owner.name)}${owner.email ? ' · ' + esc(owner.email) : ''}</p></div>
        <div class="actions">${hadDraft ? '<button class="btn ghost sm" id="wz-clear"><i class="ti ti-eraser"></i>Start over</button>' : ''}</div></div>
      <div class="stepper" id="wz-steps"></div>
      <form class="card card-pad" id="wz-form" novalidate></form>
      <div class="card card-pad hide" id="wz-files" style="margin-top:14px"><div class="field" style="margin:0">
        <div class="label">${id ? 'Photos and files' : 'Photos of today’s work <span class="req">*</span>'}</div>
        ${id ? '' : '<div class="help" style="margin:-2px 0 8px">Add at least one photo: the class, the lab, the installation, or before and after a repair. You can add receipts or PDFs too.</div>'}
        ${existingFiles.length ? `<div id="wz-existing" style="margin-bottom:8px">${App.gallery(existingFiles, { removable: true })}</div>` : ''}
        <div id="wz-upload" data-field="photos"></div>${id ? '<div class="help">Lesson photos, installation work, before/after repair photos, receipts.</div>' : ''}</div></div>
      <div class="wizard-foot"><button class="btn" id="wz-back"><i class="ti ti-arrow-left"></i>Back</button>
        <span class="faint small" id="wz-saved"></span>
        <button class="btn primary" id="wz-next">Next<i class="ti ti-arrow-right"></i></button></div></div>`;
    const form = $('#wz-form', ctx.el);
    const uploader = App.uploader($('#wz-upload', ctx.el), { existing: existingFiles.length });
    const filesCard = $('#wz-files', ctx.el);
    $('#wz-upload', ctx.el).addEventListener('change', () => App.showErrors(filesCard, null));
    if (existingFiles.length) {
      App.bindGallery($('#wz-existing', ctx.el), () => { uploader.setExisting($$('#wz-existing .thumb', ctx.el).length); });
    }

    let submitted = false;
    const saveDraft = App.debounce(() => {
      if (id || submitted) return;
      App.store.set(draftKey, data);
      const label = $('#wz-saved', ctx.el);
      if (label) label.innerHTML = '<i class="ti ti-device-floppy"></i> Draft saved';
    }, 500);

    function applyVisibility() {
      schema[step].fields.forEach((f) => $(`[data-wrap="${f.id}"]`, form)?.classList.toggle('hide', !visible(f, data)));
    }

    function renderStepper() {
      const s = steps();
      const pos = s.indexOf(step);
      $('#wz-steps', ctx.el).innerHTML = s.map((i, n) => `<div class="s${n < pos ? ' done' : n === pos ? ' on' : ''}" data-step="${i}" title="${esc(schema[i].title)}"></div>`).join('');
      const label = $('#wz-steplabel', form);
      if (label) label.textContent = `Step ${pos + 1} of ${s.length}`;
      $('#wz-files', ctx.el).classList.toggle('hide', !isLast());
      $('#wz-back', ctx.el).style.visibility = pos <= 0 ? 'hidden' : 'visible';
      $('#wz-next', ctx.el).innerHTML = isLast() ? `<i class="ti ti-send"></i>${id ? 'Save changes' : 'Submit report'}` : 'Next<i class="ti ti-arrow-right"></i>';
    }

    function render() {
      const sec = schema[step];
      form.innerHTML = `<div class="step-title"><div class="li-icon tone-brand"><i class="ti ti-${esc(sec.icon || 'forms')}"></i></div>
        <div><div class="faint small" id="wz-steplabel"></div><h2>${esc(sec.title)}</h2></div></div>
        ${sec.fields.map((f) => renderField(f, data[f.id])).join('')}`;
      applyVisibility();
      renderStepper();
      if (sec.id === 'handover') setupHandover();
    }

    /* Handover step: the last count left at this school, the list to count, and the three photos. */
    const hoCache = {};
    async function lastHandover() {
      const key = `${data.location}|${data.report_date}`;
      if (!(key in hoCache)) {
        try { hoCache[key] = (await api('report_handover', { query: { location: data.location, date: data.report_date, id: id || '' } })).handover; } catch { hoCache[key] = null; }
      }
      return hoCache[key];
    }
    function paintPhotos() {
      $$('[data-photo]', form).forEach((box) => {
        const fid = box.dataset.photo;
        const saved = existingPhotos[fid];
        const src = slotPhotos[fid] ? URL.createObjectURL(slotPhotos[fid]) : saved ? `file.php?id=${saved.id}${saved.thumb ? '&thumb=1' : ''}` : '';
        // capture opens the camera on phones, so the photo is taken there and then.
        box.innerHTML = `${src ? `<img class="photo-prev" src="${src}" alt="">` : ''}
          <label class="btn${src ? '' : ' primary'}"><input type="file" accept="image/*" capture="environment" class="sr" data-photo-input="${fid}">
            <i class="ti ti-camera"></i>${src ? 'Retake photo' : 'Take photo'}</label>`;
      });
    }
    async function setupHandover() {
      paintPhotos();
      const stockField = schema[step].fields.find((f) => f.id === 'stock');
      const box = $('[data-rows="stock"]', form);
      const listed = stockField.cols.find((c) => c.id === 'item').opts || [];
      // Every item is listed with a blank count, so each one has to be counted (0 if it isn't there).
      const blankList = (items) => items.map((item) => ({ item, count: '', note: '' }));
      const untouched = () => !(data.stock || []).some((r) => !isBlank(r.count) || r.note);
      if (!id && !data.stock?.length) rerenderRows(stockField, box, blankList(listed));
      const panel = document.createElement('div');
      panel.className = 'ho-box';
      panel.innerHTML = '<p class="faint small">Looking for the last handover at this school…</p>';
      $('.step-title', form).after(panel);
      const h = await lastHandover();
      if (!panel.isConnected) return; // moved to another step
      // Confirm takeover (inventory.js) opens over the report; the panel then shows the check.
      const paint = (x) => {
        panel.innerHTML = lastHandoverHtml(x);
        App.bindGallery(panel);
        $('[data-ho-takeover]', panel)?.addEventListener('click', () => App.takeoverStock({ school: { name: data.location }, count: x, mine: x.takeover?.mine }, async () => {
          delete hoCache[`${data.location}|${data.report_date}`];
          const again = await lastHandover();
          if (panel.isConnected) paint(again);
        }));
      };
      paint(h);
      // Start from the items left here last time (plus anything new on the list), unless counting has begun.
      if (!id && h?.stock?.length && untouched() && box.isConnected) {
        rerenderRows(stockField, box, blankList([...new Set([...h.stock.map((r) => r.item), ...listed])]));
      }
    }

    function rerenderRows(f, box, rows) {
      box.innerHTML = rowsHtml(f, rows.length ? rows : [{}]);
      data[f.id] = filledRows(rows);
      saveDraft();
    }
    const rowsField = (box) => schema[step].fields.find((x) => x.id === box.dataset.rows);

    const onEdit = (e) => {
      readStep(form, schema[step], data);
      applyVisibility();
      const wc = e.target.name && $(`[data-wc="${e.target.name}"]`, form);
      if (wc) {
        const f = schema[step].fields.find((x) => x.id === e.target.name);
        wc.innerHTML = wcText(f, data[f.id]);
        wc.classList.toggle('ok', wordCount(data[f.id]) >= f.min_words);
      }
      if (e.target.name === 'duties') renderStepper(); // ticking a duty adds or removes steps
      saveDraft();
    };
    form.addEventListener('input', onEdit);
    form.addEventListener('change', async (e) => {
      const shot = e.target.closest('[data-photo-input]');
      if (shot) {
        const file = shot.files[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) { toast('This needs a photo.', true); return; }
        const fid = shot.dataset.photoInput;
        slotPhotos[fid] = await App.compressImage(file);
        const wrap = $(`[data-wrap="${fid}"]`, form);
        wrap?.classList.remove('invalid');
        wrap?.querySelector('.err')?.remove();
        paintPhotos();
        return;
      }
      // "Other item (type it)…": swap the list for a box to type the item in.
      if (e.target.matches('select[data-col]') && e.target.value === OTHER) {
        const box = document.createElement('input');
        Object.assign(box, { type: 'text', maxLength: 80, placeholder: 'Type the item' });
        box.dataset.col = e.target.dataset.col;
        box.setAttribute('aria-label', e.target.getAttribute('aria-label') || '');
        e.target.replaceWith(box);
        box.focus();
        onEdit({ target: box });
        return;
      }
      onEdit(e);
      // Each device type has its own fault list.
      if (e.target.matches('[data-col="device"]')) {
        const box = e.target.closest('[data-rows]');
        const f = rowsField(box);
        rerenderRows(f, box, readRows(box, f));
      }
    });
    form.addEventListener('click', (e) => {
      const add = e.target.closest('[data-row-add]');
      const del = e.target.closest('[data-row-del]');
      if (!add && !del) return;
      const box = e.target.closest('[data-rows]');
      const f = rowsField(box);
      const rows = readRows(box, f);
      if (add) rows.push({});
      else rows.splice(+del.dataset.rowDel, 1);
      rerenderRows(f, box, rows);
      if (add) $$('[data-row]', box).pop()?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    form.addEventListener('submit', (e) => e.preventDefault());

    const go = (n) => { step = n; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    const move = (dir) => { const s = steps(); const pos = s.indexOf(step); go(s[Math.max(0, Math.min(s.length - 1, pos + dir))]); };
    $('#wz-back', ctx.el).addEventListener('click', (e) => { e.preventDefault(); readStep(form, schema[step], data); move(-1); });
    $('#wz-steps', ctx.el).addEventListener('click', (e) => {
      const dot = e.target.closest('[data-step]');
      if (!dot) return;
      const target = +dot.dataset.step;
      readStep(form, schema[step], data);
      if (target > step) {
        for (const i of steps().filter((x) => x >= step && x < target)) {
          const errs = validateStep(schema[i], data, vopts);
          if (Object.keys(errs).length) { if (i !== step) go(i); App.showErrors(form, errs); return; }
        }
      }
      go(target);
    });
    $('#wz-clear', ctx.el)?.addEventListener('click', async () => {
      if (!(await App.confirm('Start over?', 'Your saved draft will be cleared.', { ok: 'Clear draft', danger: true }))) return;
      App.store.del(draftKey);
      App.reroute();
    });

    $('#wz-next', ctx.el).addEventListener('click', async (e) => {
      e.preventDefault();
      readStep(form, schema[step], data);
      const errs = validateStep(schema[step], data, vopts);
      if (Object.keys(errs).length) { App.showErrors(form, errs); toast('Fill in the highlighted questions.', true); return; }
      if (!isLast()) { move(1); return; }
      for (const i of steps()) {
        const e2 = validateStep(schema[i], data, vopts);
        if (Object.keys(e2).length) { go(i); App.showErrors(form, e2); toast('Some answers need attention.', true); return; }
      }
      // Same rule as the server: a new report needs a photo of the day's work.
      // Handover photos taken on a lesson day count; they're only sent for steps the report still asks.
      const shots = Object.entries(slotPhotos).filter(([fid]) => steps().some((i) => schema[i].fields.some((f) => f.id === fid)));
      if (!id && !shots.length && !uploader.files().some((f) => f.type.startsWith('image/'))) {
        App.showErrors(filesCard, { photos: 'Add at least one photo of today’s work.' });
        filesCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
        toast('Add at least one photo of today’s work.', true);
        return;
      }
      try {
        const r = await App.busy(e.currentTarget, () => api('report_save', { data: { id, data }, files: [...uploader.files(), ...shots.map(([field, file]) => ({ field, file }))] }));
        submitted = true;
        if (!id) App.store.del(draftKey);
        toast(id ? 'Report updated' : 'Report submitted');
        App.go(id ? `reports/${r.id}` : '');
      } catch (err) {
        if (err.fields) {
          const fid = Object.keys(err.fields)[0];
          const si = schema.findIndex((s) => s.fields.some((f) => f.id === fid));
          if (si >= 0) { go(si); App.showErrors(form, err.fields); }
        }
        App.fail(err);
      }
    });
    go(steps()[0]);
  }

  /* ---------------------------------------------------------- report list */
  App.route('reports', (ctx) => reportsList(ctx), { title: 'Work reports', live: true });
  App.route('reports/:id', async (ctx) => { await reportsList(ctx); openReport(+ctx.params.id); }, { title: 'Work reports', nav: 'reports', live: true });

  const filterState = { from: '', to: '', user_id: '', location: '', finished: '', q: '' };

  async function reportsList(ctx) {
    const admin = isManagement();
    const staff = admin ? (await api('users_list')).items : [];
    const statuses = ['Yes – completed', 'Partially completed', 'No – not completed'];
    ctx.el.innerHTML = `
      <div class="page-head"><div><h1>${admin ? 'Work reports' : 'My reports'}</h1><p class="muted" id="rp-count"></p></div>
        <div class="actions">${admin ? '<a class="btn" href="#/staff-reports"><i class="ti ti-notes"></i>Read day by day</a><a class="btn" id="rp-export"><i class="ti ti-download"></i>Export CSV</a>' : ''}
          <a class="btn primary" href="#/report/new"><i class="ti ti-plus"></i>New report</a></div></div>
      <div class="filters" id="rp-filters">
        <input type="search" name="q" placeholder="Search answers, names…" value="${esc(filterState.q)}">
        ${admin ? `<select name="user_id">${App.opts(staff.map((s) => [s.id, s.name]), filterState.user_id, { placeholder: 'All staff' })}</select>` : ''}
        <select name="location">${App.opts(App.cfg.locations, filterState.location, { placeholder: 'All schools' })}</select>
        <select name="finished">${App.opts(statuses.map((s) => [s, finishedShort(s)]), filterState.finished, { placeholder: 'Any status' })}</select>
        <input type="date" name="from" value="${esc(filterState.from)}" aria-label="From date">
        <input type="date" name="to" value="${esc(filterState.to)}" aria-label="To date">
      </div>
      <div class="card" id="rp-list">${App.loading()}</div>`;
    const load = async () => {
      const r = await api('reports_list', { query: filterState });
      const items = r.items;
      $('#rp-count', ctx.el).textContent = `${items.length} report${items.length === 1 ? '' : 's'}`;
      const exp = $('#rp-export', ctx.el);
      if (exp) exp.href = App.apiUrl('reports_export', filterState);
      const box = $('#rp-list', ctx.el);
      if (!items.length) { box.innerHTML = App.empty('clipboard-off', 'No reports found', 'Try changing the filters, or submit today\'s report.'); return; }
      box.innerHTML = `<div class="table-wrap desktop-only"><table class="tbl"><thead><tr>
          <th>Date</th>${admin ? '<th>Staff</th>' : ''}<th>School</th><th>Work type</th><th>Tasks</th><th class="r">Classes</th><th class="r">Faulty</th><th>Flags</th><th></th></tr></thead><tbody>
          ${items.map((x) => `<tr class="click" data-id="${x.id}"><td class="num">${esc(fmtDate(x.report_date))}</td>
            ${admin ? `<td>${esc(x.user_name)}</td>` : ''}<td>${esc(x.location)}</td><td class="ellipsis">${esc(x.work_type)}</td>
            <td>${App.finishedPill(x.finished)}</td><td class="r num">${x.classes_taught || ''}</td>
            <td class="r num ${x.laptops_faulty > 0 ? 'bad' : ''}">${x.laptops_faulty || ''}</td>
            <td>${flags(x)} ${stockPill(x.stock_short)}</td><td class="faint">${x.files ? `<i class="ti ti-paperclip"></i>${x.files}` : ''}</td></tr>`).join('')}
          </tbody></table></div>
        <ul class="list mobile-only">${items.map((x) => `<li class="li" data-id="${x.id}">
          <div class="li-icon ${+x.stock_short ? 'tone-bad' : 'tone-brand'}"><i class="ti ti-${+x.stock_short ? 'package-off' : 'clipboard-text'}"></i></div>
          <div class="main-col"><div class="t">${admin ? esc(x.user_name) + ' · ' : ''}${esc(fmtDate(x.report_date))}</div>
          <div class="s">${+x.stock_short ? '<b class="bad">Stock short</b> · ' : ''}${esc(x.location)} · ${esc(x.work_type)}</div></div>${App.finishedPill(x.finished)}</li>`).join('')}</ul>`;
      $$('[data-id]', box).forEach((row) => row.addEventListener('click', () => openReport(+row.dataset.id)));
    };
    $('#rp-filters', ctx.el).addEventListener('input', App.debounce((e) => {
      if (e.target.name) filterState[e.target.name] = e.target.value;
      load().catch(App.fail);
    }, 350));
    ctx.refresh = () => load().catch(() => {});
    await load();
  }

  function flags(x) {
    const f = [];
    if (x.priority === 'Urgent' || x.priority === 'High') f.push(`<span class="pill ${x.priority === 'Urgent' ? 'bad' : 'out'}"><i class="ti ti-flag"></i>${esc(x.priority)}</span>`);
    if ((x.urgent || '').startsWith('Yes')) f.push('<span class="pill bad" title="Urgent request">Urgent</span>');
    if (x.complaint && x.complaint !== 'No complaint') f.push('<span class="pill bad">Complaint</span>');
    if (x.followup && x.followup !== 'No') f.push('<span class="pill info">Follow-up</span>');
    if (x.installation === 'Yes') f.push('<span class="pill brand">Install</span>');
    if (x.source === 'import') f.push('<span class="pill">Imported</span>');
    return f.join(' ');
  }

  /* -------------------------------------------------------- report drawer */
  async function openReport(id) {
    const el = App.drawer('Report', App.loading());
    let r;
    try { r = (await api('report_get', { query: { id } })).report; } catch (e) { App.closeTop(); App.fail(e); return; }
    const admin = isManagement();
    const fields = fieldsById();
    const d = r.data || {};
    const links = reportLinks(d);
    // The work note is shown first, so it's left out of the question list below.
    // The work note and the handover are shown first, so they're left out of the question list below.
    const secs = App.cfg.schema.filter((sec) => sec.id !== 'note' && sec.id !== 'handover').map((sec) => {
      // Field-level conditions only: older reports may hold answers for sections their duties no longer switch on.
      const rows = sec.fields.filter((f) => visible(f, d)).map((f) => {
        let v = d[f.id];
        if (f.type === 'rows') {
          return (v || []).map((row, i) => `<div class="row-card view"><div class="row-card-head"><b>${esc(row.device || 'Device')}${row.tag ? ' · ' + esc(row.tag) : ''}</b>
            <span class="pill ${deviceTone(row.status)}">${esc(row.status || '—')}</span></div>
            ${row.faults?.length ? `<div class="chips" style="margin-bottom:6px">${row.faults.map((x) => `<span class="pill">${esc(x)}</span>`).join('')}</div>` : ''}
            ${f.cols.filter((c) => !['device', 'tag', 'faults', 'status'].includes(c.id) && row[c.id] !== '' && row[c.id] !== undefined).map((c) =>
              `<div class="qa"><div class="q">${esc(c.label)}</div><div class="a">${esc(c.id === 'cost' ? App.money(row[c.id]) : row[c.id])}</div></div>`).join('')}</div>`).join('');
        }
        if (Array.isArray(v)) v = v.join(', ');
        if (v === '' || v === undefined || v === null) return '';
        const isLink = typeof v === 'string' && /^https?:\/\//i.test(v.trim());
        const val = isLink ? v.split(/\s+/).map((u) => /^https?:/.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a>` : esc(u)).join(' ') : esc(v);
        return `<div class="qa"><div class="q">${esc(f.label)}</div><div class="a">${val}</div></div>`;
      }).join('');
      return rows ? `<div class="sec-title">${esc(sec.title)}</div>${rows}` : '';
    }).join('');
    const extra = d._extra ? `<div class="sec-title">Other imported answers</div>${Object.entries(d._extra).map(([k, v]) =>
      `<div class="qa"><div class="q">${esc(k)}</div><div class="a">${esc(v)}</div></div>`).join('')}` : '';
    const canEdit = (admin || r.user_id == App.user.id) && !r.lock?.locked; // locked 2 hours after it was sent (editlock.js)
    $('.drawer-head h2', el).textContent = `${r.user_name} · ${fmtDate(r.report_date)}`;
    $('.drawer-body', el).innerHTML = `${r.user_id == App.user.id ? App.lockNote(r.lock) : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">${App.finishedPill(r.finished)}${flags(r)}${stockPill(d.stock_check?.short)}
        ${r.issues_closed == 1 ? '<span class="pill in"><i class="ti ti-check"></i>Handled</span>' : ''}</div>
      <dl class="kv" style="margin-bottom:6px"><dt>School</dt><dd>${esc(r.location)}</dd><dt>Did today</dt><dd>${esc(r.work_type)}</dd>
        <dt>Hours</dt><dd>${esc(d.check_in || '—')} – ${esc(d.check_out || '—')}</dd>
        <dt>Submitted</dt><dd>${esc(fmtDateTime(r.created_at))}${r.updated_at ? ` · edited ${esc(fmtDateTime(r.updated_at))}` : ''}</dd></dl>
      <div class="sr-notebox" style="margin-top:18px">${noteHtml(d, { highlights: false })}</div>
      <div id="rd-handover">${handoverHtml(d, r.handover_photos)}</div>
      <div class="sec-title">Photos and files</div><div id="rd-files">${App.gallery(r.attachments, { removable: canEdit })}</div>
      ${links.length ? `<div class="sec-title">Links (${links.length})</div>${linksHtml(links)}` : ''}
      ${r.expenses?.length ? `<div class="sec-title">Linked expenses</div>${r.expenses.map((x) => `<a class="li" href="#/txn/${x.id}" style="padding:8px 0;text-decoration:none;color:inherit"><div class="main-col"><div class="t">${esc(x.category)}</div><div class="s">${esc(fmtDate(x.txn_date))}</div></div><span class="amt out">${App.money(x.amount)}</span></a>`).join('')}` : ''}
      ${secs}${extra}`;
    App.bindGallery($('#rd-files', el));
    App.bindGallery($('#rd-handover', el));
    const foot = document.createElement('div');
    foot.className = 'drawer-foot';
    foot.innerHTML = `${admin ? `${isAdmin() ? '<button class="btn danger" id="rd-del"><i class="ti ti-trash"></i>Delete</button>' : ''}
        <button class="btn" id="rd-handled"><i class="ti ti-${r.issues_closed == 1 ? 'arrow-back-up' : 'check'}"></i>${r.issues_closed == 1 ? 'Reopen issues' : 'Mark handled'}</button>` : ''}
      ${canEdit ? `<a class="btn primary" href="#/report/${r.id}/edit"><i class="ti ti-edit"></i>Edit</a>` : App.lockButton(r.lock)}`;
    if (foot.querySelector('a, button')) el.appendChild(foot);
    App.bindLock(foot, r.lock, () => { App.closeTop(); openReport(r.id); });
    $('#rd-del', el)?.addEventListener('click', async () => {
      if (!(await App.confirm('Delete this report?', 'The report and its photos will be permanently removed.', { ok: 'Delete report', danger: true }))) return;
      try { await api('report_delete', { data: { id: r.id } }); App.closeAll(); toast('Report deleted'); App.current?.refresh?.(); } catch (e) { App.fail(e); }
    });
    $('#rd-handled', el)?.addEventListener('click', async () => {
      try { await api('report_issue_toggle', { data: { id: r.id, closed: r.issues_closed != 1 } }); App.closeAll(); toast(r.issues_closed == 1 ? 'Reopened' : 'Marked as handled'); App.current?.refresh?.(); } catch (e) { App.fail(e); }
    });
  }
  App.openReport = openReport;

  /* ------------------------------------------- staff reports: day by day */
  function feedCard(r) {
    const d = r.data || {};
    const links = reportLinks(d);
    const facts = reportFacts(d);
    const hours = d.check_in || d.check_out ? `${d.check_in || '—'} – ${d.check_out || '—'}` : '';
    const meta = [r.location, hours, r.work_type].filter(Boolean).map(esc).join(' · ');
    return `<article class="card sr-card">
      <header class="sr-head"><div class="avatar">${esc(App.initials(r.user_name))}</div>
        <div class="main-col"><a class="t" href="#/staff/${r.user_id}">${esc(r.user_name)}</a><div class="s">${meta}</div></div>
        <div class="sr-pills">${App.finishedPill(r.finished)}${flags(r)}${stockPill(d.stock_check?.short)}${r.late ? '<span class="pill out" title="Sent after the daily deadline">Late</span>' : ''}</div></header>
      ${facts.length ? `<div class="chips sr-facts">${facts.map(([i, t]) => `<span class="pill"><i class="ti ti-${i}"></i>${esc(t)}</span>`).join('')}</div>` : ''}
      ${noteHtml(d)}${pendingHtml(d)}<div class="sr-ho">${handoverHtml(d, r.handover_photos)}</div>
      ${r.attachments.length ? `<div class="sr-sec"><div class="sr-label">Photos and files (${r.attachments.length})</div><div class="sr-gal">${App.gallery(r.attachments)}</div></div>` : ''}
      ${links.length ? `<div class="sr-sec"><div class="sr-label">Links (${links.length})</div>${linksHtml(links)}</div>` : ''}
      <footer class="sr-foot"><span class="faint small">Sent ${esc(fmtDateTime(r.created_at))}${r.updated_at ? ' · edited' : ''}</span>
        <button class="btn sm" data-open="${r.id}"><i class="ti ti-file-text"></i>Full report</button></footer></article>`;
  }

  const dayLabel = (date) => {
    const long = App.parseDate(date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    if (date === App.cfg.today) return `Today · ${long}`;
    if (date === App.addDays(App.cfg.today, -1)) return `Yesterday · ${long}`;
    return long;
  };

  const FEED_RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7', 'Last 7 days'], ['30', 'Last 30 days']];
  const feedRange = (k) => {
    const t = App.cfg.today;
    if (k === 'today') return [t, t];
    if (k === 'yesterday') { const y = App.addDays(t, -1); return [y, y]; }
    return [App.addDays(t, k === '30' ? -29 : -6), t];
  };
  const feedState = { range: '7', from: '', to: '', user_id: '', location: '', q: '' };

  App.route('staff-reports', async (ctx) => {
    const staff = (await api('users_list')).items;
    if (feedState.range !== 'custom') [feedState.from, feedState.to] = feedRange(feedState.range);
    ctx.el.innerHTML = `
      <div class="page-head"><div><h1>Staff reports</h1><p class="muted" id="sr-count">What each person did and achieved, day by day.</p></div>
        <div class="actions"><a class="btn" href="#/reports"><i class="ti ti-table"></i>Table and export</a></div></div>
      <div style="margin-bottom:10px"><div class="seg scroll" id="sr-range">${FEED_RANGES.map(([k, l]) => `<button data-r="${k}" class="${k === feedState.range ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="filters" id="sr-filters">
        <input type="search" name="q" placeholder="Search what staff wrote…" value="${esc(feedState.q)}">
        <select name="user_id">${App.opts(staff.map((s) => [s.id, s.name]), feedState.user_id, { placeholder: 'All staff' })}</select>
        <select name="location">${App.opts(App.cfg.locations, feedState.location, { placeholder: 'All schools' })}</select>
        <input type="date" name="from" value="${esc(feedState.from)}" aria-label="From date">
        <input type="date" name="to" value="${esc(feedState.to)}" aria-label="To date">
      </div>
      <div id="sr-feed">${App.loading()}</div>`;

    const load = async () => {
      const { range, ...query } = feedState;
      const r = await api('reports_feed', { query });
      const people = new Set(r.items.map((x) => x.user_id)).size;
      $('#sr-count', ctx.el).textContent = `${plural(r.items.length, 'report')} from ${plural(people, 'person', 'people')} · ${fmtDate(r.from)}${r.from !== r.to ? ' – ' + fmtDate(r.to) : ''}`;
      const byDay = {};
      r.items.forEach((x) => { (byDay[x.report_date] ||= []).push(x); });
      const days = [...new Set([...Object.keys(byDay), ...Object.keys(r.missing || {})])].sort().reverse();
      const box = $('#sr-feed', ctx.el);
      if (!days.length) { box.innerHTML = App.empty('notes-off', 'No reports for these dates', 'Try a longer date range or clear the filters.'); return; }
      box.innerHTML = `<div class="sr-feed">${r.truncated ? '<p class="faint small">Showing the latest 400 reports. Pick fewer days to see the rest.</p>' : ''}
        ${days.map((day) => {
          const items = byDay[day] || [];
          const missing = r.missing?.[day] || [];
          return `<section class="sr-day"><div class="sr-day-head"><h2>${esc(dayLabel(day))}</h2><span class="muted small">${plural(items.length, 'report')}</span></div>
            ${missing.length ? `<div class="sr-missing"><i class="ti ti-alert-triangle"></i>${day === App.cfg.today ? 'Clocked in, no report yet:' : 'Clocked in but sent no report:'}
              ${missing.map((s) => `<a class="pill bad" href="#/staff/${s.id}">${esc(s.name)}</a>`).join('')}</div>` : ''}
            <div class="sr-list">${items.map(feedCard).join('')}</div></section>`;
        }).join('')}</div>`;
      $$('.sr-gal, .sr-ho', box).forEach((g) => App.bindGallery(g));
      $$('[data-open]', box).forEach((b) => b.addEventListener('click', () => openReport(+b.dataset.open)));
    };

    const filters = $('#sr-filters', ctx.el);
    const setRange = (k) => {
      feedState.range = k;
      $$('#sr-range button', ctx.el).forEach((b) => b.classList.toggle('on', b.dataset.r === k));
      if (k !== 'custom') {
        [feedState.from, feedState.to] = feedRange(k);
        $('[name="from"]', filters).value = feedState.from;
        $('[name="to"]', filters).value = feedState.to;
      }
    };
    $('#sr-range', ctx.el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]');
      if (!b) return;
      setRange(b.dataset.r);
      load().catch(App.fail);
    });
    filters.addEventListener('input', App.debounce((e) => {
      const n = e.target.name;
      if (!n) return;
      feedState[n] = e.target.value;
      if (n === 'from' || n === 'to') setRange('custom');
      load().catch(App.fail);
    }, 350));
    ctx.refresh = () => load().catch(() => {});
    await load();
  }, { title: 'Staff reports', manager: true, live: true });

  /** Overview card: today's reports as they come in, newest first. */
  App.renderTodayReports = async (box) => {
    let r;
    try { r = await api('reports_feed', { query: { from: App.cfg.today, to: App.cfg.today } }); } catch { box.innerHTML = App.empty('alert-triangle', 'Could not load today’s reports'); return; }
    if (!r.items.length) { box.innerHTML = App.empty('notes-off', 'No reports yet today', 'Reports show here as staff send them.'); return; }
    box.innerHTML = `<ul class="list">${r.items.map((x) => {
      const d = x.data || {};
      const nLinks = reportLinks(d).length;
      const imgs = x.attachments.filter((f) => f.mime?.startsWith('image/'));
      const text = String(d.achieved ?? '').trim() ? `<b>Achieved:</b> ${esc(d.achieved)}` : esc(d.work_done || x.work_type || '');
      return `<li class="li" data-report="${x.id}"><div class="avatar">${esc(App.initials(x.user_name))}</div>
        <div class="main-col"><div class="t">${esc(x.user_name)} <span class="faint">· ${esc(x.location)}</span></div>
          <div class="s sr-clamp">${text}</div>
          ${imgs.length || nLinks ? `<div class="sr-mini">${imgs.slice(0, 4).map((f) => `<img src="file.php?id=${f.id}${f.thumb ? '&thumb=1' : ''}" alt="" loading="lazy">`).join('')}
            ${imgs.length > 4 ? `<span class="faint small">+${imgs.length - 4}</span>` : ''}${nLinks ? `<span class="faint small"><i class="ti ti-link"></i>${nLinks}</span>` : ''}</div>` : ''}</div>
        ${stockPill(d.stock_check?.short)}${App.finishedPill(x.finished)}</li>`;
    }).join('')}</ul>`;
    $$('[data-report]', box).forEach((li) => li.addEventListener('click', () => openReport(+li.dataset.report)));
  };

  /* --------------------------------------------------------- issues board */
  App.route('issues', async (ctx) => {
    let showClosed = false;
    let from = App.addDays(App.cfg.today, -30);
    ctx.el.innerHTML = `<div class="page-head"><div><h1>Issues board</h1><p class="muted">Pulled from daily reports. Mark a card handled once it's sorted.</p></div>
      <div class="actions"><label class="small muted" style="display:flex;gap:6px;align-items:center">Since <input type="date" id="is-from" value="${from}" style="width:auto;height:34px"></label>
      <label class="opt"><input type="checkbox" id="is-closed"><span>Show handled</span></label></div></div><div id="is-board">${App.loading()}</div>`;
    const cols = [
      ['pending', 'Pending tasks', 'hourglass', 'c-out'], ['laptops', 'Device faults', 'device-laptop-off', 'c-bad'],
      ['people', 'Complaints and follow-ups', 'message-report', 'c-info'], ['urgent', 'Urgent requests', 'urgent', 'c-bad'],
    ];
    const load = async () => {
      const r = await api('issues', { query: { from, closed: showClosed ? 1 : '' } });
      $('#is-board', ctx.el).innerHTML = `<div class="board">${cols.map(([k, title, icon, tone]) => `
        <div class="col"><div class="col-head"><i class="ti ti-${icon}"></i>${esc(title)}<span class="badge count">${r.columns[k].length}</span></div>
        ${r.columns[k].length ? r.columns[k].map((x) => `<div class="tcard ${tone}" data-id="${x.id}" style="${x.issues_closed == 1 ? 'opacity:.6' : ''}">
          <div class="meta"><span>${esc(x.user_name)}</span><span>${x.priority === 'Urgent' || x.priority === 'High' ? `<span class="pill ${x.priority === 'Urgent' ? 'bad' : 'out'}" style="margin-right:4px"><i class="ti ti-flag"></i>${esc(x.priority)}</span>` : ''}${esc(fmtDate(x.report_date, false))}</span></div>
          <div style="font-weight:500;font-size:13px">${esc(x.location)}${k === 'laptops' && x.laptops_faulty > 0 ? ` · ${x.laptops_faulty} faulty` : ''}${x.tag ? ` · ${esc(x.tag)}` : ''}</div>
          ${x.note ? `<div class="note">${esc(x.note)}</div>` : ''}
          <div style="margin-top:6px;text-align:right"><button class="btn sm ghost" data-mkjob="${k}" title="Turn this into a job order"><i class="ti ti-clipboard-list"></i>Create job</button></div></div>`).join('') : '<p class="faint small" style="padding:6px">Nothing here.</p>'}</div>`).join('')}</div>`;
      $$('.tcard', ctx.el).forEach((c) => c.addEventListener('click', (e) => {
        const mk = e.target.closest('[data-mkjob]');
        if (!mk) { openReport(+c.dataset.id); return; }
        const x = r.columns[mk.dataset.mkjob].find((i) => i.id === +c.dataset.id);
        const kind = { pending: 'Pending task', laptops: 'Device fault', people: x.tag || 'Follow-up', urgent: 'Urgent request' }[mk.dataset.mkjob];
        App.editJob?.(null, { title: `${kind}: ${x.location}`.slice(0, 190), client_name: x.location, location: x.location,
          description: `${x.note || ''}\n\nFrom ${x.user_name}'s report on ${fmtDate(x.report_date)}.`.trim(), source_report_id: x.id,
          priority: mk.dataset.mkjob === 'urgent' ? 'urgent' : 'normal', assignees: [x.user_id] });
      }));
    };
    $('#is-closed', ctx.el).addEventListener('change', (e) => { showClosed = e.target.checked; load().catch(App.fail); });
    $('#is-from', ctx.el).addEventListener('change', (e) => { from = e.target.value || from; load().catch(App.fail); });
    ctx.refresh = () => load().catch(() => {});
    await load();
  }, { title: 'Issues', manager: true, live: true });
})();
