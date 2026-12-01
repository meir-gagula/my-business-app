'use strict';
/* העסק שלי - שעות, תשלומים מכללית, וכמה להעביר לחשבון המשפחתי. כל הנתונים על המכשיר בלבד. */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => ymd(new Date());
const r2 = n => Math.round((n || 0) * 100) / 100;
const money = n => Math.round(n || 0).toLocaleString('he-IL') + ' ₪';
const num = v => { const x = parseFloat(String(v).replace(/,/g, '')); return isFinite(x) ? x : 0; };
const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const mLabel = k => { const [y, m] = k.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; };
const fmtDate = s => { if (!s) return ''; const [y, m, d] = s.split('-'); return `${d}/${m}/${y}`; };
const addMonths = (k, n) => { const [y, m] = k.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 864e5);
const endOfMonth = k => { const [y, m] = k.split('-').map(Number); return ymd(new Date(y, m, 0)); };
let toastT;
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), 2600); }

/* ---------- אחסון ---------- */
let _db;
const STORES = ['shifts', 'expenses', 'invoices', 'custom', 'moves', 'payments'];
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('bizdb', 3);
    r.onupgradeneeded = () => { const d = r.result; STORES.forEach(s => { if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id', autoIncrement: true }); }); if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv'); };
    r.onsuccess = () => { _db = r.result; _db.onversionchange = () => { _db.close(); location.reload(); }; res(); };
    r.onblocked = () => { const m = $('#main'); if (m) m.textContent = 'האפליקציה פתוחה גם בחלון אחר. סגור אותה לגמרי ופתח מחדש.'; };
    r.onerror = () => rej(r.error);
  });
}
const tx = (s, m = 'readonly') => _db.transaction(s, m).objectStore(s);
const rq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const dbAll = s => rq(tx(s).getAll());
const dbPut = (s, o) => rq(tx(s, 'readwrite').put(o));
const dbDel = (s, id) => rq(tx(s, 'readwrite').delete(id));
const kvGet = async (k, d) => { const v = await rq(tx('kv').get(k)); return v === undefined ? d : v; };
const kvSet = (k, v) => rq(tx('kv', 'readwrite').put(v, k));
const kvDel = k => rq(tx('kv', 'readwrite').delete(k));

const DEF = { rate: 170, vat: 18, credit: 45, buffer: 2, base: 2.25, kids: 4.5, gradYear: 2026, babyMonth: '', reserve2026: false, summitUrl: '' };
const D = { shifts: [], payments: [], moves: [], st: { ...DEF }, active: null, finals: {}, bank: null, lastBackup: null };
async function load() {
  D.shifts = await dbAll('shifts'); D.payments = await dbAll('payments'); D.moves = await dbAll('moves');
  D.st = { ...DEF, ...(await kvGet('settings2', {})) };
  D.active = await kvGet('active', null);
  D.finals = await kvGet('finals', {});
  D.bank = await kvGet('bank2', null);
  D.lastBackup = await kvGet('lastBackup', null);
}

/* ---------- מס, ביטוח לאומי ובריאות (מדרגות חודשיות 2026, לפי הסיכום - לאמת עם רו"ח) ---------- */
const TAX_BR = [[7010, .10], [10060, .14], [19000, .20], [25100, .31], [46690, .35], [60130, .47], [Infinity, .50]];
const POINT = 242;
const BL_BR = [[7703, .0447, .0323], [51910, .1283, .0517]];
function reserveFor(I, pts) {
  if (I <= 0) return { tax: 0, bl: 0, health: 0, total: 0 };
  let bl = 0, health = 0, prev = 0;
  for (const [cap, b, h] of BL_BR) { const part = Math.max(0, Math.min(I, cap) - prev); bl += part * b; health += part * h; prev = cap; }
  const taxable = I - 0.52 * bl;
  let tax = 0; prev = 0;
  for (const [cap, r] of TAX_BR) { const part = Math.max(0, Math.min(taxable, cap) - prev); tax += part * r; prev = cap; if (taxable <= cap) break; }
  tax = Math.max(0, tax - pts * POINT);
  return { tax, bl, health, total: tax + bl + health };
}
function pointsAt(dateStr) {
  const st = D.st, y = Number(dateStr.slice(0, 4));
  let p = num(st.base) + num(st.kids);
  const g = Number(st.gradYear); if (g && y > g && y <= g + 3) p += 1;
  if (st.babyMonth && dateStr.slice(0, 7) >= st.babyMonth) p += 2.5;
  if (st.reserve2026 && y === 2027) p += 2;
  return p;
}
/* סכום בבנק (כולל מע"מ) -> פירוק */
function split(amount, dateStr, before = 0) {
  const st = D.st, net = amount / (1 + st.vat / 100), vat = amount - net, pts = pointsAt(dateStr);
  const res = reserveFor(before + net, pts).total - reserveFor(before, pts).total;
  const buf = net * st.buffer / 100;
  return { amount, net, vat, reserve: res + buf, buf, transfer: amount - vat - res - buf, pts };
}
function payCalc(p) {
  const m = p.date.slice(0, 7);
  const before = D.payments.filter(x => x.date.slice(0, 7) === m && (x.date < p.date || (x.date === p.date && x.id < p.id))).reduce((a, x) => a + x.amount / (1 + D.st.vat / 100), 0);
  return split(p.amount, p.date, before);
}

