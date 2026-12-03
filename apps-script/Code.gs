/**
 * خادم لوحة مساعد المدير التنفيذي للخدمات الإدارية والتشغيل
 * يعمل داخل ملف Google Sheets «قاعدة بيانات نظام مساعد المدير التنفيذي».
 *
 * الإعداد مرة واحدة:
 *   1. من الملف: الإضافات ← Apps Script، والصق هذا الملف مكان Code.gs.
 *   2. شغّل الدالة setup (من القائمة أعلى المحرر) ووافق على الأذونات.
 *      تُنشئ الأوراق المخفية وتولّد رموز الدخول، ثم تعرضها في «سجل التنفيذ».
 *   3. نشر ← نشر جديد ← تطبيق ويب: «التنفيذ باسم: أنا»، «من يمكنه الوصول: أي شخص».
 *   4. انسخ رابط تطبيق الويب وضعه في config.js داخل مستودع GitHub.
 *
 * لا تُحفظ الرموز في الأوراق؛ تبقى في خصائص السكربت. لعرضها لاحقاً شغّل showCodes،
 * ولتغيير رمز إدارة شغّل resetCode مع معرف الإدارة.
 */

const SHEET_ID = '1IbMPLM1APwGClAf5eQI_VVI3RlsaiCCQbdUs_M8aHqk';
const RAW = '_السجلات';
const FU = '_المتابعات';
const DAILY = 'التقارير اليومية';
const AUDIT = 'سجل العمليات';
const WEEKLY = 'الملخص الأسبوعي';
const MONTHLY = 'الملخص الشهري';
const FIRST = 5; // أول صف بيانات في أوراق الملف المعتمد

const DEPTS = {
  medical: 'D01', finance: 'D02', assets: 'D03', transport: 'D04', nutrition: 'D05',
  purchasing: 'D06', laundry: 'D07', safety: 'D08', housing: 'D09', switchboard: 'D10'
};
const CODES = Object.keys(DEPTS).reduce((m, k) => (m[DEPTS[k]] = k, m), {});
const REV = ['معلق', 'قيد المراجعة', 'معتمد', 'يحتاج استكمال'];
const RAW_HEAD = ['id', 'dept', 'code', 'form', 'date', 'v', 'at', 'uid', 'role', 'rev', 'revAt', 'revBy'];
const FU_HEAD = ['id', 'dept', 'title', 'status', 'date', 'uid', 'closed'];

/* ---------------- setup & codes ---------------- */
function setup() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  [[RAW, RAW_HEAD], [FU, FU_HEAD]].forEach(([name, head]) => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.getRange(1, 1, sh.getMaxRows(), head.length).setNumberFormat('@');
    sh.setFrozenRows(1);
    sh.hideSheet();
  });
  const p = PropertiesService.getScriptProperties();
  ['ADMIN'].concat(Object.keys(CODES)).forEach(k => {
    if (!p.getProperty('CODE_' + k)) p.setProperty('CODE_' + k, newCode_());
  });
  showCodes();
}
function showCodes() {
  const p = PropertiesService.getScriptProperties();
  const names = { ADMIN: 'مساعد المدير التنفيذي' };
  Logger.log('رموز الدخول (احفظها في مكان آمن، ولا تضعها في الملف):');
  ['ADMIN'].concat(Object.keys(CODES)).forEach(k => Logger.log((names[k] || k) + ': ' + p.getProperty('CODE_' + k)));
}
function resetCode(key) {
  key = key || 'ADMIN';
  PropertiesService.getScriptProperties().setProperty('CODE_' + key, newCode_());
  showCodes();
}
function newCode_() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 10; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}
function auth_(code) {
  if (!code || typeof code !== 'string') return null;
  const all = PropertiesService.getScriptProperties().getProperties();
  for (const k in all) {
    if (k.indexOf('CODE_') === 0 && all[k] === code.trim().toUpperCase()) {
      const key = k.slice(5);
      return key === 'ADMIN'
        ? { role: 'ADMIN', code: 'ALL', dept: null, uid: 'U-ADMIN' }
        : { role: 'DEPARTMENT_HEAD', code: key, dept: CODES[key], uid: 'U-' + key };
    }
  }
  return null;
}

