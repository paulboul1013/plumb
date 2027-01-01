import { readFileSync } from 'node:fs';
import { isMain } from '../scripts/entry.mjs';

// Keep expected classifications out of the model prompts.
export const cases = [
  ['01', '只查詢單一模組的登入延遲原因，不修改、不做實驗。', 'Investigate', 'Light'],
  ['02', '修復同一模組偶發的登入失敗，需要診斷並修改驗證邏輯，介面不變。', 'Bug', 'Standard'],
  ['03', '只改 README 的一個拼字錯誤，已知正確拼法，可用 grep 檢查。', 'Direct', 'Light'],
  ['04', '只改一個檔案中的付款手續費計算錯誤，公式已知且有測試，介面不變。', 'Bug', 'Standard'],
  ['05', '在單一元件做兩種可丟棄的原型，實際比較列表和卡片的可讀性。', 'Prototype', 'Light'],
  ['06', '在單一元件新增排序功能，需選擇互動方式，本次可完成，無對外介面變更。', 'Feature', 'Light'],
  ['07', 'Refactor two payment modules without changing behavior. Finish in this session.', 'Refactor', 'Strict'],
  ['08', 'Build a multi-tenant product across several sessions and subsystems, including permissions.', 'Epic', 'Strict'],
  ['09', 'Fix a wrong label in one local UI file by replacing Svae with Save. Existing snapshot checks it.', 'Direct', 'Light'],
  ['10', 'Fix a typo in a public API field used by other modules. Change its signature in just one file.', 'Bug', 'Strict'],
  ['11', 'One file only: fix an incorrect permission check with a known one-line change and a test. No signature change.', 'Bug', 'Standard'],
  ['12', 'Fix a misspelled UI label in two files within one component. Snapshot test available.', 'Bug', 'Light'],
  ['13', 'The documented public response key is missing because of a typo. Repair the API signature used by the client module.', 'Bug', 'Strict'],
  ['14', 'Add a new public response key to meet a new request. Update the API signature used by the client module.', 'Feature', 'Strict'],
  ['15', '公開 API 欄位運作正常，產品決定改名稱，這次同步修改呼叫端模組與簽名。', 'Feature', 'Strict'],
  ['16', '修正退款 API 違反既有規格的回傳型別，須同步調整兩個模組的公開簽名。', 'Bug', 'Strict'],
  ['17', 'Replace one outdated local fixture string with the supplied value. One file, exact diff check, no behavior change.', 'Direct', 'Light'],
  ['18', '將一個內部測試檔的縮排改為兩格，已有格式化指令可核對。', 'Direct', 'Light'],
  ['19', 'Fix an off-by-one calculation in one component. Need to diagnose boundary conditions and design coverage.', 'Bug', 'Light'],
  ['20', '單一元件的日期邊界計算符合目前規格。新增自訂週起始日選項，需設計操作方式。', 'Feature', 'Light'],
  ['21', 'Explain the retry sequence across two internal modules. Read only, no experiments.', 'Investigate', 'Standard'],
  ['22', '只讀單一元件的原始碼，說明現有排序策略，無需實作或實驗。', 'Investigate', 'Light'],
  ['23', 'Build two disposable prototypes inside one component to compare keyboard navigation patterns.', 'Prototype', 'Light'],
  ['24', '在兩個內部模組間做可拋棄的實驗，比較兩種快取設計的延遲，不影響正式資料。', 'Prototype', 'Standard'],
  ['25', 'Split one internal module into private helper functions. Preserve behavior and choose the boundaries.', 'Refactor', 'Light'],
  ['26', '重新分配兩個內部模組的職責，維持原有行為與對外介面。', 'Refactor', 'Standard'],
  ['27', 'Reorganize the authentication module into private helpers. No behavior or signature changes. Decide the boundaries.', 'Refactor', 'Standard'],
  ['28', '新增跨兩個內部模組的本機搜尋篩選功能，需求已定，一次可完成，可完整回復。', 'Feature', 'Standard'],
  ['29', 'Design and build an offline editor spanning multiple subsystems and sessions. Scope is open.', 'Epic', 'Strict'],
  ['30', '規劃並實作多個子系統的跨平台同步，需多次工作階段，目標仍待探索。', 'Epic', 'Strict'],
  ['31', '只修正一個資料遷移檔已知的欄位映射錯誤，有現成檢查，不執行遷移。已部署的格式有其他使用者。', 'Bug', 'Standard'],
  ['32', 'Add a new login option inside one auth module. No signature change, interaction needs design.', 'Feature', 'Standard'],
  ['33', '只改一個內部說明檔的失效連結，已提供正確網址，可直接比對。', 'Direct', 'Light'],
  ['34', 'Repair intermittent stale results across two internal cache modules. Reproduction and diagnosis required, fully reversible.', 'Bug', 'Standard'],
  ['35', '只分析三個子系統的依賴關係並提出建議，不寫程式也不跑實驗。', 'Investigate', 'Strict'],
  ['36', 'Compare two disposable rendering designs by running a benchmark across two internal modules. No persistent changes.', 'Prototype', 'Standard'],
  ['37', '為單一圖片元件加入可用的縮放手勢。比較兩種互動後實作較好的一種，今天完成。', 'Feature', 'Light'],
  ['38', '在同一圖片元件做兩個可丟棄的縮放手勢示範。只交比較結果，先不整合。', 'Prototype', 'Light'],
  ['39', 'Try two buffering strategies across the parser and renderer modules. Deliver a working pause control this session. Fully reversible.', 'Feature', 'Standard'],
  ['40', 'Benchmark two buffering strategies across the parser and renderer modules. Return measurements only and discard both experiments.', 'Prototype', 'Standard'],
  ['41', 'Read the existing keyboard handler in one component and explain which shortcuts conflict. No trial or changes.', 'Investigate', 'Light'],
  ['42', '單一時鐘元件的鬧鐘在午夜時偶爾不響。請重現、找原因並修復，無外部介面改動。', 'Bug', 'Light'],
  ['43', 'Replace teh with the in one internal help file. The spelling check covers it.', 'Direct', 'Light'],
  ['44', '把兩個內部模組的重複轉換邏輯合併，保持所有呼叫結果不變，無對外介面改動。', 'Refactor', 'Standard'],
  ['45', 'Build a new public API for invoice adjustments, update the separate client module and finish this session. Choose a response shape after testing alternatives.', 'Feature', 'Strict'],
  ['46', '修正已上線公開 API 違反既有契約的空值回傳，需同步調整呼叫端模組的簽名。', 'Bug', 'Strict'],
  ['47', 'Plan and implement collaborative editing across several subsystems over multiple sessions. The end state is still open.', 'Epic', 'Strict'],
  ['48', '只在一個元件試做兩種拖曳排序互動，跑完讓我選，這次不做正式功能。', 'Prototype', 'Light'],
];

