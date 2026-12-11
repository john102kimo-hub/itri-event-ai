// 活動報名的「實際出席」（批次 227）。
//
// 朱朱 12/08：「活動結束後，設定也可以更新真正出席之媒體名單，以利未來類似活動，要串連活動問答。」
// 報名名單是「說要來的人」，不是「真的來的人」。下一場類似活動要邀誰，看的是後者。
//
// 設計上的取捨：
// 1. **另開分頁 reg_attendance，不在 registrations 加欄位。** 報名表的欄位與既有列一格都不動
//    （後台改版共同規則第二節第 1 條）；出席是另一件事，也可能有「沒報名但有來」的人，塞不進報名表。
// 2. **一列＝一個人在一個場次的出席狀態**（鍵＝活動＋場次＋person_key）。勾掉也存成 no，不刪列：
//    可以重複修改，也留得下「報了沒來」。
// 3. **現場補登先對報名者、再對記者名單。** 補登的人若其實有報名（Email 或「姓名＋單位」對得上），
//    就記成那位報名者出席，不多生一個人；對得上記者名單就帶名單編號，之後跨活動才併得起來。
// 4. **測試報名（source 尾巴 :test）不算；草稿活動不記出席。** 跟報名統計同一個口徑。
// 5. **場次那天還沒到，不能記。** 伺服器擋，不是只靠畫面不顯示（CLAUDE.md 第 2 條）。
// 6. **不跟米亞問答串。** 這裡只回「誰出席過哪幾場」，絕不讀 qa_log、不把記者跟他問過什麼連起來
//    （憲法第 11 條的精神：不追蹤記者身分）。「串連活動問答」做的是：從一場活動找類似場次，
//    列出那些場次實際出席的媒體，給邀請名單參考。
import { readRange, appendRows, updateRanges, ensureSheets } from './sheets.js';
import { readEventRows } from './events-table.js';
import { selectRelatedEvents } from './related-events.js';
import { isBusinessEvent } from './audience.js';
import {
  loadCampaigns, getCampaign, loadRegs, dedupeRegs, isTestReg, audienceOf, nowIso, cleanText,
  normalizeEmail, isValidEmail, nameKey, csvCell, countVisits
} from './registration.js';

export const ATTENDANCE_HEADERS = ['campaign_id', 'session', 'person_key', 'reg_id', 'roster_id', 'name', 'outlet', 'email',
  'attended', 'source', 'updated_at', 'updated_by'];
const ATT_RANGE = 'reg_attendance!A2:L';
const MAX_WALKINS = 50;
const MAX_MARKS = 500;

// ── 小工具 ────────────────────────────────────────────────────────────
const todayTaipei = (now) => nowIso(now).slice(0, 10);
/** 這一場可以記出席了嗎：沒取消，而且場次日期（台灣日期）已經到了（當天就能在現場記）。 */
export function sessionOpenForAttendance(s, now = Date.now()) {
  return !!s && s.status !== 'cancelled' && !!s.date && s.date <= todayTaipei(now);
}
/** 這個報名活動有沒有任何一場可以記出席（後台「實際出席」分頁出不出現）。 */
export function campaignHasAttendance(c, now = Date.now()) {
  return !!c && c.status !== 'draft' && (c.sessions || []).some((s) => sessionOpenForAttendance(s, now));
}

function attFromRow(r, idx) {
  const row = r || [];
  return {
    _row: idx + 2,
    campaign_id: String(row[0] || ''), session: String(row[1] || ''), person_key: String(row[2] || ''),
    reg_id: String(row[3] || ''), roster_id: String(row[4] || ''), name: String(row[5] || ''), outlet: String(row[6] || ''),
    email: String(row[7] || ''), attended: row[8] === 'yes', source: row[9] === 'walkin' ? 'walkin' : 'reg',
    updated_at: String(row[10] || ''), updated_by: String(row[11] || '')
  };
}
function attToRow(a) {
  return [a.campaign_id, a.session, a.person_key, a.reg_id || '', a.roster_id || '', a.name || '', a.outlet || '', a.email || '',
    a.attended ? 'yes' : 'no', a.source === 'walkin' ? 'walkin' : 'reg', a.updated_at || '', a.updated_by || ''];
}
const rowKey = (a) => `${a.campaign_id}\u0001${a.session}\u0001${a.person_key}`;
const pairKey = (name, outlet) => `${nameKey(name)}|${nameKey(outlet)}`;

