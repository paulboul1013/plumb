# plumb 與 pstack 的衝突處理

pstack 有 SessionStart hook,每次開新 session 都要求先呼叫 `pstack:poteto-mode`。plumb 在 Claude Code 上不注入路由指令,只靠 `plumb` skill 的描述觸發。兩個都裝時,pstack 的 hook 開著就會由 pstack 主導。

| 想用哪一邊 | 做法 |
| --- | --- |
| plumb | 在 `~/.claude/pstack-models.md` 寫 `session hook: off` |
| pstack | 寫 `session hook: on`,並執行 `claude plugin disable plumb@plumb-local` |

改完要開新的 session 才會生效。關掉 hook 後,那一邊的 skill 仍可手動呼叫,例如 `/plumb:retro`。

`PLUMB_HOOK=off` 會關掉 plumb 其餘的 hook:git 防護、PR 發佈防護、標籤讀回和 review 防漏。它不會停用 skill。