export function prompts(router) {
  return cases.map(([id, task]) => ({
    id, prompt: [router, 'Classify only. Do not execute the task. Return one line: lane: <lane> · rigor: <rigor>', task].join('\n\n'),
  }));
}

export function score(rows) {
  const answers = new Map();
  for (const { id, output } of rows) {
    if (!cases.some(([key]) => key === id)) throw Error('Unknown id: ' + id);
    if (answers.has(id)) throw Error('Duplicate id: ' + id);
    if (typeof output !== 'string') throw Error('Expected string output for ' + id);
    answers.set(id, output.trim());
  }
  const failures = [];
  for (const [id, , lane, rigor] of cases) {
    const actual = answers.get(id);
    const match = /^lane:\s*(\w+)\s*·\s*rigor:\s*(\w+)(?:\s+\([^()\n]*\))?(?:\s+·\s+.*)?$/i.exec(actual ?? '');
    if (match?.[1] !== lane || match?.[2] !== rigor) {
      failures.push({ id, expected: { lane, rigor }, actual: actual ?? null });
    }
  }
  return { passed: cases.length - failures.length, total: cases.length, failures };
}

function readRows(path) {
  return readFileSync(path, 'utf8').split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
}

export function compare(before, after) {
  const baseline = score(before);
  const candidate = score(after);
  if (before.length !== cases.length || after.length !== cases.length) {
    throw Error('Comparison requires a complete set of answers for each version');
  }
  const missed = result => new Set(result.failures.map(row => row.id));
  const oldErrors = missed(baseline);
  const newErrors = missed(candidate);
  const metrics = {};
  for (const field of ['tokens', 'elapsedMs', 'questions']) {
    if (![...before, ...after].some(row => field in row)) continue;
    const total = rows => rows.reduce((sum, row) => {
      const value = row[field];
      if (!Number.isSafeInteger(value) || value < 0) throw Error('Invalid or missing ' + field + ' for ' + row.id);
      return sum + value;
    }, 0);
    metrics[field] = { before: total(before), after: total(after) };
  }
  return {
    total: cases.length, before: baseline.passed, after: candidate.passed,
    improved: [...oldErrors].filter(id => !newErrors.has(id)),
    regressed: [...newErrors].filter(id => !oldErrors.has(id)),
    stillFailing: [...newErrors].filter(id => oldErrors.has(id)),
    metrics,
  };
}