/* ---------- שעות ---------- */
const TYPES = ['מרפאה', 'ברצף (בין מרפאות)', 'נסיעה'];
function rawHours(s) {
  if (!s.start || !s.end) return 0;
  const [a, b] = s.start.split(':').map(Number), [c, d] = s.end.split(':').map(Number);
  const m = (c * 60 + d) - (a * 60 + b); return m > 0 ? m / 60 : 0;
}
const paidHours = s => { const h = rawHours(s); return s.type === 'נסיעה' && h <= 0.5 ? 0 : h; };
function monthHours(k) {
  const sh = D.shifts.filter(s => s.date.startsWith(k));
  return { all: sh.reduce((a, s) => a + paidHours(s), 0), pending: sh.filter(s => !s.approved).reduce((a, s) => a + paidHours(s), 0), n: sh.length };
}
const expectedPay = k => addDays(endOfMonth(k), D.st.credit);
function forecast(k) {
  const h = monthHours(k).all, bank = h * D.st.rate * (1 + D.st.vat / 100), date = expectedPay(k);
  return { h, bank, date, latest: addDays(date, 45), ...split(bank, date) };
}
const paidFor = k => D.payments.find(p => p.forMonth === k);
function unpaidMonths() {
  const t = todayStr().slice(0, 7), out = [];
  for (let i = -6; i <= 0; i++) { const k = addMonths(t, i); if (monthHours(k).all > 0 && !paidFor(k)) out.push(k); }
  return out;
}

/* ---------- קופות ומצב החשבון ---------- */
const MOVE = { draw: 'העברה לעובר ושב', vat: 'תשלום מע"מ', tax: 'תשלום מקדמה / ביטוח לאומי / מס שנתי', exp: 'הוצאה מחשבון העסק', dep: 'הפקדה לחשבון העסק' };
function piles() {
  const sum = (a, f) => a.reduce((x, i) => x + f(i), 0), mv = t => sum(D.moves.filter(m => m.type === t), m => m.amount);
  const calc = D.payments.map(p => ({ p, c: payCalc(p) }));
  const vatPile = sum(calc, x => x.c.vat) - mv('vat');
  let taxRes = 0; const byYear = {};
  calc.forEach(({ p, c }) => { const y = p.date.slice(0, 4); byYear[y] = (byYear[y] || 0) + c.reserve; });
  const release = [];
  for (const y in byYear) { if (D.finals[y] != null) { taxRes += D.finals[y]; release.push({ y, saved: byYear[y], final: D.finals[y] }); } else taxRes += byYear[y]; }
  const taxPile = taxRes - mv('tax');
  const computed = sum(D.payments, p => p.amount) - mv('draw') - mv('vat') - mv('tax') - mv('exp') + mv('dep');
  const required = Math.max(0, vatPile) + Math.max(0, taxPile);
  const balance = D.bank != null ? D.bank.amount : computed;
  return { vatPile, taxPile, required, computed, balance, diff: balance - required, release };
}

/* ---------- תזכורות ---------- */
function vatDue(from) { // 15 במרץ, מאי, יולי, ספטמבר, נובמבר, ינואר
  const out = []; let k = from.slice(0, 7);
  for (let i = 0; i < 14; i++) { const kk = addMonths(k, i), m = Number(kk.split('-')[1]); if (m % 2 === 1) out.push(`${kk}-15`); }
  return out;
}
function tasks() {
  const t = todayStr(), out = [];
  unpaidMonths().forEach(k => { const f = forecast(k); if (t >= f.date) out.push({ d: f.date, cls: 'warn', text: `האם נכנס התשלום על ${mLabel(k)}?`, act: 'newPay', id: k, btn: 'נכנס תשלום' }); });
  D.payments.forEach(p => {
    const c = payCalc(p);
    if (!p.transferred) out.push({ d: p.date, cls: 'ok', text: `להעביר ${money(c.transfer)} לעובר ושב`, act: 'openPay', id: p.id, btn: 'לפרטים' });
    if (!p.invoiced) { const due = addDays(p.date, 14); out.push({ d: due, cls: daysBetween(t, due) <= 3 ? 'bad' : 'warn', text: `להוציא חשבונית ב-Summit עד ${fmtDate(due)}`, act: 'openPay', id: p.id, btn: 'נתונים' }); }
  });
  const prev = addMonths(t.slice(0, 7), -1);
  [prev, t.slice(0, 7)].forEach(k => { const mh = monthHours(k); if (mh.pending > 0 && (k < t.slice(0, 7) || daysBetween(t, endOfMonth(k)) <= 3)) out.push({ d: endOfMonth(k), cls: 'warn', text: `לקבל אישור שעות מהמנהלת על ${mLabel(k)} (${r2(mh.pending)} ש' ממתינות)`, act: 'tab', id: 'hours', btn: 'לשעות' }); });
  const v = vatDue(t).find(d => d >= t); if (v && daysBetween(t, v) <= 10) out.push({ d: v, cls: 'warn', text: `מע"מ דו-חודשי עד ${fmtDate(v)}: לוודא עם רו"ח כמה לשלם, ולבדוק שהכסף בחשבון העסק`, act: 'tab', id: 'money', btn: 'בדיקת מצב' });
  if (!D.lastBackup || daysBetween(D.lastBackup, t) >= 14) out.push({ d: t, cls: '', text: 'לגבות את הנתונים (פעם בשבועיים)', act: 'export', btn: 'גיבוי' });
  return out.sort((a, b) => a.d.localeCompare(b.d));
}