let ensuredAt = 0;
async function ensureAttendanceSheet() {
  if (ensuredAt === Infinity) return;
  if (Date.now() - ensuredAt < 60_000) throw new Error('出席資料表暫時無法建立，請稍後再試');
  try { await ensureSheets({ reg_attendance: ATTENDANCE_HEADERS }); }
  catch (e) { ensuredAt = Date.now(); throw e; }
  ensuredAt = Infinity;
}
/** 測試用：假試算表整本清空後要重新建分頁。 */
export function resetAttendanceState() { ensuredAt = 0; historyCache = { at: 0, rows: null }; }

/**
 * 讀出席紀錄。同一把鍵有兩列（兩位同仁同時按儲存，各自 append 了一列）取最新那列，
 * 其餘的列號也記著——之後存檔會把它們一起改成同樣的值，不會一列 yes、一列 no 互相打架。
 */
export async function loadAttendance() {
  await ensureAttendanceSheet();
  const all = (await readRange(ATT_RANGE)).map(attFromRow).filter((a) => a.campaign_id && a.session && a.person_key);
  const latest = new Map();
  for (const a of all) {
    const k = rowKey(a);
    const cur = latest.get(k);
    if (!cur) latest.set(k, { ...a, _rows: [a._row] });
    else {
      const rows = [...cur._rows, a._row];
      latest.set(k, String(a.updated_at) >= String(cur.updated_at) ? { ...a, _rows: rows } : { ...cur, _rows: rows });
    }
  }
  return [...latest.values()];
}

/** 這場活動算數的報名者：有效、非測試、同一個 Email 只算一筆（跟報名統計同一個口徑）。 */
function countedRegs(regs, campaignId) {
  return dedupeRegs(regs.filter((g) => g.campaign_id === campaignId && g.status !== 'deleted' && !isTestReg(g)))
    .filter((g) => g.status === 'active');
}

/** 記者名單（只讀需要的欄位）。讀不到就當空名單——對不上名單只是少帶一個編號，不影響記出席。 */
async function loadRosterIndex() {
  try {
    const rows = await readRange('media_roster!A2:N');
    const byEmail = new Map(), byPair = new Map(), byId = new Map();
    for (const r of rows) {
      if (!r[0] || !r[1]) continue;
      const rec = { id: String(r[0]), name: String(r[1]), outlet: String(r[2] || ''), email: String(r[4] || '').trim().toLowerCase() };
      byId.set(rec.id, rec);
      if (rec.email) byEmail.set(rec.email, rec);
      byPair.set(pairKey(rec.name, rec.outlet), rec);
    }
    return { byEmail, byPair, byId };
  } catch (e) {
    console.error('[attendance] 讀記者名單失敗（不帶名單編號）:', e.message);
    return { byEmail: new Map(), byPair: new Map(), byId: new Map() };
  }
}
function rosterIdFor(idx, { email, name, outlet }) {
  return (email && idx.byEmail.get(email)?.id) || idx.byPair.get(pairKey(name, outlet))?.id || '';
}

// ── 後台：讀 ──────────────────────────────────────────────────────────
/**
 * 一場報名活動的出席狀況。每個可記的場次列出：報了這一場的人（＋沒報這一場但記了出席的報名者）、現場補登的人。
 * 統計：
 *   registered  報名人數（有效、非測試、Email 去重），出席率的分母
 *   visits      報名人次（批次 234），畫面上顯示的是這個
 *   attended    實際出席人數＝出席過任一場的報名者＋現場補登的人（同一人多場只算一次）
 *   walkins     其中現場補登幾位
 *   rate        出席率＝出席的報名者 ÷ 報名人數（補登的人不算進分子，不然會超過 100%）
 */