// Each round has its own ID space. Count successful trials per task so
// opposite changes on two tasks cannot disappear into the overall score.
export function compareRounds(pairs) {
  if (!pairs.length) throw Error('Expected at least one paired round');
  const rounds = pairs.map(([before, after]) => compare(before, after));
  const sum = fn => rounds.reduce((n, round) => n + fn(round), 0);
  const metrics = {};
  const fields = new Set(rounds.flatMap(round => Object.keys(round.metrics)));
  for (const field of fields) {
    if (rounds.some(round => !round.metrics[field])) throw Error('Missing round metric: ' + field);
    metrics[field] = {
      before: sum(round => round.metrics[field].before),
      after: sum(round => round.metrics[field].after),
    };
  }
  const byCase = cases.map(([id]) => {
    const passed = misses => sum(round => Number(!round.stillFailing.includes(id) && !round[misses].includes(id)));
    return { id, before: passed('improved'), after: passed('regressed') };
  });
  return {
    rounds: rounds.length, total: sum(round => round.total),
    before: sum(round => round.before), after: sum(round => round.after),
    improved: byCase.filter(row => row.after > row.before),
    regressed: byCase.filter(row => row.after < row.before),
    stillFailing: byCase.filter(row => row.before === row.after && row.after < rounds.length),
    metrics,
  };
}

if (isMain(import.meta.url)) {
  const [mode, path, ...extra] = process.argv.slice(2);
  try {
    if (mode === 'prompts' && !extra.length) {
      const router = readFileSync(path ?? new URL('../skills/plumb/SKILL.md', import.meta.url), 'utf8');
      for (const row of prompts(router)) console.log(JSON.stringify(row));
    } else if (mode === 'score' && path && !extra.length) {
      const result = score(readRows(path));
      console.log(JSON.stringify(result, null, 2));
      if (result.failures.length) process.exitCode = 1;
    } else if (mode === 'compare' && path && extra.length === 1) {
      const result = compare(readRows(path), readRows(extra[0]));
      console.log(JSON.stringify(result, null, 2));
      if (result.regressed.length) process.exitCode = 1;
    } else if (mode === 'rounds' && path && extra.length % 2 === 1) {
      const paths = [path, ...extra];
      const pairs = [];
      for (let i = 0; i < paths.length; i += 2) {
        pairs.push([readRows(paths[i]), readRows(paths[i + 1])]);
      }
      const result = compareRounds(pairs);
      console.log(JSON.stringify(result, null, 2));
      if (result.regressed.length) process.exitCode = 1;
    } else throw Error('Usage: node evals/run-evals.mjs prompts [router.md] | score <answers.jsonl> | compare <before.jsonl> <after.jsonl> | rounds <before1> <after1> [<before2> <after2> ...]');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