/* ---------- ממשק ---------- */
const TABS = [['home', '🏠', 'היום'], ['hours', '⏱', 'שעות'], ['money', '💰', 'כסף'], ['more', '⚙️', 'עוד']];
const S = { tab: 'home', month: todayStr().slice(0, 7), form: null };
function renderNav() { $('#nav').innerHTML = TABS.map(([k, i, l]) => `<button data-tab="${k}" class="${S.tab === k ? 'on' : ''}"><b>${i}</b>${l}</button>`).join(''); }
function render() {
  renderNav();
  $('#title').textContent = TABS.find(t => t[0] === S.tab)[2];
  $('#main').innerHTML = ({ home: viewHome, hours: viewHours, money: viewMoney, more: viewMore })[S.tab]();
  window.scrollTo(0, 0);
}
const copyBtn = v => `<button class="btn sec sm" data-act="copy" data-id="${esc(v)}">העתק</button>`;

/* --- היום --- */
function viewHome() {
  const t = todayStr(), a = D.active, um = unpaidMonths(), next = um.length ? forecast(um[0]) : null, tk = tasks();
  return `
  <div class="card"><h2>${a ? 'משמרת פעילה' : 'משמרת'}</h2>
  ${a ? `<p>התחלת ב-${a.start}${a.clinic ? ` ב${esc(a.clinic)}` : ''}</p><button class="btn acc" data-act="stop" style="width:100%">סיימתי</button>` :
      `<label for="c0">מרפאה</label><input id="c0" list="clinics" placeholder="שם המרפאה"><datalist id="clinics">${[...new Set(D.shifts.map(s => s.clinic).filter(Boolean))].map(c => `<option value="${esc(c)}">`).join('')}</datalist>
      <div class="row" style="margin-top:10px"><button class="btn" data-act="start" data-id="מרפאה">התחלתי במרפאה</button><button class="btn sec" data-act="start" data-id="נסיעה">התחלתי נסיעה</button></div>`}
  </div>
  ${next ? `<div class="card"><h2>התשלום הבא: ${mLabel(um[0])}</h2>
    <div class="mut">צפוי בערך ב-${fmtDate(next.date)} (${daysBetween(t, next.date) > 0 ? `בעוד ${daysBetween(t, next.date)} ימים` : 'הגיע המועד'}). במקרה הגרוע, לפי החוזה, עד ${fmtDate(next.latest)}.</div>
    <div class="row" style="margin-top:8px"><div><div class="mut">שעות</div><b>${r2(next.h)}</b></div><div><div class="mut">ייכנס לבנק</div><b>${money(next.bank)}</b></div><div><div class="mut">תוכל להעביר</div><b class="big">${money(next.transfer)}</b></div></div></div>` :
      '<div class="card"><h2>התשלום הבא</h2><p class="mut">עוד אין שעות שמחכות לתשלום.</p></div>'}
  <div class="card"><h2>מה לעשות</h2>${tk.length ? tk.map(x => `<div class="item"><div class="l">${esc(x.text)}</div><div class="r"><button class="btn sec sm" data-act="${x.act}" data-id="${esc(x.id ?? '')}">${x.btn}</button></div></div>`).join('') : '<p class="mut">אין משימות כרגע.</p>'}</div>
  <div class="note">התזכורות מופיעות כשהאפליקציה פתוחה. כדי לקבל התראה גם כשהיא סגורה, ייצא אותן ליומן הטלפון במסך "עוד".</div>`;
}

