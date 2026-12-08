// 本機看活動報名後台的「實際出席」（批次 227）。
//
//   node tools/reg-ui-check/attendance-preview.mjs      （預設 http://localhost:5227，密碼 pw）
//   /registrations#/c/tw2026/att    已辦完的活動：勾出席、補登
//   /registrations#/new             新增活動：活動名稱打「2027 產業趨勢眺望研討會」→ 出現類似活動出席過的媒體
//
// 後端是真的 api/events.js → lib/registration-api.js → lib/reg-attendance.js；Google Sheets 換成記憶體假試算表。
// 全部是虛構資料，不碰任何正式資料、不呼叫 AI、不碰網路。
import { register } from 'node:module';
register('../../test/loader-82.mjs', import.meta.url);
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';

Object.assign(process.env, { ADMIN_PASSWORD: 'pw', GOOGLE_SPREADSHEET_ID: 'sheet', LINE_CHANNEL_SECRET: 'testsecret' });
const ROOT = path.join(import.meta.dirname, '..', '..');
const { book, reset } = await import('../../test/fakes-sheets82.mjs');
const R = await import('../../lib/registration.js');
const events = (await import('../../api/events.js')).default;

async function call(body) {
  let code = 200, json;
  const out = { setHeader() {}, status(c) { code = c; return out; }, json(o) { json = o; return out; }, end() { return out; }, send() { return out; } };
  await events({ method: 'POST', headers: { 'x-admin-password': 'pw' }, query: {}, body }, out);
  if (code !== 200) throw new Error(JSON.stringify(json));
  return json;
}

reset(); R.resetRegistrationState();
book.events = [['id'], ['ev-tw', '2026 產業趨勢眺望研討會', '', '眺望研討會：半導體、淨零、智慧醫療的產業趨勢。', 'active', '2026-11-18', '', '', '', '工研院', '', '09:30', '', '研討會', '', '', '', '']];
book.media_roster = [['id', 'name', 'outlet', 'beat', 'email', 'phone', 'a', 'b', 'c', 'd', 'status'],
  ['M0001', '虛構記者甲', '範例日報', '', 'a@example.com', '', 0, 0, 0, '', 'active'],
  ['M0002', '虛構記者乙', '範例電視台', '', 'b@example.com', '', 0, 0, 0, '', 'active']];
await call({ action: 'reg_admin_save_campaign', id: 'tw2026', title: '2026 產業趨勢眺望研討會', status: 'open', event_id: 'ev-tw', venue: '工研院中興院區',
  sessions_text: 'A1｜2026-11-18｜09:30-12:00｜開幕論壇｜國際會議廳\nB1｜2026-11-19｜09:30-12:00｜半導體趨勢｜201 廳\nC1｜2026-12-22｜14:00-16:00｜年終加場｜201 廳' });
const people = [['王小明', '範例日報'], ['李小華', '範例晚報'], ['陳大同', '範例財經'], ['林美玲', '範例電視台'], ['張志強', '範例廣播'], ['黃雅婷', '範例週刊'], ['吳建國', '範例新聞網'], ['周佳慧', '範例通訊社']];
for (const [i, [name, outlet]] of people.entries()) {
  await call({ action: 'reg_admin_add', c: 'tw2026', name, outlet, email: `p${i}@example.com`, sessions: i % 3 === 0 ? ['A1', 'B1'] : ['A1'] });
}
const regs = book.registrations.slice(1);
await call({ action: 'reg_admin_attendance_save', c: 'tw2026', session: 'A1',
  marks: regs.map((r, i) => ({ reg_id: r[0], attended: i !== 2 && i !== 5 })),
  walkins: [{ name: '虛構記者甲', outlet: '範例日報' }, { name: '趙小芬', outlet: '範例雜誌' }] });
await call({ action: 'reg_admin_save_campaign', id: 'spring27', title: '2027 春季技術說明會', status: 'open',
  sessions_text: 'A1｜2027-03-15｜14:00-16:00｜技術說明會｜國際會議廳' });

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/api/events') {
    let raw = ''; for await (const c of req) raw += c;
    let code = 200;
    const out = { setHeader: (k, v) => res.setHeader(k, v), status(c) { code = c; return out; },
      json(o) { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); return out; },
      end(x) { res.statusCode = code; res.end(x); return out; }, send(x) { res.statusCode = code; res.end(x); return out; } };
    try { await events({ method: req.method, headers: req.headers, socket: req.socket, query: Object.fromEntries(u.searchParams), body: raw ? JSON.parse(raw) : {} }, out); }
    catch (e) { console.error(e); res.statusCode = 500; res.end('{}'); }
    return;
  }
  const name = { '/registrations': 'registrations.html', '/register': 'register.html' }[u.pathname] || u.pathname;
  const f = path.join(ROOT, 'public', name);
  if (!f.startsWith(path.join(ROOT, 'public')) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(''); }
  res.setHeader('content-type', f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.css') ? 'text/css' : 'application/javascript');
  res.end(fs.readFileSync(f));
}).listen(Number(process.env.PORT || 5227), () => console.log(`http://localhost:${process.env.PORT || 5227}/registrations （密碼 pw）`));
