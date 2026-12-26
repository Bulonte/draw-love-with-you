# ADR-0002: ReactionDecision 决策协议与 `/api/character-reaction`

- 状态: 接受
- 日期: 2026-12-26  作者: 主写 AI

## 背景与问题

旧实现里"角色怎么回应玩家的画"由前端硬编码动作链决定（`drawGiftAndOffer`、`drawHabitDraft`、`playLocalPhaseAction`），存在三个问题：

1. AI 一次只能给"一个动作 + 一个目标点"，而真正要落笔时还需要锚点、避让、手绘抖动、多笔节奏，单动作协议表达不了。
2. 角色"先演后画"的节奏（歪头、靠近、犹豫、停顿）没有结构化载体，只能靠零散 setTimeout。
3. 动作选择、情绪、偏好 motif 之间没有可校验的契约，上游一旦返回越界内容无法安全降级。

## 决策

引入"AI 做导演，程序做画师"的两段式分工：AI 只返回一个小而可校验的 `ReactionDecision`，由前端纯函数展开成绘制计划并交给 L1 骨骼表演层执行。

### 1. 新端点 `POST /api/character-reaction`

请求体（前端 `ReactionClient` 发送，服务端 `DisallowUnknownFields` 严格解码）：

| 字段 | 说明 |
|---|---|
| `request_id` / `session_id` | 同 `/api/analyze` 的单调 ID 规则 |
| `phase_id` / `drawing_id` / `revision` / `canvas_revision` | 身份与版本回显 |
| `memory_id` / `evidence_event_ids` | 本次决策引用的事实证据 |
| `memory_summary` / `drawing_summary` | 截断后的上下文摘要（≤800 / ≤600 字符） |
| `allowed_decisions` | `add_detail \| relay \| echo \| offer \| hesitate \| refuse` |
| `allowed_motifs` / `allowed_relations` / `allowed_motif_relations` | motif 白名单与每个 motif 允许的关系表 |
| `allowed_recipes` | `reaction.add_detail \| relay \| echo \| offer \| hesitate \| refuse` |
| `allowed_emotions` | `curious \| happy \| hesitant \| sad \| neutral` |
| `preferred_motif` | 本次会话的偏好 motif |
| `canvas_image_base64` | 可选；仅在 live 且有上游时附带 |

响应体即 `ReactionDecision`：

```json
{ "v":1, "request_id":"req-12", "session_id":"run-1", "phase_id":"IDENTITY",
  "drawing_id":"drawing-3", "revision":2,
  "decision":"add_detail", "motif":"sun", "relation":"above", "emotion":"curious",
  "pause_ms":400, "recipe":"reaction.add_detail", "evidence_event_ids":["e-18"],
  "mode":"demo", "fallback":true }
```

服务端与前端各自做一次白名单校验（`server/reaction.go` 的 `validateReactionResponse` 与 `web/src/ai/ReactionClient.ts` 的 `validateReactionDecision`），任一项不通过即视为无效响应。

### 2. 上游降级

- 上游超时 / 网络错误 / 5xx：按 `callReactionWithRetry` 重试 1 次，仍失败则返回 `200 + fallback:true` 的本地确定性决策（`source: "fallback"`），不返回 5xx。
- 请求上下文已取消（`ctx.Done()`）时立即返回，不再等待重试。
- 前端拿不到有效决策时，直接调用 `localReaction()` 走纯本地规则，不阻塞游戏。

### 3. 契约 diff（相对 `docs/前后端契约.md` v1）

- 新增端点 `POST /api/character-reaction`，不影响既有 `/api/health`、`/api/mode`、`/api/analyze`。
- 不修改 `PHASE_IDS`、`EVENT_TYPES` 与任何既有事件/字段语义。
- 新增角色动作白名单条目已在 §2.3 中（本次未新增动作名，仅新增 `recipes` 与 `ReactionDecision` 两个新结构）。
- 角色绘制结果仍通过既有的 `CHARACTER_GAVE_DRAWING` / `CHARACTER_TRIED_DRAWING` / `CHARACTER_INVITED_PLAYER` 事件落盘，未新增事件类型。

## 后果

- 前端可以在完全离线（无服务端、无 Key、AI 500）的情况下通过 `localReaction` 完整通关，`mode:"demo"` / `fallback:true` 时 UI 明示非真实识别。
- 新增 `web/src/character/layout/*` 纯函数层与 `web/src/character/performer/*` 表演层，二者都有独立单测。
- 上游返回的任何越界字段都会被两层校验拦截并降级，不会导致崩溃或错误绘制。
- 旧端点 `/api/analyze` 保留不变；前端提交画作后的"动作建议"仍走 `/api/analyze`，绘制决策走 `/api/character-reaction`。

## 验收

- `cd web; npm run typecheck; npx vitest run` 通过。
- `go test ./...; go vet ./...; go build ./...` 通过。
- `ReactionClient.test.ts` 覆盖：合法决策、身份不匹配、决策越界、关系越界、pause_ms 越界、证据越界、网络失败、超时。
- `server/reaction_test.go` 覆盖：严格解码、白名单校验、上游超时降级、重试 1 次、请求取消。