/* --- שעות --- */
function monthNav() { return `<div class="row" style="margin-bottom:10px"><button class="btn sec sm" data-act="mprev" style="flex:0" aria-label="חודש קודם">›</button><b style="text-align:center">${mLabel(S.month)}</b><button class="btn sec sm" data-act="mnext" style="flex:0" aria-label="חודש הבא">‹</button></div>`; }
function shiftForm(s) {
  s = s || { date: todayStr(), start: '', end: '', clinic: '', type: 'מרפאה', approved: false };
  return `<div class="card"><h2>${s.id ? 'עריכת משמרת' : 'משמרת חדשה'}</h2>
  <label>תאריך</label><input type="date" id="f_date" value="${s.date}">
  <div class="row"><div><label>התחלה</label><input type="time" id="f_start" value="${s.start}"></div><div><label>סיום</label><input type="time" id="f_end" value="${s.end || ''}"></div></div>
  <label>מרפאה / מקום</label><input id="f_clinic" value="${esc(s.clinic)}">
  <label>סוג</label><select id="f_type">${TYPES.map(t => `<option ${t === s.type ? 'selected' : ''}>${t}</option>`).join('')}</select>
  <div class="mut" style="margin-top:6px">נסיעה נספרת כשעות עבודה רק אם היא מעל 30 דקות. ברצף נספר תמיד.</div>
  <label><input type="checkbox" id="f_appr" ${s.approved ? 'checked' : ''}> אושר ע"י המנהלת</label>
  <div class="row"><button class="btn" data-act="saveShift" data-id="${s.id || ''}">שמור</button><button class="btn sec" data-act="cancel">ביטול</button>${s.id ? `<button class="btn danger" data-act="delShift" data-id="${s.id}">מחק</button>` : ''}</div></div>`;
}
function viewHours() {
  if (S.form && S.form.kind === 'shift') return shiftForm(S.form.data);
  const list = D.shifts.filter(s => s.date.startsWith(S.month)).sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start));
  const mh = monthHours(S.month), dayTot = {};
  list.forEach(s => dayTot[s.date] = (dayTot[s.date] || 0) + paidHours(s));
  let last = '';
  const rows = list.map(s => {
    const head = s.date !== last ? `<div class="mut" style="padding-top:10px"><b>${fmtDate(s.date)}</b> · ${r2(dayTot[s.date])} שעות לתשלום</div>` : ''; last = s.date;
    const ph = paidHours(s), raw = rawHours(s);
    const pill = s.type === 'נסיעה' && ph === 0 && raw > 0 ? '<span class="pill">לא נספר (עד 30 דק\')</span>' : `<span class="pill ${s.approved ? 'ok' : 'warn'}">${s.approved ? 'אושר' : 'ממתין לאישור'}</span>`;
    return head + `<div class="item" data-act="editShift" data-id="${s.id}" role="button" tabindex="0"><div class="l">${esc(s.clinic || s.type)}<div class="mut">${s.start}–${s.end || '...'} · ${esc(s.type)}</div></div><div class="r"><b>${r2(ph)}</b> ש'<div>${pill}</div></div></div>`;
  }).join('');
  return monthNav() + `<button class="btn" data-act="newShift" style="width:100%;margin-bottom:12px">+ הוספת משמרת ידנית</button>
  <div class="card"><div class="row"><div><div class="mut">שעות לתשלום</div><b>${r2(mh.all)}</b></div><div><div class="mut">מתוכן ממתינות לאישור</div><b>${r2(mh.pending)}</b></div><div><div class="mut">צפוי לפני מע"מ</div><b>${money(mh.all * D.st.rate)}</b></div></div></div>
  <div class="card">${list.length ? rows : '<p class="mut">אין משמרות בחודש הזה.</p>'}</div>`;
}