export async function attendanceOverview(campaignId, { now = Date.now() } = {}) {
  const campaign = await getCampaign(campaignId, { fresh: true });
  if (!campaign) return { ok: false, status: 404, error: '找不到這個報名活動' };
  const allRegs = await loadRegs();
  const regs = countedRegs(allRegs, campaign.id);
  const resolve = regResolver(allRegs, campaign.id, regs);
  const att = (await loadAttendance()).filter((a) => a.campaign_id === campaign.id);
  const live = campaign.sessions.filter((s) => s.status !== 'cancelled');

  // 每一列先對回「現在算數的那一筆報名」（見 regResolver()），對得上的一律當報名者出席
  const marksBy = new Map(); // `${session}|${reg_id}` → true/false（同一人好幾列，任一列 yes 就算有來）
  const walk = [];
  for (const a of att) {
    const g = resolve(a);
    if (g) {
      const k = `${a.session}|${g.reg_id}`;
      marksBy.set(k, marksBy.get(k) === true || a.attended);
    } else if (a.source === 'walkin') walk.push(a);
  }

  const sessions = live.map((s) => {
    const open = sessionOpenForAttendance(s, now);
    const people = regs.filter((g) => g.sessions.includes(s.code) || marksBy.has(`${s.code}|${g.reg_id}`)).map((g) => ({
      reg_id: g.reg_id, name: g.name, outlet: g.outlet, registered: g.sessions.includes(s.code), attended: marksBy.get(`${s.code}|${g.reg_id}`) === true
    })).sort((a, b) => a.outlet.localeCompare(b.outlet, 'zh-Hant') || a.name.localeCompare(b.name, 'zh-Hant'));
    const walkins = walk.filter((a) => a.session === s.code && a.attended)
      .map((a) => ({ person_key: a.person_key, name: a.name, outlet: a.outlet, email: a.email, in_roster: !!a.roster_id }));
    return {
      code: s.code, date: s.date, dateLabel: s.dateLabel, time: s.time, title: s.title, open,
      recorded: att.some((a) => a.session === s.code), people, walkins,
      registered: people.filter((p) => p.registered).length,
      attended: people.filter((p) => p.attended).length + walkins.length
    };
  });

  const liveCodes = new Set(live.map((s) => s.code));
  const attRegs = new Set([...marksBy].filter(([k, v]) => v && liveCodes.has(k.split('|')[0])).map(([k]) => k.split('|')[1]));
  const walkKeys = new Set(walk.filter((a) => a.attended && liveCodes.has(a.session)).map(walkIdentity));
  return {
    ok: true, campaign_id: campaign.id, available: campaignHasAttendance(campaign, now), recorded: att.length > 0,
    sessions,
    stats: {
      registered: regs.length, visits: countVisits(campaign, regs), attended: attRegs.size + walkKeys.size, walkins: walkKeys.size,
      attended_registered: attRegs.size,
      rate: regs.length ? Math.round(attRegs.size / regs.length * 1000) / 10 : null
    }
  };
}

/** 現場補登的人跨場次是不是同一位：名單編號 > Email > 姓名＋單位。 */
const walkIdentity = (a) => (a.roster_id ? `r:${a.roster_id}` : a.email ? `m:${a.email}` : `p:${pairKey(a.name, a.outlet)}`);

/**
 * 出席列 → 現在算數的那一筆報名（對不上回 null）。審查時抓到的兩個洞：
 *  ① reg_id 會換人代表：同一個 Email 重複送出有兩列時，dedupeRegs() 取最新那列；之後舊那列被改到更新，
 *     算數的 reg_id 就換了。所以先用 reg_id 找到那一列的 Email，再對回現在算數的那一筆。
 *  ② 先補登、後來又補了報名（或補登時沒對上）：補登那列的 Email 或「姓名＋單位」對得上報名者，
 *     就當那位報名者出席，不算成兩個人。
 */
function regResolver(allRegs, campaignId, counted) {
  const byEmail = new Map(counted.filter((g) => g.email).map((g) => [g.email, g]));
  const byPair = new Map(counted.map((g) => [pairKey(g.name, g.outlet), g]));
  const byId = new Map(counted.map((g) => [g.reg_id, g]));
  const emailOfId = new Map(allRegs.filter((g) => g.campaign_id === campaignId && !isTestReg(g)).map((g) => [g.reg_id, g.email]));
  return (a) => {
    if (a.source === 'reg') return byId.get(a.reg_id) || byEmail.get(emailOfId.get(a.reg_id) || '') || null;
    return (a.email && byEmail.get(a.email)) || byPair.get(pairKey(a.name, a.outlet)) || null;
  };
}

// ── 後台：寫 ──────────────────────────────────────────────────────────
/**
 * 存一個場次的出席。可以重複存：同一把鍵已有列就改那一列，沒有才新增；沒出現在這次送出的不動。
 *   marks   [{ reg_id, attended }]          報名者打勾／取消打勾
 *   walkins [{ name, outlet, email?, roster_id? }]  現場補登（有報名的自動轉成報名者出席）
 *   remove  [person_key]                    補登錯了：改成 no（不刪列）
 * by：'admin' 或 'staff'（後台沒有個人帳號，只記得是哪一種身分存的）。
 */
