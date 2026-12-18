# plumb

<p align="center"><img src="docs/plumb-icon.png" alt="plumb icon" width="140"></p>

![plumb 高速公路：任務經路由交流道分到 6 條車道並判定車種（嚴謹度），每台車都過同一排 ETC 門架（步驟），車種越大每一站做得越重](docs/plumb-workflow.png)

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

Codex 需在 `/hooks` 信任 plumb 的 hook 才會自動路由，細節見 [Codex 工作流程](skills/plumb/CODEX.md)。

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
| Prototype | 跑起來才能回答的設計問題 | 「列表用卡片還是表格？做出來看看」 |
| Bug | 壞了、慢了、時好時壞 | 「數量 2 的時候總價算錯」 |
| Refactor | 結構要變、行為不變 | 「把 auth 模組拆成兩個檔案」 |
| Feature | 新行為，一個 session 做得完 | 「訂單加上折扣碼功能」 |
| Epic | 跨 session，或終點還看不清楚 | 「我們要做多租戶，先規劃」 |
| Direct | 單檔、檢查明顯、沒有設計選擇 | 改一行設定 |

分類不對就直接糾正，例如「這是單向改動，用 Strict」。

## 嚴謹度

| 大小 | 可 revert | 不可 revert（migration、公開 API、資安、金流） |
| --- | --- | --- |
| S 單一模組 | Light | Standard |
| M 跨模組邊界 | Standard | Strict |
| L 跨子系統或 session | Strict | Strict |

- **Light**：一句話確認目標，跑最近的檢查。
- **Strict**：完整對齊、多方案設計、三軸加對抗 review、決策紀錄。
- **設計門**：形狀之後難改（schema、權限模型）時，不論嚴謹度都比較 2 到 3 種設計。
- **動作門**：刪資料、部署、force-push、merge、對外發訊息前一定停下來問你。

證據改變就重新分類。完整規則見 [skills/plumb/SKILL.md](skills/plumb/SKILL.md)。

## 常見情境

**agent 問你問題時**：`align` 只問只有你能決定的事，每題附建議答案。回「yes」即接受，也可一次回多題，例如「Q1 yes，Q2 改成每月重置」。

**大型工作（Epic）**：

```
（終點不清楚時先跑 wayfind，畫決策票地圖）
align + domain ─► spec ─► tickets ─► check-tickets.mjs   （同一個 session 做完）
        ├─ implement：每張 ticket 開新 session，說「implement ticket 03」
        └─ orchestrate：說「orchestrate 這個 spec」，依依賴平行實作
review（三軸）─► deliver ─► /plumb:retro
```

檢查 tickets 與列出可開工的 ticket（GitHub tracker 改用 `--github <owner/repo> <spec issue>`，指令見 [skills/setup/GITHUB.md](skills/setup/GITHUB.md)）：

```bash
node <plumb 目錄>/scripts/check-tickets.mjs .plumb/<功能名>/tickets --frontier
```

**讓它自己跑**：說「我要離開，你自己跑完」，agent 會採用建議答案，把每個決定記在 `.plumb/trail.tsv`，最後列給你推翻。動作門仍會停下來問。

## 指令

只有你能呼叫：

| 指令 | 用途 |
| --- | --- |
| `/plumb:setup` | 設定 repo，每個專案第一次用前執行 |
| `/plumb:retro` | 回顧錯誤，把教訓變成 lint、測試或規範 |
| `/plumb:handoff` | 寫交接檔到 `.plumb/handoffs/`，讓別的 session 接手 |
| `/plumb:sharpen` | 把太淺的需求改寫成更好的 prompt，不動手做 |
| `/plumb:ketchup` | 離開後回來，白話整理發生了什麼、有什麼等你決定 |

不確定用什麼就問 `/plumb:help`，例如「/plumb:help 我想修一個偶爾才發生的 bug」。

也可以直接叫單一 skill，不走完整車道：`/plumb:tdd`、`/plumb:diagnose`、`/plumb:review`、`/plumb:align`、`/plumb:prove`。另有 `/plumb:arena`、`/plumb:interrogate`、`/plumb:swarm`、`/plumb:thermos` 等平行或嚴格審查用的 skill，車道不會自動呼叫。完整清單見 [skills/](skills/)。

## Hooks

| Hook | 作用 |
| --- | --- |
| SessionStart | 注入路由指令，讓 agent 改程式前先呼叫 `plumb` |
| Stop（完成閘門） | 只在跑過 `/plumb:setup` 的 repo 生效。有未 commit 變更時擋下一次，要求補印分類、確認步驟，Standard 以上補跑 `review` |
| PreToolUse（git 防護） | 擋下會丟掉未 commit 內容的 git 指令（`reset --hard`、`checkout --`、`clean -f` 等）；對 `plumb-builder` 更嚴格，連 `stash` 也擋 |
| PreToolUse（PR 發佈） | 擋下直接改 PR 內文的寫法，改用 `scripts/pr-publish.mjs` 檢查後再送 |
| PostToolUse（標籤讀回） | gh 加標籤後讀回確認，沒權限被默默丟掉時會提醒 |

設 `PLUMB_HOOK=off` 可關閉 hook。

**和 pstack 並存**：兩者的 SessionStart hook 會衝突，關掉其中一個即可（pstack 在 `~/.claude/pstack-models.md` 設 `session hook: off`，plumb 設 `PLUMB_HOOK=off`）。詳見 [docs/pstack-conflict.md](docs/pstack-conflict.md)。

## 開發

commit 前執行：

```bash
node scripts/check-plugin.mjs        # frontmatter、連結、路由清單等 lint
node --test scripts/test/*.test.mjs  # 腳本測試
```

其他腳本：

| 腳本 | 用途 |
| --- | --- |
| `review-diff.mjs <ref>` | review 用的完整 diff，含未 commit 與新檔案；`--all` 可用於非 git 目錄 |
| `record.mjs <slug> <name> -- <cmd>` | 執行驗證指令並存成證據檔 |
| `run-at.mjs <ref> -- <cmd>` | 在暫時 worktree 對某個版本跑指令，不動工作目錄 |
| `failure-log.mjs add\|list\|encode` | 記錄跨 repo 的錯誤，供 `/plumb:retro` 使用 |
| `check-tickets.mjs <dir> [--frontier]` | 檢查 ticket 依賴、Acceptance 與 Proof |

## 授權

MIT。部分內容改寫或取自 [mattpocock/skills](https://github.com/mattpocock/skills)（Matt Pocock）與 cursor/plugins pstack（Lauren Tan）：

- 直接取自 mattpocock/skills：`skills/tdd/tests.md`、`skills/tdd/mocking.md`、`skills/domain/GLOSSARY-FORMAT.md`、`skills/domain/ADR-FORMAT.md`、`skills/improve-codebase-architecture/HTML-REPORT.md`（只加了 Mermaid `deterministicIds: true`）。
- 改寫自 mattpocock/skills：`wayfind`、`research`、`improve-codebase-architecture`、`wiki`。
- 移植自 pstack-claude 0.9.132：`arena`、`interrogate`、`swarm`（Lauren Tan，修改屬 Michael Denyer）；`thermos`、兩個 thermo-nuclear review skill 與 subagent（Cursor）。

授權全文在 [docs/licenses/](docs/licenses/)。