/* --- כסף --- */
function payForm(d) {
  const um = unpaidMonths(), k = d.forMonth || um[0] || addMonths(todayStr().slice(0, 7), -1), f = forecast(k);
  return `<div class="card"><h2>נכנס תשלום מכללית</h2>
  <label>תאריך שהכסף נכנס</label><input type="date" id="p_date" value="${d.date || todayStr()}">
  <label>עבור חודש</label><input type="month" id="p_for" value="${k}">
  <label>הסכום שנכנס לחשבון העסק (כמו שמופיע בבנק)</label><input id="p_amt" inputmode="decimal" value="${d.amount ?? ''}" placeholder="${f.bank ? 'צפוי כ-' + Math.round(f.bank) : ''}">
  <div class="row" style="margin-top:12px"><button class="btn" data-act="savePay" data-id="${d.id || ''}">חשב</button><button class="btn sec" data-act="cancel">ביטול</button>${d.id ? `<button class="btn danger" data-act="delPay" data-id="${d.id}">מחק</button>` : ''}</div></div>`;
}
function payCard(p, open) {
  const c = payCalc(p), f = monthHours(p.forMonth).all > 0 ? forecast(p.forMonth) : null, diff = f ? p.amount - f.bank : 0;
  const desc = `שירותי רפואה ${mLabel(p.forMonth)}${f ? `, ${r2(f.h)} שעות` : ''}`;
  return `<div class="card"><div class="row"><h2 style="margin:0">${mLabel(p.forMonth)}</h2><span class="mut" style="text-align:end">נכנס ${fmtDate(p.date)}</span></div>
  <table style="margin-top:8px"><tr><td>נכנס לבנק</td><td class="n">${money(c.amount)}</td></tr>
  <tr><td>מע"מ, נשאר בעסק</td><td class="n">${money(-c.vat)}</td></tr>
  <tr><td>מס, ביטוח לאומי ובריאות, נשאר בעסק${c.buf ? ` (כולל כרית ${D.st.buffer}%)` : ''}</td><td class="n">${money(-c.reserve)}</td></tr>
  <tr><td><b>להעביר לעובר ושב</b></td><td class="n"><b class="big">${money(c.transfer)}</b></td></tr></table>
  <div class="mut">לפי ${c.pts} נקודות זיכוי.${f && Math.abs(diff) > 50 ? ` <span class="pill warn">שונה מהצפוי ב-${money(diff)}</span> כדאי לבדוק מול הפירוט של כללית.` : ''}</div>
  <div class="row" style="margin-top:10px">${p.transferred ? '<span class="pill ok">הועבר ✓</span>' : `<button class="btn acc" data-act="transferred" data-id="${p.id}">העברתי ${money(c.transfer)}</button>`}
  ${p.invoiced ? '<span class="pill ok">חשבונית הוצאה ✓</span>' : `<button class="btn sec" data-act="toggleInv" data-id="${p.id}">חשבונית ל-Summit</button>`}</div>
  ${open && !p.invoiced ? `<div class="note" style="margin-top:10px"><b>להעתקה ל-Summit</b>, עד ${fmtDate(addDays(p.date, 14))}:
    <div class="copy"><span>תיאור: ${esc(desc)}</span>${copyBtn(desc)}</div>
    <div class="copy"><span>לפני מע"מ: ${r2(c.net)}</span>${copyBtn(r2(c.net))}</div>
    <div class="copy"><span>מע"מ: ${r2(c.vat)}</span>${copyBtn(r2(c.vat))}</div>
    <div class="copy"><span>סה"כ: ${r2(c.amount)}</span>${copyBtn(r2(c.amount))}</div>
    ${summitLink()}<button class="btn" data-act="invoiced" data-id="${p.id}" style="width:100%">הוצאתי חשבונית</button></div>` : ''}
  <div style="margin-top:6px"><button class="btn sec sm" data-act="editPay" data-id="${p.id}">עריכה</button></div></div>`;
}
function summitLink() { const u = (D.st.summitUrl || '').trim(); return u.startsWith('https://') ? `<a class="btn sec" style="display:block;text-align:center;text-decoration:none;margin:6px 0" href="${esc(u)}" target="_blank" rel="noopener noreferrer">פתח את Summit ↗</a>` : ''; }
function moveForm() {
  return `<div class="card"><h2>תנועה בחשבון העסק</h2>
  <label>סוג</label><select id="m_type">${Object.entries(MOVE).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
  <label>תאריך</label><input type="date" id="m_date" value="${todayStr()}">
  <label>סכום</label><input id="m_amt" inputmode="decimal">
  <label>הערה</label><input id="m_note">
  <div class="row" style="margin-top:12px"><button class="btn" data-act="saveMove">שמור</button><button class="btn sec" data-act="cancel">ביטול</button></div></div>`;
}
function viewMoney() {
  if (S.form && S.form.kind === 'pay') return payForm(S.form.data || {});
  if (S.form && S.form.kind === 'move') return moveForm();
  const pl = piles(), pays = [...D.payments].sort((a, b) => b.date.localeCompare(a.date));
  const status = pl.diff >= 1 ? `<div class="note ok">✅ תקין. יש עודף של <b>${money(pl.diff)}</b> שאפשר להעביר לעובר ושב.</div>` : pl.diff <= -1 ? `<div class="note warn">⚠️ חסרים <b>${money(-pl.diff)}</b> בחשבון העסק. כדאי להחזיר אותם לפני תשלום המע"מ או המס הבא.</div>` : '<div class="note ok">✅ תקין. בחשבון בדיוק מה שצריך.</div>';
  const last = [...D.moves].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  return `<button class="btn acc" data-act="newPay" style="width:100%;margin-bottom:12px">💰 נכנס תשלום מכללית</button>
  ${pays.slice(0, 3).map(p => payCard(p, S.openInv === p.id)).join('') || '<div class="card"><p class="mut">עוד לא נכנסו תשלומים. כשייכנס, לחץ על הכפתור למעלה.</p></div>'}
  <div class="card"><h2>חייב להישאר בחשבון העסק</h2>
  <table><tr><td>מע"מ עד הדיווח הבא</td><td class="n">${money(Math.max(0, pl.vatPile))}</td></tr>
  <tr><td>מס, ביטוח לאומי ובריאות</td><td class="n">${money(Math.max(0, pl.taxPile))}</td></tr>
  <tr><td><b>סה"כ</b></td><td class="n"><b>${money(pl.required)}</b></td></tr></table>
  <label for="bal">בדיקת מצב: כמה יש עכשיו בחשבון העסק?</label>
  <div class="row"><input id="bal" inputmode="decimal" value="${D.bank != null ? D.bank.amount : ''}" placeholder="היתרה מאפליקציית הבנק"><button class="btn sec" data-act="setBal" style="flex:0">בדוק</button></div>
  ${D.bank != null ? `<div class="mut">יתרה שהזנת ב-${fmtDate(D.bank.date)}.</div>` + status : '<div class="mut">הקלד את היתרה לפני כל העברה ולפני תשלום מע"מ.</div>'}
  ${pl.release.map(r => `<div class="note ${r.saved > r.final ? 'ok' : 'warn'}">דוח שנתי ${r.y}: שמרת ${money(r.saved)}, המס בפועל ${money(r.final)}. ${r.saved > r.final ? `ההפרש, ${money(r.saved - r.final)}, שוחרר ונכלל בבדיקת המצב.` : `חסרים ${money(r.final - r.saved)}, הם נוספו לסכום שחייב להישאר.`}</div>`).join('')}
  <div class="note">כשאתה משלם מע"מ, מקדמה או ביטוח לאומי מחשבון העסק, תעד את זה כאן, כדי שהסכום שחייב להישאר יתעדכן.</div>
  <button class="btn sec" data-act="newMove" style="width:100%">+ תיעוד תשלום או תנועה</button>
  ${last.map(m => `<div class="item"><div class="l"><b>${MOVE[m.type] || m.type}</b><div class="mut">${fmtDate(m.date)} ${esc(m.note || '')}</div></div><div class="r"><b>${money(m.amount)}</b><div><button class="btn danger sm" data-act="delMove" data-id="${m.id}">מחק</button></div></div></div>`).join('')}</div>
  ${pays.length > 3 ? `<div class="card"><h2>תשלומים קודמים</h2>${pays.slice(3).map(p => `<div class="item" data-act="editPay" data-id="${p.id}" role="button" tabindex="0"><div class="l">${mLabel(p.forMonth)}<div class="mut">${fmtDate(p.date)}</div></div><div class="r">${money(p.amount)}</div></div>`).join('')}</div>` : ''}`;
}