export async function saveAttendance(input, { now = Date.now(), by = 'admin' } = {}) {
  const campaign = await getCampaign(input?.c, { fresh: true });
  if (!campaign) return { ok: false, status: 404, error: '找不到這個報名活動' };
  if (campaign.status === 'draft') return { ok: false, status: 400, error: '草稿活動的報名都是測試，不記出席；正式開放過的活動才記' };
  const code = String(input?.session || '').trim().toUpperCase();
  const s = campaign.sessions.find((x) => x.code === code);
  if (!s || s.status === 'cancelled') return { ok: false, status: 400, error: '找不到這個場次（或已取消）' };
  if (!sessionOpenForAttendance(s, now)) return { ok: false, status: 400, error: `${s.code} 這一場（${s.dateLabel}）還沒到，活動當天起才能記出席` };

  const marks = Array.isArray(input.marks) ? input.marks : [];
  const walkins = Array.isArray(input.walkins) ? input.walkins : [];
  const remove = Array.isArray(input.remove) ? input.remove.map(String) : [];
  if (marks.length > MAX_MARKS || walkins.length > MAX_WALKINS) return { ok: false, status: 400, error: '一次送出的筆數太多，請分批存' };

  const allRegs = await loadRegs();
  const regs = countedRegs(allRegs, campaign.id);
  const resolve = regResolver(allRegs, campaign.id, regs);
  const byReg = new Map(regs.map((g) => [g.reg_id, g]));
  const regByEmail = new Map(regs.filter((g) => g.email).map((g) => [g.email, g]));
  const regByPair = new Map(regs.map((g) => [pairKey(g.name, g.outlet), g]));
  const roster = await loadRosterIndex();
  const existing = new Map((await loadAttendance()).filter((a) => a.campaign_id === campaign.id && a.session === code).map((a) => [a.person_key, a]));
  const stamp = nowIso(now);
  const by_ = by === 'staff' ? 'staff' : 'admin';

  // person_key → 這次要寫成的樣子（同一個人在這次送出裡出現兩次，以後面的為準）
  const want = new Map();
  const errors = [];
  for (const m of marks) {
    const g = byReg.get(String(m?.reg_id || '').toUpperCase());
    if (!g) continue; // 已取消、刪除、測試或不是這場的報名：略過，不寫
    want.set(`reg:${g.reg_id}`, {
      reg_id: g.reg_id, roster_id: rosterIdFor(roster, g), name: g.name, outlet: g.outlet, email: g.email,
      attended: m.attended === true, source: 'reg'
    });
  }
  const walkPairs = new Map([...existing.values()].filter((a) => a.source === 'walkin').map((a) => [pairKey(a.name, a.outlet), a]));
  let merged = 0;
  for (const [i, w] of walkins.entries()) {
    const name = cleanText(w?.name, 40), outlet = cleanText(w?.outlet, 60);
    let email = normalizeEmail(w?.email);
    if (email && !isValidEmail(email)) email = '';
    if (!name || !outlet) { errors.push(`第 ${i + 1} 位補登：姓名與媒體都要填`); continue; }
    // ① 其實有報名 → 記成那位報名者出席
    const g = (email && regByEmail.get(email)) || regByPair.get(pairKey(name, outlet));
    if (g) {
      merged++;
      want.set(`reg:${g.reg_id}`, { reg_id: g.reg_id, roster_id: rosterIdFor(roster, g), name: g.name, outlet: g.outlet, email: g.email, attended: true, source: 'reg' });
      continue;
    }
    // ② 對記者名單：前端帶了名單編號就信它（但要真的在名單裡），否則用 Email／姓名＋單位比
    const pickedId = String(w?.roster_id || '').trim();
    const rid = (pickedId && roster.byId.has(pickedId) ? pickedId : '') || rosterIdFor(roster, { email, name, outlet });
    if (!email && rid) email = roster.byId.get(rid)?.email || '';
    // ③ 同一個人這一場已經補登過（含先前勾掉的）→ 用回那一列，不多生一列
    const prev = walkPairs.get(pairKey(name, outlet))
      || [...existing.values()].find((a) => a.source === 'walkin' && ((rid && a.roster_id === rid) || (email && a.email === email)));
    const key = prev ? prev.person_key : (rid ? `roster:${rid}` : email ? `mail:${email}` : `walk:${pairKey(name, outlet)}`);
    // 已經補登過的人沿用原本的姓名與單位（再補登一次時多打一個空白，不該把名單上的字改掉）
    want.set(key, { reg_id: '', roster_id: rid || prev?.roster_id || '', name: prev?.name || name, outlet: prev?.outlet || outlet,
      email: email || prev?.email || '', attended: true, source: 'walkin' });
  }
  if (errors.length) return { ok: false, status: 400, error: errors[0], errors };
  for (const k of remove) {
    const prev = existing.get(k);
    if (prev && prev.source === 'walkin' && !want.has(k)) want.set(k, { ...prev, attended: false });
  }
  // 同一位報名者在這一場還有別的列（舊的 reg_id、或先補登後報名）：跟著改成同一個值，不然勾掉了還是算有來
  for (const [k, v] of [...want]) {
    if (v.source !== 'reg') continue;
    for (const a of existing.values()) {
      if (a.person_key === k || want.has(a.person_key)) continue;
      if (resolve(a)?.reg_id === v.reg_id) want.set(a.person_key, { ...a, attended: v.attended });
    }
  }

  const updates = [], appends = [];
  for (const [person_key, v] of want) {
    const row = { campaign_id: campaign.id, session: code, person_key, ...v, updated_at: stamp, updated_by: by_ };
    const prev = existing.get(person_key);
    if (prev) {
      // 沒變就不寫（重複按儲存不會一直改更新時間）；同一把鍵有好幾列時一起改，不留互相矛盾的列
      if (prev.attended === row.attended && prev._rows.length === 1 && prev.name === row.name && prev.outlet === row.outlet) continue;
      for (const r of prev._rows) updates.push({ range: `reg_attendance!A${r}:L${r}`, values: [attToRow(row)] });
    } else appends.push(attToRow(row));
  }
  if (updates.length) await updateRanges(updates);
  if (appends.length) await appendRows('reg_attendance!A:L', appends);
  if (updates.length || appends.length) historyCache = { at: 0, rows: null }; // 記者名單的出席紀錄要看得到剛存的
  return { ok: true, written: updates.length + appends.length, merged };
}