/* ---------------- web app ---------------- */
function doGet() { return out_({ ok: true, app: 'admin-ops-dashboard' }); }

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (x) { return out_({ ok: false, error: 'bad_request' }); }
  const who = auth_(req.code);
  if (!who) { Utilities.sleep(800); return out_({ ok: false, error: 'bad_code' }); }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    const ss = SpreadsheetApp.openById(SHEET_ID);
    switch (req.action) {
      case 'login': return out_({ ok: true, role: who.role, dept: who.dept, uid: who.uid });
      case 'load': return out_(Object.assign({ ok: true }, load_(ss, who)));
      case 'saveEntry': return out_(saveEntry_(ss, who, req.entry, req.rows));
      case 'deleteEntry': return out_(deleteEntry_(ss, who, req.id));
      case 'review': return out_(review_(ss, who, req.id, req.rev));
      case 'addFu': return out_(addFu_(ss, who, req.fu));
      case 'closeFu': return out_(closeFu_(ss, who, req.id));
      case 'rebuild': return out_(rebuild_(ss, who, req.weekly, req.monthly, req.stamp));
      default: return out_({ ok: false, error: 'bad_request' });
    }
  } catch (x) {
    return out_({ ok: false, error: 'server_error', message: String(x && x.message || x).slice(0, 200) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* ---------------- helpers ---------------- */
function sheet_(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh) throw new Error('الورقة غير موجودة: ' + name + ' (شغّل setup)');
  return sh;
}
function rows_(sh, cols) {
  const n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, cols).getValues() : [];
}
function ds_(v, f) {
  return v instanceof Date ? Utilities.formatDate(v, 'Asia/Riyadh', f || 'yyyy-MM-dd') : String(v === null || v === undefined ? '' : v);
}
function now_() { return Utilities.formatDate(new Date(), 'Asia/Riyadh', 'yyyy-MM-dd HH:mm'); }
function safe_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  v = String(v).slice(0, 5000);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}
function validId_(id) { return typeof id === 'string' && /^[A-Za-z0-9_-]{3,120}$/.test(id); }
function canDept_(who, dept) { return who.role === 'ADMIN' || who.dept === dept; }
function audit_(ss, who, op, target, details) {
  sheet_(ss, AUDIT).appendRow([
    'A-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4), now_(), who.uid, who.role,
    who.role === 'ADMIN' && target && target.code ? target.code : who.code, op,
    target && target.id || '', safe_(String(details || '').slice(0, 300))
  ]);
}
function deleteDailyRows_(ss, id) {
  const sh = sheet_(ss, DAILY);
  const last = sh.getLastRow();
  if (last < FIRST) return;
  const ids = sh.getRange(FIRST, 1, last - FIRST + 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]).indexOf(id + '#') === 0) sh.deleteRow(FIRST + i);
  }
}
function lastDataRow_(sh) {
  const last = sh.getLastRow();
  if (last < FIRST) return FIRST - 1;
  const a = sh.getRange(FIRST, 1, last - FIRST + 1, 1).getValues();
  for (let i = a.length - 1; i >= 0; i--) if (a[i][0] !== '') return FIRST + i;
  return FIRST - 1;
}

/* ---------------- actions ---------------- */
function load_(ss, who) {
  const entries = rows_(sheet_(ss, RAW), RAW_HEAD.length)
    .filter(r => r[0] && canDept_(who, r[1]))
    .map(r => {
      let v = {};
      try { v = JSON.parse(r[5] || '{}'); } catch (x) {}
      return { id: r[0], dept: r[1], form: r[3], date: ds_(r[4]), v: v, at: ds_(r[6], 'yyyy-MM-dd HH:mm'), uid: r[7], role: r[8], rev: r[9] || 'معلق', revAt: ds_(r[10], 'yyyy-MM-dd HH:mm'), revBy: r[11] };
    });
  const fus = rows_(sheet_(ss, FU), FU_HEAD.length)
    .filter(r => r[0] && canDept_(who, r[1]))
    .map(r => ({ id: r[0], dept: r[1], title: r[2], status: r[3], date: ds_(r[4]), uid: r[5], closed: ds_(r[6], 'yyyy-MM-dd HH:mm') }));
  let audit = [];
  if (who.role === 'ADMIN') {
    const sh = sheet_(ss, AUDIT), last = lastDataRow_(sh), n = Math.min(500, last - FIRST + 1);
    if (n > 0) audit = sh.getRange(last - n + 1, 1, n, 8).getDisplayValues()
      .map(r => ({ id: r[0], at: r[1], uid: r[2], role: r[3], dept: r[4], op: r[5], target: r[6], details: r[7] }));
  }
  const p = PropertiesService.getScriptProperties();
  return { entries: entries, fus: fus, audit: audit, meta: { rebuiltAt: p.getProperty('REBUILT_AT') || '', stamp: p.getProperty('REBUILT_STAMP') || '' } };
}

function saveEntry_(ss, who, entry, rows) {
  if (!entry || !validId_(entry.id) || !DEPTS[entry.dept]) return { ok: false, error: 'bad_request' };
  if (!canDept_(who, entry.dept)) return { ok: false, error: 'forbidden' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date || '')) return { ok: false, error: 'bad_request' };
  const v = JSON.stringify(entry.v || {});
  if (v.length > 45000) return { ok: false, error: 'too_large' };
  const sh = sheet_(ss, RAW), data = rows_(sh, 1);
  const idx = data.findIndex(r => r[0] === entry.id);
  const at = now_();
  const row = [entry.id, entry.dept, DEPTS[entry.dept], String(entry.form || '').slice(0, 40), entry.date, v, at, who.uid, who.role, 'معلق', '', ''];
  if (idx >= 0) sh.getRange(idx + 2, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);

  deleteDailyRows_(ss, entry.id);
  if (Array.isArray(rows) && rows.length) {
    const clean = rows.slice(0, 400).map((r, i) => {
      r = Array.isArray(r) ? r.slice(0, 12) : [];
      while (r.length < 12) r.push('');
      return [entry.id + '#' + (i + 1), entry.date, DEPTS[entry.dept], safe_(r[3]), who.uid, safe_(r[5]),
        typeof r[6] === 'number' ? r[6] : '', safe_(r[7]), safe_(r[8]), at, 'معلق', ''];
    });
    const d = sheet_(ss, DAILY), start = lastDataRow_(d) + 1;
    if (start + clean.length - 1 > d.getMaxRows()) d.insertRowsAfter(d.getMaxRows(), clean.length + 500);
    d.getRange(start, 1, clean.length, 12).setValues(clean);
  }
  audit_(ss, who, idx >= 0 ? 'تعديل' : 'إضافة', { id: entry.id, code: DEPTS[entry.dept] }, entry.form + ' · ' + entry.date);
  return { ok: true, at: at };
}

