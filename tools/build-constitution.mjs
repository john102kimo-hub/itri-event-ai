// 從 docs/constitution.md 產生 public/constitution.json（批次 223），給後台「AI 憲法」與各對象「通則規範」頁讀。
//
//   node tools/build-constitution.mjs          重產
//   node tools/build-constitution.mjs --check  只比對，不一致就以非 0 結束（test-batch223 用）
//
// 為什麼不手抄：憲法改了、頁面沒跟著改，同仁看到的就是過期的保證。條號、條文、程式出口、測試一律從 md 讀；
// md 是唯一來源，這支只負責搬。
//
// 「這一條適用哪些對象」與理由寫在下面的 TA_MAP，刻意不寫進 docs/constitution.md：那份是憲法本文，
// 適用對象是後台的呈現方式，不該為了畫面去改憲法。md 多了一條、這裡沒標對象，--check 會紅。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const SRC = 'docs/constitution.md';
const OUT = 'public/constitution.json';

// 對象代號：media＝媒體（記者）、business＝業務（企業客戶）、public＝廠商／一般民眾、internal＝只管後台與同仁
export const TA_LABEL = { media: '媒體', business: '業務', public: '廠商／一般民眾', internal: '後台與同仁' };

export const TA_MAP = {
  1: { ta: ['media', 'business', 'public'], why: '米亞送到任何人面前的字都經過轉換，三種對象都看得到。' },
  2: { ta: ['media', 'business', 'public'], why: '還沒發布的場次（包括客戶專屬頁）對外一律問不到。' },
  3: { ta: ['media'], why: '媒體邀請函只用在記者會這類對外場次。' },
  4: { ta: ['media', 'business'], why: '企業場不出現在記者的清單與答案裡：保護客戶，也避免記者看到。' },
  5: { ta: ['business'], why: '企業場的回答不能出現知識庫沒寫的金額。' },
  6: { ta: ['media', 'business'], why: 'LINE 上的回覆（記者與客戶都用 LINE 問）。' },
  7: { ta: ['media'], why: '一般場次答不出來時轉真人，對象是記者。' },
  8: { ta: ['media'], why: '聲明稿類敏感場次是對媒體的口徑。' },
  9: { ta: ['internal'], why: '後台助理只給同仁用。' },
  10: { ta: ['internal'], why: '後台助理送給模型的聯絡方式先換成代號。' },
  11: { ta: ['media'], why: '不取、不存記者的 LINE 名稱與大頭貼。' },
  12: { ta: ['internal'], why: '管理員密碼。' },
  13: { ta: ['business', 'public'], why: '洽詢單與廠商聯絡資料放另一本試算表。' },
};

// 「法規」段是一句用「；」分開的清單；逐項標對象。md 改了措辭、這裡對不上就 --check 紅。
export const REG_MAP = [
  { match: /^不跨場次歸納結論/, ta: ['media', 'business', 'public'] },
  { match: /^不承諾時程、技術成效與智財條件/, ta: ['business', 'media'] },
  { match: /^已結束的場次說明時間/, ta: ['media', 'public'] },
  { match: /^LINE 回覆長度/, ta: ['media', 'business'] },
  { match: /^主管訓練的提問與講評規則/, ta: ['media', 'business'] },
  { match: /^機構一般資料/, ta: ['media', 'business', 'public'] },
  { match: /^同仁用對話交代的回答偏好/, ta: ['media', 'business', 'public'] },
];

const stripMd = (s) => s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').trim();
const codeList = (cell) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

export function parseConstitution(md) {
  const text = md.replace(/\r\n/g, '\n');
  const section = (title) => {
    const i = text.indexOf(`\n## ${title}`);
    if (i < 0) throw new Error(`${SRC} 找不到「## ${title}」`);
    const rest = text.slice(i + 1);
    const j = rest.indexOf('\n## ', 3);
    return rest.slice(rest.indexOf('\n') + 1, j < 0 ? undefined : j).trim();
  };
  const articles = [];
  for (const line of section('憲法').split('\n')) {
    const m = /^\| (\d+) \| (.+) \| (.+) \| (.+) \|$/.exec(line);
    if (!m) continue;
    const [, no, body, exits, tests] = m;
    const [main, ...edge] = body.split(/邊界：/);
    articles.push({
      no: Number(no),
      text: stripMd(main),
      boundary: edge.length ? stripMd(edge.join('邊界：')) : '',
      exits: codeList(exits),
      tests: codeList(tests).length ? codeList(tests) : [stripMd(tests)],
    });
  }
  const regText = section('法規（提示詞或設定；重要但不是保證）').replace(/[。\s]+$/, '');
  const regulations = regText.split('；').map((s) => s.trim()).filter(Boolean);
  const acts = section('法案（單場）').replace(/[。\s]+$/, '').split('、').map((s) => s.trim()).filter(Boolean);
  return { articles, regulations, acts };
}

export function build(md) {
  const { articles, regulations, acts } = parseConstitution(md);
  const missing = articles.filter((a) => !TA_MAP[a.no]).map((a) => a.no);
  if (missing.length) throw new Error(`第 ${missing.join('、')} 條還沒標適用對象：請在 tools/build-constitution.mjs 的 TA_MAP 補上`);
  const extra = Object.keys(TA_MAP).map(Number).filter((n) => !articles.some((a) => a.no === n));
  if (extra.length) throw new Error(`TA_MAP 有第 ${extra.join('、')} 條，但憲法裡沒有：請刪掉`);
  const regs = regulations.map((r) => {
    const hit = REG_MAP.find((x) => x.match.test(r));
    if (!hit) throw new Error(`法規「${r}」還沒標適用對象：請在 REG_MAP 補上`);
    return { text: r, ta: hit.ta };
  });
  return {
    source: SRC,
    note: '本檔由 tools/build-constitution.mjs 從 docs/constitution.md 產生，請勿手改。',
    ta_label: TA_LABEL,
    articles: articles.map((a) => ({ ...a, ta: TA_MAP[a.no].ta, why: TA_MAP[a.no].why })),
    regulations: regs,
    acts,
  };
}

export const serialize = (obj) => JSON.stringify(obj, null, 2) + '\n';

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const md = fs.readFileSync(path.join(ROOT, SRC), 'utf8');
  const want = serialize(build(md));
  const outPath = path.join(ROOT, OUT);
  if (process.argv.includes('--check')) {
    const have = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8').replace(/\r\n/g, '\n') : '';
    if (have !== want) { console.error(`❌ ${OUT} 跟 ${SRC} 不一致：請跑 node tools/build-constitution.mjs`); process.exit(1); }
    console.log(`✅ ${OUT} 跟 ${SRC} 一致`);
  } else {
    fs.writeFileSync(outPath, want);
    console.log(`已產生 ${OUT}`);
  }
}