// ── 匯出 ──────────────────────────────────────────────────────────────
/** 出席名單 CSV：一人一列（報名者與現場補登），每個場次一欄打勾。沒出席任何一場的不列。 */
export async function exportAttendanceCsv(campaignId, { now = Date.now() } = {}) {
  const ov = await attendanceOverview(campaignId, { now });
  if (!ov.ok) return ov;
  const campaign = await getCampaign(ov.campaign_id);
  const regs = countedRegs(await loadRegs(), campaign.id);
  const byReg = new Map(regs.map((g) => [g.reg_id, g]));
  const people = new Map();
  for (const s of ov.sessions) {
    for (const p of s.people.filter((x) => x.attended)) {
      const g = byReg.get(p.reg_id);
      const cur = people.get(`reg:${p.reg_id}`) || { name: g.name, outlet: g.outlet, email: g.email, phone: g.phone, source: '報名', reg_id: g.reg_id, sessions: new Set() };
      cur.sessions.add(s.code); people.set(`reg:${p.reg_id}`, cur);
    }
    for (const w of s.walkins) {
      const cur = people.get(w.person_key) || { name: w.name, outlet: w.outlet, email: w.email, phone: '', source: '現場補登', reg_id: '', sessions: new Set() };
      cur.sessions.add(s.code); people.set(w.person_key, cur);
    }
  }
  const business = audienceOf(campaign) === 'business';
  const codes = ov.sessions.map((s) => s.code);
  const head = ['姓名', business ? '公司／單位' : '單位／媒體', 'Email', '手機', '來源', '報名編號', '出席場次數',
    ...ov.sessions.map((s) => `${s.code} ${s.dateLabel} ${s.title}`)];
  const lines = [head.map(csvCell).join(',')];
  const list = [...people.values()].sort((a, b) => a.outlet.localeCompare(b.outlet, 'zh-Hant') || a.name.localeCompare(b.name, 'zh-Hant'));
  for (const p of list) {
    lines.push([p.name, p.outlet, p.email, p.phone, p.source, p.reg_id, p.sessions.size, ...codes.map((c) => (p.sessions.has(c) ? '✓' : ''))].map(csvCell).join(','));
  }
  const st = ov.stats;
  lines.push('');
  lines.push([`報名 ${st.registered} 人`, `實際出席 ${st.attended} 人（含現場補登 ${st.walkins} 人）`, st.rate == null ? '' : `出席率 ${st.rate}%`].map(csvCell).join(','));
  return { ok: true, csv: '﻿' + lines.join('\r\n') + '\r\n', filename: `實際出席_${campaign.id}_${nowIso(now).slice(0, 10)}.csv`, count: list.length };
}