/* --- עוד --- */
function viewMore() {
  const s = D.st, y = new Date().getFullYear() + (new Date().getMonth() === 11 ? 1 : 0), ex = `${y}-06-01`;
  const f = (id, label, v) => `<label for="s_${id}">${label}</label><input id="s_${id}" inputmode="decimal" value="${esc(v)}">`;
  return `<div class="card"><h2>נקודות זיכוי</h2>
  <div class="big">${pointsAt(todayStr() < `${y}-01-01` ? `${y}-01-15` : todayStr())}</div><div class="mut">נקודות שהמחשבון משתמש בהן עכשיו לתשלומים של ${y}</div>
  ${f('base', 'בסיס', s.base)}${f('kids', 'ילדים שכבר נולדו (הילדה מ-2025: 4.5 ב-2027)', s.kids)}${f('gradYear', 'שנת סיום רפואה (נקודה אחת לשלוש השנים שאחריה)', s.gradYear)}
  <label for="s_babyMonth">התינוק נולד בחודש (ריק אם עוד לא נולד)</label><input type="month" id="s_babyMonth" value="${esc(s.babyMonth)}">
  <label><input type="checkbox" id="s_reserve2026" ${s.reserve2026 ? 'checked' : ''}> שירתתי במילואים ב-2026 לפחות 30 ימים כלוחם (+2 ב-2027)</label>
  <div class="note warn">הנקודות והמדרגות לקוחות מהסיכום ולא אומתו אצלי. כדאי להראות לרואה החשבון פעם אחת ולשאול כמה נקודות הוא חישב.</div></div>
  <div class="card"><h2>תעריף והפרשה</h2>${f('rate', 'תעריף לשעה לפני מע"מ', s.rate)}${f('credit', 'ימי אשראי אחרי סוף החודש', s.credit)}${f('buffer', 'כרית נוספת בהפרשה (% מההכנסה, 2 בחודשים הראשונים)', s.buffer)}
  <label for="s_summitUrl">קישור ל-Summit שלך (https)</label><input id="s_summitUrl" value="${esc(s.summitUrl)}" placeholder="https://..."></div>
  <button class="btn" data-act="saveSet" style="width:100%;margin-bottom:12px">שמור</button>
  <div class="card"><h2>אחרי הדוח השנתי</h2><p class="mut">כשרואה החשבון מסיים את הדוח השנתי, הקלד כמה יצא בסך הכל מס הכנסה, ביטוח לאומי ובריאות על השנה. אם שמרת יותר, ההפרש ישוחרר להעברה.</p>
  <div class="row"><input id="fin_y" inputmode="numeric" placeholder="שנה" style="flex:0 0 90px"><input id="fin_a" inputmode="decimal" placeholder="סה״כ לשנה"><button class="btn sec" data-act="saveFinal" style="flex:0">שמור</button></div>
  ${Object.entries(D.finals).map(([yy, a]) => `<div class="item"><div class="l">${yy}</div><div class="r">${money(a)} <button class="btn danger sm" data-act="delFinal" data-id="${yy}">מחק</button></div></div>`).join('')}</div>
  <div class="card"><h2>תזכורות ביומן הטלפון</h2><p class="mut">מועדי מע"מ, מועדי תשלום צפויים מכללית ואישור שעות בסוף חודש, עם התראה יום ושלושה ימים לפני.</p><button class="btn acc" data-act="ics" style="width:100%">ייצוא ליומן</button></div>
  <div class="card"><h2>קישורים</h2>
  <a class="btn sec" style="display:block;text-align:center;text-decoration:none;margin:6px 0" href="https://www.misim.gov.il/" target="_blank" rel="noopener noreferrer">רשות המסים ↗</a>
  <a class="btn sec" style="display:block;text-align:center;text-decoration:none;margin:6px 0" href="https://www.btl.gov.il/" target="_blank" rel="noopener noreferrer">ביטוח לאומי ↗</a>${summitLink()}</div>
  <div class="card"><h2>גיבוי</h2><p class="mut">הנתונים נשמרים רק בטלפון. ${D.lastBackup ? 'גיבוי אחרון: ' + fmtDate(D.lastBackup) : 'עדיין לא גובה.'}</p>
  <button class="btn" data-act="export" style="width:100%">ייצוא גיבוי</button><label for="imp">שחזור מגיבוי</label><input type="file" id="imp" accept="application/json"></div>
  <div class="card"><button class="btn danger" data-act="wipe">מחיקת כל הנתונים</button></div>`;
}

