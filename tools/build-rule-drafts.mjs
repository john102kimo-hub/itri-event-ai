// 從 docs/answer-rules-draft.md 產生 public/answer-rules-draft.json（批次 234），給後台「通則規範」頁顯示建議稿。
//
//   node tools/build-rule-drafts.mjs          重產
//   node tools/build-rule-drafts.mjs --check  只比對，不一致就以非 0 結束
//
// md 是唯一來源。這份 JSON 只有瀏覽器讀：api／lib 不讀它，建議稿不會自己進 prompt
// （要生效，管理員得在畫面上帶入、按儲存，走的是跟手打一樣的 answer_rules_save）。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { RULES_MAX_LEN } from '../lib/answer-rules.js';

const ROOT = path.join(import.meta.dirname, '..');
const SRC = 'docs/answer-rules-draft.md';
const OUT = 'public/answer-rules-draft.json';
const TAS = ['common', 'media', 'business', 'public'];

export function build(md) {
  const text = md.replace(/\r\n/g, '\n');
  const drafts = {};
  for (const ta of TAS) {
    const section = text.split(/\n## /).find((s) => s.split('\n')[0].includes(`（${ta}）`));
    const block = section && section.match(/\n```text\n([\s\S]*?)\n```/);
    if (!block) throw new Error(`${SRC}：找不到「（${ta}）」那一節的 \`\`\`text 區塊`);
    drafts[ta] = block[1].trim();
    if (drafts[ta].length > RULES_MAX_LEN) throw new Error(`${ta} 建議稿超過 ${RULES_MAX_LEN} 字（${drafts[ta].length}）`);
  }
  return { source: SRC, note: '本檔由 tools/build-rule-drafts.mjs 產生，請勿手改。建議稿不會自動生效。', drafts };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const next = JSON.stringify(build(fs.readFileSync(path.join(ROOT, SRC), 'utf8')), null, 2) + '\n';
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(path.join(ROOT, OUT)) ? fs.readFileSync(path.join(ROOT, OUT), 'utf8').replace(/\r\n/g, '\n') : '';
    if (cur !== next) { console.error(`${OUT} 跟 ${SRC} 不一致，請跑 node tools/build-rule-drafts.mjs`); process.exit(1); }
  } else {
    fs.writeFileSync(path.join(ROOT, OUT), next);
    console.log(`已寫入 ${OUT}`);
  }
}
