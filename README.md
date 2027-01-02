# plumb

<p align="center"><img src="docs/plumb-icon.png" alt="plumb icon" width="140"></p>

![plumb 高速公路：任務經路由交流道分到不同車道並判定車種（嚴謹度），每台車都過同一排 ETC 門架（步驟），車種越大每一站做得越重](docs/plumb-workflow.png)

給 coding agent 用的工程流程：每個任務先分**車道**（lane），再依大小與可逆性定**嚴謹度**（rigor），做完拿真實結果驗證。

結合 [mattpocock/skills](https://github.com/mattpocock/skills)（先對齊再動手、spec、tickets、TDD）與 [cursor/plugins pstack](https://github.com/cursor/plugins/tree/main/pstack)（依任務路由、在真實介面驗證、把教訓寫成檢查腳本）。

## 快速開始

**Claude Code**

```bash
git clone https://github.com/paulboul1013/plumb.git plumb
claude plugin marketplace add ./plumb
claude plugin install plumb@plumb-local
```

**Codex**（在 plumb 目錄執行）

```bash
codex plugin marketplace add "$PWD"
codex plugin add plumb@plumb-local
```

Codex 需在 `/hooks` 信任 plumb 的 hook 才會執行，細節見 [Codex 工作流程](skills/plumb/CODEX.md)。

**每個專案設定一次**：執行 `/plumb:setup`（Codex 用 `$plumb:setup`）。它會讀 repo 後寫出 `docs/agents/plumb.md`，記錄：

- Tracker：GitHub、GitLab 或本機 `.plumb/<功能名>/tickets/`
- Checks：typecheck、lint、測試指令
- Run surface：怎麼啟動和操作 app
- Domain docs：詞彙表（`GLOSSARY.md`、`CONTEXT.md` 等）與 ADR 位置

## 怎麼用

直接用一般的話描述任務。agent 會先印出分類，再照該車道的步驟做：

```
lane: Bug · rigor: Light (S, two-way) · why: 只改 cart.js 的加總邏輯
```

| 車道 | 什麼時候 | 例子 |
| --- | --- | --- |
| Investigate | 只是問問題，只讀不改 | 「這個 retry 機制怎麼運作？」 |
| Prototype | 只交付實驗結果或可丟棄的示範 | 「列表用卡片還是表格？做出來看看」 |
| Direct | 單檔機械式修改，S、可逆、驗證明確，沒有設計或操作風險。排除權限、資安、金流、資料遷移與公開契約 | 修正 README 錯字 |
| Bug | 修正既有錯誤（含公開 API 拼字錯誤）、效能退化或不穩定 | 「數量 2 的時候總價算錯」 |
| Refactor | 結構要變、行為不變 | 「把 auth 模組拆成兩個檔案」 |
| Feature | 本次交付可用的新行為，即使要先做設計實驗 | 「訂單加上折扣碼功能」 |
| Epic | 跨 session，或終點還看不清楚 | 「我們要做多租戶，先規劃」 |

分類不對就直接糾正，例如「這是單向改動，用 Strict」。

## 嚴謹度

| 大小 | 可 revert | 不可 revert（migration、公開 API、資安、金流） |
| --- | --- | --- |
| S 單一模組 | Light | Standard |
| M 跨模組邊界 | Standard | Strict |
| L 跨子系統或 session | Strict | Strict |

- **Light**：一句話確認目標，跑最近的檢查。
- **Standard**：單一、可逆的工作可由主代理直接實作，仍需獨立審查。
- **Strict**：完整對齊、多方案設計、三軸加對抗 review。

### v0.4.0 的執行方式

路由器先判斷任務大小和風險，再按需讀取執行、失敗處理或檢查指引。Light 可直接完成。Strict、不可逆的變更和 Epic 仍使用隔離的工作區。

在受信任的專案中，若測試唯讀、可重現，且所有輸入都能追蹤，可在外掛根目錄執行以下命令。

~~~bash
bash scripts/record.sh example suite --local node --test
~~~

同一任務限用 node --test 或 python3 -m unittest。只有執行前後狀態一致的成功紀錄能在 15 分鐘內重用。看到「reused:」代表讀取原紀錄。若依賴忽略檔、外部服務、時間、標準輸入或可變依賴，請用一般的「--」重新執行。發版、實際驗收、基準對照及使用者要求重跑時也一律重新執行。詳見 [檢查規則](skills/plumb/CHECKS.md)。
- **設計門**：形狀之後難改（schema、權限模型）時，不論嚴謹度都比較 2 到 3 種設計。
- **動作門**：刪資料、部署、force-push、merge、對外發訊息前一定停下來問你。

證據改變就重新分類。完整規則見 [skills/plumb/SKILL.md](skills/plumb/SKILL.md)。

## 常見情境

**agent 問你問題時**：`align` 只問只有你能決定的事，每題附建議答案。回「yes」即接受，也可一次回多題，例如「Q1 yes，Q2 改成每月重置」。

**大型工作（Epic）**：

```
（終點不清楚時先用 align 問出終點）
align + domain ─► spec ─► tickets ─► check-tickets.mjs   （同一個 session 做完）
        ├─ implement：每張 ticket 開新 session，說「implement ticket 03」
        └─ 一次做完：說「把這個 spec 一次做完」，依依賴平行實作
review（三軸）─► deliver ─► /plumb:retro
```

檢查 tickets 與列出可開工的 ticket（GitHub tracker 改用 `--github <owner/repo> <spec issue>`，指令見 [skills/setup/GITHUB.md](skills/setup/GITHUB.md)）：

```bash
node <plumb 目錄>/scripts/check-tickets.mjs .plumb/<功能名>/tickets --frontier
```

**讓它自己跑**：說「我要離開，你自己跑完」，agent 會採用建議答案，最後把這些決定列給你推翻。動作門仍會停下來問。

## 指令

只有你能呼叫：

| 指令 | 用途 |
| --- | --- |
| `/plumb:setup` | 設定 repo，每個專案第一次用前執行 |
| `/plumb:retro` | 回顧 session、失敗紀錄、修正 commit 和 PR 留言裡的錯誤，把教訓變成 lint、測試或規範 |
| `/plumb:ketchup` | 離開後回來，白話整理發生了什麼、有什麼等你決定 |

不確定用什麼就問 `/plumb:help`，例如「/plumb:help 我想修一個偶爾才發生的 bug」。

也可以直接叫單一 skill，不走完整車道：`/plumb:diagnose`、`/plumb:review`、`/plumb:align`、`/plumb:prove`。完整清單見 [skills/](skills/)。

## Hooks

| Hook | 作用 |
| --- | --- |
| SessionStart（只有 Codex） | 告知 plumb 的安裝路徑 |
| PreToolUse（git 防護） | 擋下會丟掉未 commit 內容的 git 指令（`reset --hard`、`checkout --`、`clean -f` 等）；也擋下同一行「stash、跑指令、再 pop」（中間只有 git 指令時放行），改用 `scripts/run-at.mjs`；對 `plumb-builder` 更嚴格，連 `stash` 也擋 |
| PreToolUse（PR 發佈） | 擋下直接改 PR 內文的寫法，改用 `scripts/pr-publish.mjs` 檢查後再送 |
| Stop（review 防漏，只有 Claude Code） | 走過 plumb 路由、還有這次改動未 commit、卻沒跑 review 就要結束時，提醒一次；Light 與不需 review 的車道不提醒 |
| PostToolUse（標籤讀回） | gh 加標籤後讀回確認，沒權限被默默丟掉時會提醒 |

設 `PLUMB_HOOK=off` 可關閉 hook。

**和 pstack 並存**：pstack 的 SessionStart hook 會要求先走它的路由。要用 plumb 時，在 `~/.claude/pstack-models.md` 設 `session hook: off`。詳見 [docs/pstack-conflict.md](docs/pstack-conflict.md)。

## 開發

commit 前執行：

```bash
node scripts/check-plugin.mjs        # frontmatter、連結、路由清單等 lint
node --test scripts/test/*.test.mjs  # 腳本測試
```

push 前會自動再跑一次，檢查的是要 push 的 commit，沒過就拒絕。每個 clone 先啟用一次：

```bash
git config core.hooksPath .githooks
```

若已有自訂 hooks，先確認如何整合再切換。上面的插件檢查會列出 Git 使用的路徑，也會檢查 pre-push 是否存在且可執行，不會改寫 Git 設定。

### 精簡 Skill 指令

v0.3.0 將 [pstack 的 no-prose 方法](https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/no-prose) 納入 `/plumb:retro`。先盤點每個入口檔，再把能判斷的規則移到程式。用會觸發錯誤的案例確認檢查有效，才刪除重複說明。保留需要判斷的例外、操作權限和安全限制。

```bash
node scripts/skill-audit.mjs
node scripts/review-log.mjs candidates
```

第一個指令列出各 `SKILL.md` 的 UTF-8 位元組數及跨檔重複段落。它不會自動刪文。獨立呼叫的 Skill 可能都需要相同的指引。第二個指令只提供建議，沒有候選項目時輸出空陣列。插件檢查也會攔截指向不存在腳本的插件指令。

精簡路由前固定題庫與判準。每個版本都用相同題目，模型只看到任務和當版指令。逐題比較三輪答對次數，個別退步就調查。請分開檢視已快取和未快取輸入，並保留慢速呼叫。路由測試只涵蓋分類，其他 Skill 要用各自的任務驗證。

### 路由評測

用同一組 48 題（原有 36 題與新增 12 題）比較兩版路由。以下在儲存庫根目錄執行，修改前先保存舊版路由。若已有快照，直接用它取代 base.md。

```bash
trial=$(mktemp -d)
cp skills/plumb/SKILL.md "$trial/base.md"
# 修改路由後再產生兩份題目
node evals/run-evals.mjs prompts "$trial/base.md" > "$trial/base.jsonl"
node evals/run-evals.mjs prompts > "$trial/new.jsonl"
```

每題開獨立對話，只給模型該列的 `prompt`，固定模型和設定，不載入其他插件或答案。每版每輪各存一份 48 列的 JSONL，每列保留題號和原始回覆，例如 `{"id":"03","output":"lane: Direct · rigor: Light"}`。可選填總 token 數 `tokens`、耗時 `elapsedMs`、提問次數 `questions`。要比較某項數據，兩版每題都要有該欄的非負整數。

```bash
node evals/run-evals.mjs score "$trial/1new.jsonl"
node evals/run-evals.mjs compare "$trial/1base.jsonl" "$trial/1new.jsonl"
node evals/run-evals.mjs rounds "$trial"/{1,2,3}{base,new}.jsonl
```

`score` 要求車道與嚴謹度都正確，錯答或漏答回傳 1。`compare` 要求兩份答案齊全，列出改善、退步、持續答錯的題號及成本合計，有退步回傳 1。`rounds` 依序讀取每輪的舊版和新版，合計各題答對次數及用量，任一題答對次數下降就回傳 1。三輪共 288 次呼叫，建議每輪交替兩版先後順序。格式錯誤或同一份檔案內題號重複回傳 2。工具只產生題目和評分，不呼叫模型。自動化測試用固定答案驗證評分器，無法代表實際模型表現。

### 實作評測

執行 `node evals/work-sample.mjs diagnose` 會建立一個新的本機暫存 Git 專案，輸出目錄與任務。可改用 `align`、`prove` 或 `node evals/work-sample.mjs retro`。這個指令不會呼叫模型。四種情境分別測試需求確認、排序錯誤重現、CLI 退出碼和歷史資料驗證。

每次使用新專案，讓模型只看到當版 Skill、任務和專案。將插件根目錄設為該專案的 `.lab`，日誌指向其中的 `failures.jsonl` 和 `reviews.jsonl`（環境變數 `PLUMB_FAILURE_LOG`、`PLUMB_REVIEW_LOG`）。不用外部服務。依 `evals/work-samples.json` 的四項標準核對實際指令、輸出、證據和 Git 變更。將錄製器失敗與產品驗收失敗分開記錄。三輪各自評分，另列路由結果。

其他腳本：

| 腳本 | 用途 |
| --- | --- |
| `review-diff.mjs <ref>` | review 用的完整 diff，含未 commit 與新檔案；`--all` 可用於非 git 目錄 |
| `bash scripts/record.sh <slug> <name> -- <cmd>` | Codex 有 Bash 時使用，分開保存 stdout、stderr 與退出碼。若標記 `dirty-unverified`，審查時要重跑檢查。只執行一次，不要為了補紀錄重複進行有副作用的操作。 |
| `record.mjs <slug> <name> -- <cmd>` | 執行驗證指令並存成證據檔 |
| `run-at.mjs <ref> -- <cmd>` | 在暫時 worktree 對某個版本跑指令，不動工作目錄；`--link <路徑>` 共用被 git 忽略的相依目錄 |
| `failure-log.mjs add\|list\|encode` | 記錄跨 repo 的錯誤，含 Claude Code 或 Codex 的對話紀錄位置，供 `/plumb:retro` 使用 |
| `history-leads.mjs [--days <n>] [<repo 路徑>]` | 列出你最近的修正與 revert commit、重複修正的檔案、別人在你 PR 上的留言，供 `/plumb:retro` 使用 |
| `verify-steps.mjs find\|check <file>` | 找出專案存下來的驗證步驟（`docs/agents/verify.md`），或檢查步驟檔有沒有缺漏、指到已從 git 刪除的檔案 |
| `check-tickets.mjs <dir> [--frontier]` | 檢查 ticket 依賴、Acceptance 與 Proof |

## 授權

MIT。部分內容改寫或取自 [mattpocock/skills](https://github.com/mattpocock/skills)（Matt Pocock）與 cursor/plugins pstack（Lauren Tan）：

- 直接取自 mattpocock/skills：`skills/domain/GLOSSARY-FORMAT.md`、`skills/domain/ADR-FORMAT.md`。
- 改寫自 mattpocock/skills：Investigate 車道的 Outside sources 一節（原為 `research`）、`skills/setup/GITHUB.md`。

授權全文在 [docs/licenses/](docs/licenses/)。