// ── 類似活動實際出席過的媒體 ──────────────────────────────────────────
// 「這類活動，過去真的會來的是誰」：給新的報名活動排邀請名單參考。
// 找類似活動用 lib/related-events.js 的 selectRelatedEvents()（只 import、不改它）：
// 候選池＝有出席紀錄、同一種對象（記者場對記者場、企業場對企業場）的其他報名活動；每一場的比對文字＝
// 報名活動名稱、簡稱、場次名稱、說明，加上關聯活動（events 表，reg_campaigns Q 欄）的名稱與新聞稿。
//
// 查詢字串先拿掉「記者會、研討會、論壇」這類每場都有的活動型態詞與年份：related-events 的 IDF 在候選池
// 只有兩三場時壓不下這些詞，不拿掉的話「AI 記者會」會跟每一場記者會都算類似。
const GENERIC_WORDS = /記者會|研討會|發表會|說明會|論壇|典禮|座談會?|活動|報名|媒體|系列|開幕|閉幕|20\d\d|1\d\d年|年度|第[一二三四五六七八九十\d]+屆/g;
const SIMILAR_MIN_SCORE = 2;
const SIMILAR_MAX_EVENTS = 3;

function campaignText(c, ev) {
  return [c.title, c.short_name, ...(c.sessions || []).map((s) => s.title), c.intro, ev ? ev[1] : '', ev ? ev[3] : ''].filter(Boolean).join('\n');
}

/**
 * 給一場活動，回「過去類似活動實際出席的媒體」。
 * 來源三選一（依序）：c＝報名活動代碼／event_id＝events 表的活動代碼／title＝還沒存檔的新活動名稱。
 * 回 { ok, similar:[{ id, title, date }], people:[{ name, outlet, times, events:[title] }] }
 * 同一個人跨活動去重：記者名單編號 > Email > 姓名＋單位。次數＝出席過幾場「類似活動」（同一場多個場次只算一次）。
 */
export async function similarAttendees({ c = '', event_id = '', title = '', audience = '' } = {}, { limit = 40 } = {}) {
  const campaigns = await loadCampaigns({ fresh: true });
  let events = [];
  try { events = await readEventRows(); } catch (e) { console.error('[attendance] 讀活動表失敗（只用報名活動本身的文字比對）:', e.message); }
  const evById = new Map(events.map((r) => [r[0], r]));

  let query = '', exclude = '', aud = audience === 'business' ? 'business' : 'media', linkedEvent = '';
  if (c) {
    const cur = campaigns.find((x) => x.id === String(c));
    if (!cur) return { ok: false, status: 404, error: '找不到這個報名活動' };
    const ev = evById.get(cur.event_id);
    query = [cur.title, cur.short_name, ...cur.sessions.map((s) => s.title), ev ? ev[1] : ''].filter(Boolean).join(' ');
    exclude = cur.id; aud = audienceOf(cur); linkedEvent = cur.event_id;
  } else if (event_id) {
    const ev = evById.get(String(event_id));
    if (!ev) return { ok: false, status: 404, error: '找不到這場活動' };
    query = String(ev[1] || '');
    linkedEvent = ev[0];
    aud = isBusinessEvent({ event_type: ev[13] }) ? 'business' : 'media';
    const linked = campaigns.find((x) => x.event_id === ev[0]);
    if (linked) { exclude = linked.id; aud = audienceOf(linked); }
  } else query = cleanText(title, 120);
  query = query.replace(GENERIC_WORDS, ' ');
  if (!query.trim()) return { ok: true, similar: [], people: [] };

  const att = (await loadAttendance()).filter((a) => a.attended);
  const withAtt = new Set(att.map((a) => a.campaign_id));
  const pool = campaigns
    .filter((x) => x.id !== exclude && withAtt.has(x.id) && audienceOf(x) === aud && x.status !== 'draft'
      && !(linkedEvent && x.event_id === linkedEvent))
    .map((x) => ({ id: x.id, name: x.title, knowledge_base: campaignText(x, evById.get(x.event_id)) }));
  const picked = selectRelatedEvents(query, pool, { maxEvents: SIMILAR_MAX_EVENTS, maxChars: Infinity, minScore: SIMILAR_MIN_SCORE });
  if (!picked.length) return { ok: true, similar: [], people: [] };

  const byId = new Map(campaigns.map((x) => [x.id, x]));
  const people = new Map();
  for (const p of picked) {
    const seenHere = new Set();
    for (const a of att.filter((x) => x.campaign_id === p.id)) {
      const key = a.roster_id ? `r:${a.roster_id}` : a.email ? `m:${a.email}` : `p:${pairKey(a.name, a.outlet)}`;
      if (seenHere.has(key)) continue; // 同一場活動出席多個場次只算一次
      seenHere.add(key);
      const cur = people.get(key) || { name: a.name, outlet: a.outlet, email: a.email, times: 0, events: [] };
      cur.times++; cur.events.push(byId.get(p.id)?.title || p.id);
      if (!cur.email && a.email) cur.email = a.email;
      people.set(key, cur);
    }
  }
  const dateOf = (x) => ((x.sessions || []).find((s) => s.status !== 'cancelled') || {}).date || '';
  return {
    ok: true,
    similar: picked.map((p) => ({ id: p.id, title: byId.get(p.id)?.title || p.name, date: dateOf(byId.get(p.id) || {}) })),
    people: [...people.values()]
      .sort((a, b) => b.times - a.times || a.outlet.localeCompare(b.outlet, 'zh-Hant') || a.name.localeCompare(b.name, 'zh-Hant'))
      .slice(0, limit)
      // 只回姓名、單位、次數、哪幾場：這份是跨活動彙整，同仁金鑰也看得到，不帶 Email／手機（要聯絡請走記者名單）
      .map((p) => ({ name: p.name, outlet: p.outlet, times: p.times, events: p.events }))
  };
}

