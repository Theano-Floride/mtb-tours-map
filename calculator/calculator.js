// Tour calculator: costs, price per rider, and an offer and email for the client.
// Every price starts empty. What the user types is stored only in this browser.
(() => {
  const KEY = 'mtb-tour-calculator-v1';
  const CURRENCIES = ['EUR','USD','GBP','CHF','CAD','AUD','NZD','SEK','NOK','DKK','PLN','CZK','HUF','RON','TRY','ZAR','JPY','MXN','BRL','CLP','COP','INR','NPR'];
  const DAY_TYPES = {
    shuttle: ['Guided MTB riding with shuttle', 'guided mountain bike riding with shuttle'],
    ebikeShuttle: ['Guided e-bike riding with shuttle', 'guided e-bike riding with shuttle'],
    mtb: ['Guided MTB tour, no shuttle', 'guided mountain bike touring'],
    ebike: ['Guided e-bike tour, no shuttle', 'guided e-bike touring'],
    park: ['Guided bike park day', 'guided bike park riding'],
    own: ['Other, write your own', ''],
  };

  // p: kept from tour to tour. q: this tour only.
  const blank = () => ({
    p: { currency:'EUR', guide:'', car:'', driver:'', mtb:'', ebike:'', accom:'', accomMode:'pp', air:'',
         max1:'', fee1:'', max2:'', fee2:'', fee3:'', admin:'', company:'', from:'', round:'0', pay:'', deposit:'', due:'', terms:'' },
    q: { pax:'', guide:'', guides:'', car:'', cars:'', driver:'', bike:'none', bikeDays:'', nights:'', air:'',
         name:'', dest:'', dates:'', hotel:'', range:'', private:false, extra:'',
         days:[{ type:'shuttle', n:'', text:'' }], costs:[] },
  });

  // Shown at ?sample. Every name and price here is made up.
  const sample = () => {
    const s = blank();
    Object.assign(s.p, { guide:'200', car:'100', driver:'100', mtb:'50', accom:'60', air:'80', fee3:'15', company:'Sample Trails', from:'Alex', round:'5', pay:'bank transfer', deposit:'30', due:'30' });
    Object.assign(s.q, { pax:'6', guide:'3', car:'3', driver:'3', bike:'mtb', bikeDays:'3', nights:'4', air:'2', name:'Sample client', dest:'the sample mountains',
      dates:'three days in May', private:true, extra:'Lunch on riding days', days:[{ type:'shuttle', n:'3', text:'' }], costs:[{ name:'Lunches', price:'15', qty:'3', per:'rider', show:false }] });
    return s;
  };

  let S = isSample ? sample() : blank();
  if (!isSample) try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    for (const g of ['p', 'q']) for (const k in S[g])
      if (typeof saved?.[g]?.[k] === typeof S[g][k] && Array.isArray(saved[g][k]) === Array.isArray(S[g][k])) S[g][k] = saved[g][k];
  } catch { /* nothing saved, or storage is off */ }
  const save = () => { if (isSample) return; try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* storage is off */ } };

  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' })[c]);
  const num = v => Math.max(0, parseFloat(v) || 0);
  const orOne = v => num(v) || 1;
  const txt = v => String(v ?? '').trim();
  const lines = v => txt(v).split('\n').map(txt).filter(Boolean);
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const join = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`;
  const moneyFormat = () => new Intl.NumberFormat('en-GB', { style:'currency', currency:S.p.currency, currencyDisplay:'narrowSymbol' });
  const money = n => moneyFormat().format(n);
  const symbol = () => moneyFormat().formatToParts(0).find(x => x.type === 'currency').value;

  /* ---------- calculation ---------- */
  function feeTier(pax) {
    if (num(S.p.max1) && pax <= num(S.p.max1)) return 0;
    if (num(S.p.max2) && pax <= num(S.p.max2)) return 1;
    return 2;
  }
  function calc() {
    const { p, q } = S, pax = Math.round(num(q.pax));
    const items = [
      { name:'Guide', qty:num(q.guide) * orOne(q.guides), price:p.guide },
      { name:'Shuttle vehicle', qty:num(q.car) * orOne(q.cars), price:p.car },
      { name:'Driver', qty:num(q.driver) * orOne(q.cars), price:p.driver },
    ];
    if (q.bike !== 'none') items.push({ name:q.bike === 'ebike' ? 'E-bike rental' : 'Mountain bike rental', qty:num(q.bikeDays) * pax, price:p[q.bike] });
    items.push(
      { name:p.accomMode === 'pp' ? 'Accommodation, per person' : 'Accommodation, whole group', qty:num(q.nights) * (p.accomMode === 'pp' ? pax : 1), price:p.accom },
      { name:'Airport transfer', qty:num(q.air), price:p.air },
      ...q.costs.filter(c => txt(c.name) || num(c.price)).map(c => ({ name:txt(c.name) || 'Other cost', qty:orOne(c.qty) * (c.per === 'rider' ? pax : 1), price:c.price })),
    );
    const used = items.filter(i => i.qty > 0);
    for (const i of used) { i.missing = txt(i.price) === ''; i.amount = i.qty * num(i.price); }
    const sub = used.reduce((a, i) => a + i.amount, 0);
    const tier = feeTier(pax), feePct = num([p.fee1, p.fee2, p.fee3][tier]), adminPct = num(p.admin);
    const fee = sub * feePct / 100, admin = sub * adminPct / 100, total = sub + fee + admin;
    const per = pax ? total / pax : 0, step = Number(p.round) || 0;
    // Work in whole cents first, so 150.0000001 doesn't round up to the next step.
    const cents = Math.round(per * 100) / 100;
    const offer = step > 0 ? Math.ceil(cents / step) * step : step < 0 ? Math.floor(cents / -step) * -step : cents;
    return { items:used, sub, tier, feePct, adminPct, fee, admin, total, pax, per, offer, offerTotal:step ? offer * pax : total,
             missing:used.filter(i => i.missing).map(i => i.name), ready:pax > 0 && offer > 0 };
  }

  /* ---------- offer, costs sheet and email ---------- */
  const programme = () => S.q.days.map(d => ({ n:num(d.n), text:d.type === 'own' ? txt(d.text) : DAY_TYPES[d.type]?.[1] })).filter(d => d.n && d.text);
  const groupText = r => txt(S.q.range) ? (/\p{L}{3,}/u.test(S.q.range) ? txt(S.q.range) : `${txt(S.q.range)} riders`) : r.pax ? count(r.pax, 'rider') : '';

  function offerBlocks(r) {
    const { p, q } = S, B = [], kv = (k, v) => { if (txt(v)) B.push({ t:'kv', k, v:txt(v) }); };
    const days = programme(), total = days.reduce((a, d) => a + d.n, 0);
    B.push({ t:'title', x:'Mountain bike tour' + (txt(q.dest) ? ` in ${txt(q.dest)}` : ''), sub:txt(p.company) ? `Offer from ${txt(p.company)}` : 'Offer' });
    B.push({ t:'h', x:'Tour details' });
    kv('Prepared for', q.name); kv('Destination', q.dest); kv('Dates', txt(q.dates) || 'To be agreed');
    kv('Group size', groupText(r)); kv('Riding', total ? count(total, 'day') : '');
    B.push({ t:'h', x:'Package' });
    B.push({ t:'price', k:'Price per person', v:r.ready ? money(r.offer) : 'Not ready yet' });
    const inc = days.map(d => `${count(d.n, 'day')} of ${d.text}`);
    if (num(q.car) && !S.q.days.some(d => num(d.n) && /shuttle/i.test(d.type))) inc.push(`${count(num(q.car), 'day')} of shuttle service`);
    if (q.bike !== 'none' && num(q.bikeDays)) inc.push(`${q.bike === 'ebike' ? 'E-bike' : 'Mountain bike'} rental for ${count(num(q.bikeDays), 'day')}`);
    if (num(q.nights)) inc.push(`${count(num(q.nights), 'night')} of accommodation${txt(q.hotel) ? ` at ${txt(q.hotel)}` : ''}`);
    if (num(q.air)) inc.push(count(num(q.air), 'airport transfer'));
    for (const c of q.costs) if (c.show && txt(c.name)) inc.push(cap(txt(c.name)));
    inc.push(...lines(q.extra));
    if (inc.length) B.push({ t:'p', x:'Included:' }, { t:'ul', items:inc });
    if (q.bike === 'none') B.push({ t:'p', x:'Bike rental is not included.' });
    if (q.private) B.push({ t:'p', x:'This is a private tour. Your group will not be combined with others.' });
    const dep = Math.min(100, num(p.deposit)), due = txt(p.due) === '' ? '' : num(p.due) ? `, due ${count(num(p.due), 'day')} before the tour starts` : ', due on the day the tour starts';
    const terms = [];
    if (txt(p.pay)) terms.push(`Payment by ${txt(p.pay)}`);
    if (dep) terms.push(`Deposit: ${dep}% of the package price, to confirm the booking`);
    if (dep < 100 && (dep || due)) terms.push(dep ? `Balance: the remaining ${Math.round((100 - dep) * 100) / 100}%${due}` : `Full payment${due}`);
    terms.push(...lines(p.terms));
    if (terms.length) B.push({ t:'h', x:'Payment and terms' }, { t:'ul', items:terms });
    if (txt(p.from) || txt(p.company)) B.push({ t:'p', x:[txt(p.from), txt(p.company)].filter(Boolean).join(', ') });
    return B;
  }

  function costRows(r) {
    const rows = r.items.map(i => ({ c:[i.name, String(Math.round(i.qty * 100) / 100), i.missing ? 'No price' : money(num(i.price)), money(i.amount)], none:i.missing }));
    rows.push({ c:['Costs', '', '', money(r.sub)] });
    if (r.feePct) rows.push({ c:[`Your fee (${r.feePct}%)`, '', '', money(r.fee)] });
    if (r.adminPct) rows.push({ c:[`Booking and admin fee (${r.adminPct}%)`, '', '', money(r.admin)] });
    rows.push({ c:['Total', '', '', money(r.total)], total:true });
    if (r.pax) {
      rows.push({ c:['Per rider', '', '', money(r.per)] });
      if (S.p.round !== '0') rows.push({ c:['Offer price per rider, rounded', '', '', money(r.offer)] }, { c:['Offer total, rounded', '', '', money(r.offerTotal)] });
    }
    return rows;
  }
  function costBlocks(r) {
    const B = [{ t:'title', x:'Tour costs', sub:'For internal use only' }];
    const kv = (k, v) => { if (txt(v)) B.push({ t:'kv', k, v:txt(v) }); };
    kv('Client', S.q.name); kv('Destination', S.q.dest); kv('Dates', S.q.dates); kv('Riders', r.pax || '');
    kv('Riding', join(programme().map(d => `${count(d.n, 'day')} of ${d.text}`)));
    kv('Prepared', new Date().toLocaleDateString('en-GB', { day:'numeric', month:'long', year:'numeric' }));
    if (r.missing.length) kv('Prices missing', join(r.missing));
    B.push({ t:'h', x:'Costs' }, { t:'table', head:['Item', 'Qty', 'Price', 'Amount'], rows:costRows(r) });
    return B;
  }

  function email(r) {
    const { p, q } = S, dest = txt(q.dest), total = programme().reduce((a, d) => a + d.n, 0), group = groupText(r);
    const what = `${total ? `${total}-day ` : ''}mountain bike tour${dest ? ` in ${dest}` : ''}${group ? ` for ${group}` : ''}${txt(q.dates) ? ` (${txt(q.dates)})` : ''}`;
    return {
      subject:`Mountain bike tour${dest ? ` in ${dest}` : ''}: our offer${txt(q.name) ? ` for ${txt(q.name)}` : ''}`,
      body:[`Dear ${txt(q.name) || '[client name]'},`, '',
        `Thank you for your interest in riding with us${dest ? ` in ${dest}` : ''}.`, '',
        `Please find attached our offer for a ${what}. It lists what is included, the price per person and the payment terms.`, '',
        'If you have any questions or would like to change something, just reply to this email.', '',
        'Kind regards,', txt(p.from) || '[your name]', ...(txt(p.company) ? [txt(p.company)] : [])].join('\n'),
    };
  }

  /* ---------- page ---------- */
  let mailEdited = false;
  function render() {
    const r = calc();
    document.querySelectorAll('.unit:not([data-unit="%"])').forEach(u => { u.dataset.unit = symbol(); });
    document.querySelectorAll('[data-tier]').forEach(e => e.classList.toggle('active', r.pax > 0 && r.feePct > 0 && +e.dataset.tier === r.tier));
    $('bikeDays').hidden = S.q.bike === 'none';
    $('rows').innerHTML = costRows(r).map(x => `<tr class="${x.total ? 'total' : x.none ? 'none' : ''}">${x.c.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
    const warn = !r.pax ? 'Add the number of riders to get a price per rider.'
      : r.missing.length ? `No price yet for: ${r.missing.join(', ')}. The total doesn't include ${r.missing.length > 1 ? 'them' : 'it'}.` : '';
    $('warn').hidden = !warn; $('warn').textContent = warn;
    $('pdfOffer').disabled = !r.ready;
    $('offerStatus').textContent = r.ready ? '' : 'Add riders and prices first.';
    $('pdfCosts').disabled = !r.items.length;
    $('doc').innerHTML = offerBlocks(r).map(b => ({
      title:() => `<h3>${esc(b.x)}</h3><p class="sub">${esc(b.sub)}</p>`,
      h:() => `<h4>${esc(b.x)}</h4>`,
      kv:() => `<p><b>${esc(b.k)}:</b> ${esc(b.v)}</p>`,
      price:() => `<div class="price"><span>${esc(b.k)}</span><b>${esc(b.v)}</b></div>`,
      p:() => `<p>${esc(b.x)}</p>`,
      ul:() => `<ul>${b.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`,
    })[b.t]()).join('');
    if (!mailEdited) { const m = email(r); $('mailSubject').value = m.subject; $('mailBody').value = m.body; }
  }

  const at = (list, i, f) => `data-list="${list}" data-i="${i}" data-f="${f}"`;
  function renderLists() {
    $('days').innerHTML = S.q.days.map((d, i) => `<div class="row day">
      <select ${at('days', i, 'type')} aria-label="Type of day">${Object.entries(DAY_TYPES).map(([k, v]) => `<option value="${k}"${k === d.type ? ' selected' : ''}>${v[0]}</option>`).join('')}</select>
      <input type="number" inputmode="numeric" min="0" step="any" placeholder="days" aria-label="Number of days" value="${esc(d.n)}" ${at('days', i, 'n')}>
      <button class="btn quiet x" type="button" data-remove="days" data-i="${i}" aria-label="Remove this type of day">×</button>
      ${d.type === 'own' ? `<input class="own" type="text" placeholder="e.g. guided hike-a-bike to the summit" aria-label="Describe this type of day" value="${esc(d.text)}" ${at('days', i, 'text')}>` : ''}
    </div>`).join('');
    $('costs').innerHTML = S.q.costs.map((c, i) => `<div class="row cost">
      <input class="title" type="text" placeholder="e.g. lift passes, lunch, insurance" aria-label="Name of the cost" value="${esc(c.name)}" ${at('costs', i, 'name')}>
      <button class="btn quiet x" type="button" data-remove="costs" data-i="${i}" aria-label="Remove this cost">×</button>
      <div class="unit"><input type="number" inputmode="decimal" min="0" step="any" aria-label="Price" value="${esc(c.price)}" ${at('costs', i, 'price')}></div>
      <input type="number" inputmode="numeric" min="0" step="any" placeholder="quantity" aria-label="Quantity, empty counts as 1" value="${esc(c.qty)}" ${at('costs', i, 'qty')}>
      <select style="grid-column:1/-1" aria-label="Price is for" ${at('costs', i, 'per')}><option value="group">For the whole group</option><option value="rider"${c.per === 'rider' ? ' selected' : ''}>For each rider</option></select>
      <label class="check"><input type="checkbox"${c.show ? ' checked' : ''} ${at('costs', i, 'show')}> List it in the offer, without the price</label>
    </div>`).join('');
  }
  const fields = [...document.querySelectorAll('[data-k]')].map(el => [el, ...el.dataset.k.split('.')]);
  const fill = () => { for (const [el, g, k] of fields) el.type === 'checkbox' ? el.checked = S[g][k] : el.value = S[g][k]; renderLists(); };

  const names = new Intl.DisplayNames('en', { type:'currency' });
  $('currency').innerHTML = CURRENCIES.map(c => `<option value="${c}">${c}, ${names.of(c)}</option>`).join('');
  for (const [el, g, k] of fields) el.addEventListener('input', () => { S[g][k] = el.type === 'checkbox' ? el.checked : el.value; save(); render(); });
  for (const id of ['days', 'costs']) {
    $(id).addEventListener('input', e => {
      const { i, f } = e.target.dataset;
      S.q[id][i][f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      if (f === 'type') { renderLists(); $(id).querySelector(`[data-i="${i}"][data-f="type"]`).focus(); }
      save(); render();
    });
    $(id).addEventListener('click', e => {
      const b = e.target.closest('[data-remove]');
      if (b) { S.q[id].splice(b.dataset.i, 1); renderLists(); save(); render(); }
    });
  }
  const add = (id, row) => { S.q[id].push(row); renderLists(); save(); render(); $(id).lastElementChild.querySelector('input,select').focus(); };
  $('addDay').addEventListener('click', () => add('days', { type:'shuttle', n:'', text:'' }));
  $('addCost').addEventListener('click', () => add('costs', { name:'', price:'', qty:'', per:'group', show:true }));

  const say = (el, msg) => { el.textContent = msg; clearTimeout(el.timer); el.timer = setTimeout(() => { el.textContent = ''; }, 5000); };
  // Both need a second tap, because what they clear can't be brought back.
  function clearButton(id, clear, done) {
    const b = $(id), label = b.textContent; let armed;
    b.addEventListener('click', () => {
      if (!armed) { b.textContent = 'Tap again to confirm'; armed = setTimeout(() => { armed = 0; b.textContent = label; }, 4000); return; }
      clearTimeout(armed); armed = 0; b.textContent = label;
      clear(); mailEdited = false; save(); fill(); render(); say($('clearStatus'), done);
    });
  }
  clearButton('newTour', () => { S.q = blank().q; }, 'Ready for a new tour.');
  clearButton('clearAll', () => { S = blank(); }, 'Everything is cleared.');

  const tab = mail => {
    $('paneDoc').hidden = mail; $('paneMail').hidden = !mail;
    $('tabDoc').setAttribute('aria-selected', !mail); $('tabMail').setAttribute('aria-selected', mail);
  };
  $('tabDoc').addEventListener('click', () => tab(false));
  $('tabMail').addEventListener('click', () => tab(true));
  for (const id of ['mailSubject', 'mailBody']) $(id).addEventListener('input', () => { mailEdited = true; });
  $('redoMail').addEventListener('click', () => { mailEdited = false; render(); });
  $('copyMail').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(`Subject: ${$('mailSubject').value}\n\n${$('mailBody').value}`); say($('mailStatus'), 'Copied.'); }
    catch { $('mailBody').select(); say($('mailStatus'), 'Could not copy. The message is selected, copy it yourself.'); }
  });

  /* ---------- PDF: A4 pages drawn on a canvas, so names in any alphabet print correctly ---------- */
  const FONT = 'Quicksand, Arial, sans-serif', GREEN = '#1d5a38', INK = '#1d2620', GREY = '#5a665d', LINE = '#d3ddd5';
  async function buildPdf(blocks) {
    try { await Promise.all(['400', '600'].map(w => document.fonts.load(`${w} 26px Quicksand`))); } catch { /* falls back to Arial */ }
    const W = 1240, H = 1754, M = 110, CW = W - 2 * M;
    let pages, ctx, y, fs, lh;
    const page = () => {
      const c = document.createElement('canvas'); c.width = W; c.height = H; ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.fillStyle = GREEN; ctx.fillRect(0, 0, W, 18);
      pages.push(c); y = 100;
    };
    const font = (weight, size, color) => { ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; };
    const room = h => { if (y + h > H - 70) page(); };
    const wrap = (text, max) => {
      const out = []; let cur = '';
      for (let word of String(text).split(/\s+/)) {
        if (cur && ctx.measureText(`${cur} ${word}`).width > max) { out.push(cur); cur = ''; }
        while (ctx.measureText(word).width > max) { let n = word.length; while (n > 1 && ctx.measureText(word.slice(0, n)).width > max) n--; out.push(word.slice(0, n)); word = word.slice(n); }
        cur = cur ? `${cur} ${word}` : word;
      }
      return cur ? [...out, cur] : out;
    };
    // Set the font again after room(): a new page has a new drawing context.
    const para = (text, x, max, gap) => {
      font(400, fs, INK);
      for (const l of wrap(text, max)) { room(lh); font(400, fs, INK); ctx.fillText(l, x, y + fs); y += lh; }
      y += gap;
    };
    const draw = {
      title(b) {
        ctx.textAlign = 'center';
        font(600, 44, GREEN); for (const l of wrap(b.x, CW)) { ctx.fillText(l, W / 2, y + 40); y += 54; }
        font(400, 26, GREY); for (const l of wrap(b.sub, CW)) { ctx.fillText(l, W / 2, y + 26); y += 34; }
        ctx.textAlign = 'left'; y += 14;
      },
      h(b) { room(150); y += 22; font(600, 30, GREEN); ctx.fillText(b.x, M, y + 28); y += 42; ctx.fillStyle = LINE; ctx.fillRect(M, y, CW, 2); y += 16; },
      kv(b) {
        font(600, fs, GREY); const kw = ctx.measureText(`${b.k}:  `).width;
        room(lh); font(600, fs, GREY); ctx.fillText(`${b.k}:`, M, y + fs); para(b.v, M + kw, CW - kw, 5);
      },
      price(b) {
        room(150); ctx.fillStyle = '#e8f1e6'; ctx.fillRect(M, y + 6, CW, 110);
        font(600, 30, INK); ctx.fillText(b.k, M + 32, y + 72);
        ctx.textAlign = 'right'; font(600, 50, GREEN); ctx.fillText(b.v, M + CW - 32, y + 79); ctx.textAlign = 'left'; y += 138;
      },
      p(b) { para(b.x, M, CW, 6); },
      ul(b) { for (const i of b.items) { room(lh); ctx.fillStyle = GREEN; ctx.beginPath(); ctx.arc(M + 9, y + fs * .66, 5, 0, 7); ctx.fill(); para(i, M + 34, CW - 34, 5); } y += 8; },
      table(b) {
        const right = [.62, .81, 1].map(f => M + CW * f);
        const row = (c, weight, size, color) => {
          font(weight, size, color); const name = wrap(c[0], CW * .5); room(name.length * lh + 16); font(weight, size, color);
          name.forEach((l, i) => ctx.fillText(l, M, y + size + i * lh));
          ctx.textAlign = 'right'; right.forEach((x, i) => ctx.fillText(c[i + 1], x, y + size)); ctx.textAlign = 'left';
          y += name.length * lh + 8; ctx.fillStyle = LINE; ctx.fillRect(M, y, CW, 1); y += 8;
        };
        row(b.head, 600, fs - 3, GREY);
        for (const x of b.rows) row(x.c, x.total ? 600 : 400, x.total ? fs + 4 : fs, x.total ? GREEN : INK);
      },
    };
    // Try smaller text before using a second page.
    for ([fs, lh] of [[26, 36], [24, 32], [22, 29]]) { pages = []; page(); for (const b of blocks) draw[b.t](b); if (pages.length === 1) break; }
    const pdf = new window.jspdf.jsPDF({ unit:'mm', format:'a4' });
    pages.forEach((c, i) => { if (i) pdf.addPage(); pdf.addImage(c.toDataURL('image/jpeg', .93), 'JPEG', 0, 0, 210, 297); });
    return pdf.output('blob');
  }
  function pdfButton(id, blocks, title) {
    const b = $(id), status = b.parentElement.querySelector('.status');
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        const blob = await buildPdf(blocks(calc())), client = txt(S.q.name).replace(/[^\p{L}\p{N} ._-]/gu, '');
        const url = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = url; a.download = `${title}${client ? ` - ${client}` : ''}.pdf`; document.body.append(a); a.click(); a.remove();
        clearTimeout(status.timer);
        if (status.url) URL.revokeObjectURL(status.url);
        status.url = url;
        status.innerHTML = `Saved. <a href="${url}" target="_blank" rel="noopener">Open the PDF</a>`;
      } catch { say(status, 'Could not make the PDF. Reload the page and try again.'); }
      b.disabled = false;
    });
  }
  pdfButton('pdfOffer', offerBlocks, 'Tour offer');
  pdfButton('pdfCosts', costBlocks, 'Tour costs');

  fill();
  render();
})();