/* ---------- פעולות ---------- */
const val = id => $('#' + id).value;
async function act(a, el) {
  const id = el.dataset.id;
  switch (a) {
    case 'tab': S.tab = id; S.form = null; break;
    case 'mprev': S.month = addMonths(S.month, -1); break;
    case 'mnext': S.month = addMonths(S.month, 1); break;
    case 'cancel': S.form = null; break;
    case 'start': D.active = { date: todayStr(), start: new Date().toTimeString().slice(0, 5), clinic: val('c0'), type: id }; await kvSet('active', D.active); break;
    case 'stop': { await dbPut('shifts', { date: D.active.date, start: D.active.start, end: new Date().toTimeString().slice(0, 5), clinic: D.active.clinic, type: D.active.type || 'מרפאה', approved: false }); D.active = null; await kvSet('active', null); await load(); toast('נשמר'); break; }
    case 'newShift': S.form = { kind: 'shift' }; break;
    case 'editShift': S.form = { kind: 'shift', data: D.shifts.find(s => s.id == id) }; break;
    case 'saveShift': {
      const o = { date: val('f_date'), start: val('f_start'), end: val('f_end'), clinic: val('f_clinic'), type: val('f_type'), approved: $('#f_appr').checked };
      if (!o.date || !o.start || !o.end) return toast('חסרים תאריך, התחלה או סיום');
      if (rawHours(o) <= 0) return toast('הסיום חייב להיות אחרי ההתחלה');
      if (id) o.id = Number(id); await dbPut('shifts', o); await load(); S.form = null; S.month = o.date.slice(0, 7); toast('נשמר'); break;
    }
    case 'delShift': if (confirm('למחוק את המשמרת?')) { await dbDel('shifts', Number(id)); await load(); S.form = null; } break;
    case 'newPay': S.tab = 'money'; S.form = { kind: 'pay', data: { forMonth: /^\d{4}-\d{2}$/.test(id || '') ? id : undefined } }; break;
    case 'editPay': S.tab = 'money'; S.form = { kind: 'pay', data: D.payments.find(p => p.id == id) }; break;
    case 'openPay': S.tab = 'money'; S.form = null; S.openInv = Number(id); break;
    case 'savePay': {
      const old = id ? D.payments.find(p => p.id == id) : {};
      const o = { ...old, date: val('p_date'), forMonth: val('p_for'), amount: num(val('p_amt')) };
      if (!o.date || !o.forMonth || !(o.amount > 0)) return toast('חסרים תאריך, חודש או סכום');
      const nid = await dbPut('payments', o); await load(); S.form = null; S.openInv = id ? Number(id) : nid; break;
    }
    case 'delPay': if (confirm('למחוק את התשלום?')) { await dbDel('payments', Number(id)); await load(); S.form = null; } break;
    case 'toggleInv': S.openInv = S.openInv === Number(id) ? null : Number(id); break;
    case 'invoiced': { const p = D.payments.find(x => x.id == id); p.invoiced = true; await dbPut('payments', p); await load(); toast('סומן'); break; }
    case 'transferred': {
      const p = D.payments.find(x => x.id == id), c = payCalc(p);
      p.transferred = true; await dbPut('payments', p);
      await dbPut('moves', { type: 'draw', date: todayStr(), amount: r2(c.transfer), note: mLabel(p.forMonth), payId: p.id });
      await load(); toast('נרשם. אם העברת סכום אחר, תקן בתנועות'); break;
    }
    case 'newMove': S.form = { kind: 'move' }; break;
    case 'saveMove': {
      const o = { type: val('m_type'), date: val('m_date'), amount: num(val('m_amt')), note: val('m_note') };
      if (!o.date || !(o.amount > 0)) return toast('חסרים תאריך או סכום');
      await dbPut('moves', o); await load(); S.form = null; toast('נשמר'); break;
    }
    case 'delMove': if (confirm('למחוק?')) { const m = D.moves.find(x => x.id == id); await dbDel('moves', Number(id)); if (m && m.payId) { const p = D.payments.find(x => x.id === m.payId); if (p) { p.transferred = false; await dbPut('payments', p); } } await load(); } break;
    case 'setBal': { const v = val('bal').trim(); if (v === '') { await kvDel('bank2'); } else { await kvSet('bank2', { amount: num(v), date: todayStr() }); } await load(); break; }
    case 'copy': try { await navigator.clipboard.writeText(id); toast('הועתק'); } catch { toast(id); } return;
    case 'saveSet': {
      const n = { ...D.st };
      ['rate', 'credit', 'buffer', 'base', 'kids', 'gradYear'].forEach(k => n[k] = num(val('s_' + k)));
      n.babyMonth = val('s_babyMonth'); n.reserve2026 = $('#s_reserve2026').checked; n.summitUrl = val('s_summitUrl').trim();
      await kvSet('settings2', n); await load(); toast('נשמר'); break;
    }
    case 'saveFinal': { const y = val('fin_y').trim(), a2 = num(val('fin_a')); if (!/^\d{4}$/.test(y) || !(a2 > 0)) return toast('חסרים שנה או סכום'); D.finals[y] = a2; await kvSet('finals', D.finals); toast('נשמר'); break; }
    case 'delFinal': delete D.finals[id]; await kvSet('finals', D.finals); break;
    case 'ics': exportIcs(); return;
    case 'export': await exportBackup(); return;
    case 'wipe': if (confirm('למחוק את כל הנתונים? אי אפשר לשחזר בלי גיבוי.') && confirm('בטוח?')) { for (const s of STORES) for (const r of await dbAll(s)) await dbDel(s, r.id); for (const k of ['settings2', 'active', 'finals', 'bank2', 'lastBackup']) await kvDel(k); await load(); toast('נמחק'); } break;
  }
  render();
}