// ── 記者名單 × 出席紀錄（批次 230）────────────────────────────────────
// 朱朱 12/09：「記者名單與邀訪，記者這邊也要鏈結活動報名，可以看到過去場次出席記者狀況。」
// 後台「記者與邀訪」的記者名單每一位旁邊列出：報過哪幾場、哪幾場真的有來、哪幾場報了沒來。
// 只讀報名與出席兩個分頁，**絕不讀 qa_log**（跟上面第 6 點同一個理由：不把記者跟他問過什麼連起來）。
// 只有管理員密碼讀得到（registration-api.js 沒把它放進同仁金鑰的清單）。不回 Email、電話。
const HISTORY_MAX_SIZE = 50;
/**
 * 每一位名單記者的出席紀錄。status：
 *   attended    有來（含現場補登）
 *   no_show     報了這一場、這一場有記出席，但他沒被勾
 *   unrecorded  報了、場次已經過了，可是那一場還沒記出席
 *   upcoming    報了、場次還沒到
 * 草稿活動、測試報名、取消的場次、企業場不算（跟報名統計同一個口徑）。
 */
export async function rosterAttendanceHistory({ q = '', page = 1, size = 30 } = {}, { now = Date.now() } = {}) {
  let all;
  try { all = await rosterHistoryAll(now); }
  catch (e) {
    // 讀不到試算表不能回「名單是空的」：畫面會以為一個記者都沒有
    console.error('[attendance] 記者名單出席紀錄讀取失敗:', e.message);
    return { ok: false, status: 503, error: '暫時讀不到記者名單或報名資料，請過一分鐘再試' };
  }
  // 只比姓名與媒體（不拿 Email 搜：這一頁刻意不碰 Email）
  const kw = String(q || '').trim().toLowerCase().slice(0, 40);
  const people = kw ? all.filter((r) => [r.name, r.outlet].some((v) => String(v || '').toLowerCase().includes(kw))) : all;
  const per = Math.min(HISTORY_MAX_SIZE, Math.max(5, Number(size) || 30));
  const pages = Math.max(1, Math.ceil(people.length / per));
  const p = Math.min(pages, Math.max(1, Number(page) || 1));
  return { ok: true, total: people.length, with_history: people.filter((x) => x.events.length).length, page: p, pages,
    people: people.slice((p - 1) * per, p * per) };
}

