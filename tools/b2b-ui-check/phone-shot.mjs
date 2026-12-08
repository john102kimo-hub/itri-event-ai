// 手機寬度截圖（批次 226）：無頭 Chrome 的視窗最窄約 500px，iframe 版（/__phone）在新版 Chrome 會掉登入，
// 改用 DevTools 協定直接把畫面設成 390px 寬（等同手機），不需要 playwright。
//   node tools/b2b-ui-check/phone-shot.mjs 輸出.png "http://localhost:5225/b2b#k=…" [寬=390] [等待毫秒=3000]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [out, url, width = '390', wait = '3000'] = process.argv.slice(2);
if (!out || !url) { console.error('用法：node phone-shot.mjs 輸出.png 網址 [寬] [等待毫秒]'); process.exit(2); }
if (!/^http:\/\/localhost:\d+\//.test(url)) { console.error('只截本機假資料伺服器（http://localhost:…）'); process.exit(2); }
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9300 + Math.floor(Math.random() * 500);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'b2b-shot-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { /* 還沒起來 */ }
  }
  if (!target) throw new Error('Chrome 沒有起來');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
  const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  await send('Emulation.setDeviceMetricsOverride', { width: +width, height: 900, deviceScaleFactor: 1, mobile: true });
  await send('Page.enable');
  await send('Page.navigate', { url });
  await sleep(+wait);
  // ADMIN_PWD=pw：用「後台管理員密碼」登入（假資料伺服器的假密碼），再重新載入
  if (process.env.ADMIN_PWD) {
    await send('Runtime.evaluate', { expression: `document.getElementById('pwd').value=${JSON.stringify(process.env.ADMIN_PWD)};document.getElementById('pwd-go').click()` });
    await sleep(+wait);
  }
  const { result } = await send('Runtime.evaluate', { expression: 'document.documentElement.scrollHeight', returnByValue: true });
  const h = Math.min(4000, result.result.value || 900);
  await send('Emulation.setDeviceMetricsOverride', { width: +width, height: h, deviceScaleFactor: 1, mobile: true });
  await sleep(500);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  console.log(out);
  ws.close();
} finally {
  chrome.kill();
}