/* ---------- יומן וגיבוי ---------- */
function exportIcs() {
  const t = todayStr(), ev = [];
  vatDue(t).filter(d => d >= t).forEach(d => { ev.push({ id: 'vat' + d, d, s: 'מע"מ דו-חודשי: לוודא עם רו"ח ולשלם', x: 'לבדוק לפני כן באפליקציה שהכסף נמצא בחשבון העסק' }); ev.push({ id: 'chk' + d, d: addDays(d, -5), s: 'בדיקת מצב בחשבון העסק', x: 'להזין יתרה במסך כסף' }); });
  for (let i = 0; i < 12; i++) { const k = addMonths(t.slice(0, 7), i); ev.push({ id: 'hrs' + k, d: endOfMonth(k), s: `אישור שעות: ${mLabel(k)}`, x: 'לשלוח למנהלת לאישור' }); ev.push({ id: 'pay' + k, d: expectedPay(k), s: `האם נכנס תשלום מכללית על ${mLabel(k)}?`, x: 'אם כן: באפליקציה, נכנס תשלום' }); }
  const dt = s => s.replace(/-/g, ''), stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//biz//he//EN', 'CALSCALE:GREGORIAN'];
  ev.filter(e => e.d >= t).forEach(e => {
    L.push('BEGIN:VEVENT', `UID:${e.id}@biz`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${dt(e.d)}`, `DTEND;VALUE=DATE:${dt(addDays(e.d, 1))}`, `SUMMARY:${e.s.replace(/[,;]/g, ' ')}`, `DESCRIPTION:${e.x.replace(/[,;]/g, ' ')}`);
    [['-P3D', '3 ימים'], ['-P1D', 'יום']].forEach(([tr, w]) => L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:בעוד ${w}`, `TRIGGER:${tr}`, 'END:VALARM'));
    L.push('END:VEVENT');
  });
  L.push('END:VCALENDAR');
  dl(new Blob([L.join('\r\n')], { type: 'text/calendar' }), 'reminders.ics'); toast('הקובץ ירד. פתח אותו כדי להוסיף ליומן');
}
function dl(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
async function exportBackup() {
  const data = { v: 2, at: new Date().toISOString(), st: D.st, shifts: D.shifts, payments: D.payments, moves: D.moves, finals: D.finals, bank: D.bank };
  dl(new Blob([JSON.stringify(data)], { type: 'application/json' }), `backup-${todayStr()}.json`);
  D.lastBackup = todayStr(); await kvSet('lastBackup', D.lastBackup); toast('הגיבוי ירד. שמור אותו בענן'); render();
}
async function importBackup(file) {
  let d; try { d = JSON.parse(await file.text()); } catch { return toast('קובץ לא תקין'); }
  if (!d || !d.shifts) return toast('קובץ לא תקין');
  if (!confirm('השחזור יחליף את הנתונים הקיימים. להמשיך?')) return;
  for (const s of ['shifts', 'payments', 'moves']) { for (const r of await dbAll(s)) await dbDel(s, r.id); for (const r of d[s] || []) await dbPut(s, r); }
  if (d.v === 2) { await kvSet('settings2', d.st || {}); await kvSet('finals', d.finals || {}); if (d.bank) await kvSet('bank2', d.bank); }
  await load(); toast('שוחזר'); render();
}

/* ---------- הפעלה ---------- */
document.addEventListener('click', e => {
  const tb = e.target.closest('[data-tab]'); if (tb) { S.tab = tb.dataset.tab; S.form = null; render(); return; }
  const a = e.target.closest('[data-act]'); if (a) act(a.dataset.act, a);
});
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=button][data-act]')) { e.preventDefault(); act(e.target.dataset.act, e.target); } });
document.addEventListener('change', e => { if (e.target.id === 'imp' && e.target.files[0]) importBackup(e.target.files[0]); });
(async () => {
  try { await openDB(); await load(); render(); } catch (err) { $('#main').textContent = 'שגיאה בטעינה: ' + (err && err.message || err) + '. אפשר לסגור ולפתוח מחדש.'; return; }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => { });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
})();