function deleteEntry_(ss, who, id) {
  if (!validId_(id)) return { ok: false, error: 'bad_request' };
  const sh = sheet_(ss, RAW), data = rows_(sh, 2);
  const idx = data.findIndex(r => r[0] === id);
  if (idx < 0) return { ok: true };
  if (!canDept_(who, data[idx][1])) return { ok: false, error: 'forbidden' };
  sh.deleteRow(idx + 2);
  deleteDailyRows_(ss, id);
  audit_(ss, who, 'حذف', { id: id, code: DEPTS[data[idx][1]] }, '');
  return { ok: true };
}

function review_(ss, who, id, rev) {
  if (who.role !== 'ADMIN') return { ok: false, error: 'forbidden' };
  if (!validId_(id) || REV.indexOf(rev) < 0) return { ok: false, error: 'bad_request' };
  const sh = sheet_(ss, RAW), data = rows_(sh, 2);
  const idx = data.findIndex(r => r[0] === id);
  if (idx < 0) return { ok: false, error: 'not_found' };
  const at = now_();
  sh.getRange(idx + 2, 10, 1, 3).setValues([[rev, at, who.uid]]);
  const d = sheet_(ss, DAILY), last = lastDataRow_(d);
  if (last >= FIRST) {
    const ids = d.getRange(FIRST, 1, last - FIRST + 1, 1).getValues();
    ids.forEach((r, i) => { if (String(r[0]).indexOf(id + '#') === 0) d.getRange(FIRST + i, 11, 1, 2).setValues([[rev, who.uid]]); });
  }
  audit_(ss, who, 'مراجعة', { id: id, code: DEPTS[data[idx][1]] }, rev);
  return { ok: true };
}

function addFu_(ss, who, fu) {
  if (who.role !== 'ADMIN') return { ok: false, error: 'forbidden' };
  if (!fu || !DEPTS[fu.dept] || !fu.title) return { ok: false, error: 'bad_request' };
  const id = 'F' + Date.now().toString(36);
  sheet_(ss, FU).appendRow([id, fu.dept, safe_(String(fu.title).slice(0, 300)), 'open', Utilities.formatDate(new Date(), 'Asia/Riyadh', 'yyyy-MM-dd'), who.uid, '']);
  audit_(ss, who, 'إضافة متابعة', { id: id, code: DEPTS[fu.dept] }, fu.title);
  return { ok: true, id: id };
}

function closeFu_(ss, who, id) {
  if (who.role !== 'ADMIN') return { ok: false, error: 'forbidden' };
  const sh = sheet_(ss, FU), data = rows_(sh, 2);
  const idx = data.findIndex(r => r[0] === id);
  if (idx < 0) return { ok: false, error: 'not_found' };
  sh.getRange(idx + 2, 4, 1, 4).setValues([['done', sh.getRange(idx + 2, 5).getValue(), who.uid, now_()]]);
  audit_(ss, who, 'إغلاق متابعة', { id: id, code: DEPTS[data[idx][1]] }, '');
  return { ok: true };
}

function rebuild_(ss, who, weekly, monthly, stamp) {
  if (who.role !== 'ADMIN') return { ok: false, error: 'forbidden' };
  [[WEEKLY, weekly], [MONTHLY, monthly]].forEach(([name, rows]) => {
    const sh = sheet_(ss, name);
    const last = sh.getLastRow();
    if (last >= FIRST) sh.getRange(FIRST, 1, last - FIRST + 1, 9).clearContent();
    if (!Array.isArray(rows) || !rows.length) return;
    const clean = rows.slice(0, 20000).map(r => {
      r = Array.isArray(r) ? r.slice(0, 9) : [];
      while (r.length < 9) r.push('');
      return r.map(safe_);
    });
    if (FIRST + clean.length - 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), clean.length + 200);
    sh.getRange(FIRST, 1, clean.length, 9).setValues(clean);
  });
  const p = PropertiesService.getScriptProperties();
  p.setProperty('REBUILT_AT', now_());
  p.setProperty('REBUILT_STAMP', String(stamp || '').slice(0, 200));
  return { ok: true };
}