// 打字搜尋、翻頁都會再叫一次；整份算一次、記 60 秒，不要每個字都把四個分頁重讀一遍（Sheets 每分鐘讀取有上限）
const HISTORY_TTL_MS = 60 * 1000;
let historyCache = { at: 0, rows: null };
export function resetRosterHistoryCache() { historyCache = { at: 0, rows: null }; }
async function rosterHistoryAll(now) {
  if (historyCache.rows && now - historyCache.at < HISTORY_TTL_MS) return historyCache.rows;
  // 名單直接讀（不走 loadRosterIndex：那支讀失敗會回空名單，這裡要把錯丟出去）
  const rosterRows = await readRange('media_roster!A2:N');
  const roster = { byEmail: new Map(), byPair: new Map(), byId: new Map() };
  const meta = new Map();
  for (const r of rosterRows) {
    if (!r[0] || !r[1]) continue;
    const rec = { id: String(r[0]), name: String(r[1]), outlet: String(r[2] || ''), email: String(r[4] || '').trim().toLowerCase() };
    roster.byId.set(rec.id, rec);
    if (rec.email) roster.byEmail.set(rec.email, rec);
    roster.byPair.set(pairKey(rec.name, rec.outlet), rec);
    meta.set(rec.id, { beat: String(r[3] || ''), left: r[10] === 'left' });
  }
  const [campaigns, allRegs, att] = await Promise.all([loadCampaigns(), loadRegs(), loadAttendance()]);
  const today = todayTaipei(now);
  const hist = new Map(); // roster_id → Map(`${campaign}|${session}` → entry)
  const put = (rid, c, s, status, walkin) => {
    if (!rid || !roster.byId.has(rid)) return;
    const m = hist.get(rid) || new Map();
    const k = `${c.id}|${s.code}`;
    const prev = m.get(k);
    if (prev && prev.status === 'attended') return; // 同一場有任何一列算有來，就是有來
    m.set(k, { campaign_id: c.id, title: c.title, session: s.code, date: s.date, dateLabel: s.dateLabel, session_title: s.title, status, walkin: !!walkin });
    hist.set(rid, m);
  };
  for (const c of campaigns) {
    if (c.status === 'draft' || audienceOf(c) === 'business') continue;
    const regs = countedRegs(allRegs, c.id);
    const resolve = regResolver(allRegs, c.id, regs);
    const live = new Map(c.sessions.filter((s) => s.status !== 'cancelled').map((s) => [s.code, s]));
    const mine = att.filter((a) => a.campaign_id === c.id && live.has(a.session));
    const recorded = new Set(mine.map((a) => a.session));
    const marks = new Map();
    for (const a of mine) {
      const g = resolve(a);
      if (g) { const k = `${a.session}|${g.reg_id}`; marks.set(k, marks.get(k) === true || a.attended); }
      else if (a.source === 'walkin' && a.attended) put((roster.byId.has(a.roster_id) && a.roster_id) || rosterIdFor(roster, a), c, live.get(a.session), 'attended', true);
    }
    for (const g of regs) {
      const rid = rosterIdFor(roster, g);
      if (!rid) continue;
      for (const s of live.values()) {
        const k = `${s.code}|${g.reg_id}`;
        const came = marks.get(k) === true;
        if (!g.sessions.includes(s.code)) {
          // 沒報這一場：只有真的記了有來才列（記成「現場來的」）；勾掉的不能算成「報了沒來」
          if (came) put(rid, c, s, 'attended', true);
          continue;
        }
        const status = came ? 'attended'
          : s.date > today ? 'upcoming'
          : recorded.has(s.code) ? 'no_show' : 'unrecorded';
        put(rid, c, s, status, false);
      }
    }
  }
  const rows = [...roster.byId.values()].map((r) => {
    const events = [...(hist.get(r.id) || new Map()).values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const n = (st) => events.filter((e) => e.status === st).length;
    const m = meta.get(r.id) || {};
    // 排序用「最近一次已經發生的」場次（只報了下個月那場的人，不該排在上週真的來的人前面）
    const past = events.find((e) => e.status !== 'upcoming');
    return { id: r.id, name: r.name, outlet: r.outlet, beat: m.beat || '', left: !!m.left,
      attended: n('attended'), no_show: n('no_show'), registered: events.filter((e) => !e.walkin).length,
      last: past ? past.date : '', events };
  })
    // 有紀錄的排前面（最近參加的最前），其餘照單位、姓名
    .sort((a, b) => (b.events.length ? 1 : 0) - (a.events.length ? 1 : 0) || String(b.last).localeCompare(String(a.last))
      || a.outlet.localeCompare(b.outlet, 'zh-Hant') || a.name.localeCompare(b.name, 'zh-Hant'));
  historyCache = { at: now, rows };
  return rows;
}
