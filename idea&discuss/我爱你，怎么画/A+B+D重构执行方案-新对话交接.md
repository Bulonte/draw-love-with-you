# 《我爱你，怎么画？》A+B+D 互动重构——一次性执行方案（新对话交接稿）

- 依据：`idea&discuss/我爱你，怎么画？——A+B+D互动重构计划书.md` v1.4（下称"计划书"）
- 代码根目录：`draw-love-with-you/`
- 使用方式：新对话中直接说"按 `idea&discuss/A+B+D重构执行方案-新对话交接.md` 一次性完成改造"，AI 读完本文与计划书后应无需再提问即可开工。
- **最高原则：有出入时以目标效果为准，不迁就已有代码。** 现有实现只是起点，达不到"可读、可归因、有来回、有变化、有身体和停顿"的，一律按本文重做。

---

## 0. 不可违反的硬约束

**1.因技术实现与主题表达的需要的改动，经由确认后优先级超过除主办方规则外的其他规则与约定**  
2. 遵守 `draw-love-with-you/.cursor/rules/project.mdc` 与 `docs/《我爱你，怎么画？》开发规范.md`。
3. **不新增** `PHASE_IDS`**、不新增** `EVENT_TYPES`（`web/src/shared/contracts.ts` 冻结）。新信息只写进 `GameEvent.payload`（开放 `Record<string, unknown>`）。
4. 不新增 npm / Go 依赖。前端仅 TypeScript strict + Vite + Canvas 2D + Vitest；后端仅 Go 标准库。
5. 笔迹是事实源；角色画在 `owner: "character"` 独立图层，不得覆盖玩家原画。
6. 程序控制状态机、记忆、白名单动作；AI 只返回一个小的 `ReactionDecision`，不得推进阶段或执行任意代码。所有外部响应先按 `unknown` 解析再校验，失败/超时走本地规则。
7. 离线（demo）模式与沉默路径必须始终可走通；任何 AI 失败不得阻断流程。
8. 只记录可观察行为，不推断玩家动机/情感；不把沉默解释为同意。
9. 旧响应丢弃：返回时若阶段 / phaseInstance / revision 已变，丢弃不执行。
10. 不提交调试 UI、真实密钥、无法解释的代码。
11. 修改契约/阶段/事件/记忆评分时同步更新测试夹具与 `docs/前后端契约.md`、`docs/前后端联调清单.md`、`docs/AI_USAGE.md`、`docs/THIRD_PARTY_ASSETS.md`（如涉及新素材）、新增 ADR。

---

## 1. 目标效果（一句话）

> **AI 做导演，程序做画师，角色先表演。** AI 只选 `ReactionDecision`；程序用 24 个手绘 motif 按玩家画作锚点 + 避让规则排版并逐笔画出；角色按 `ActionClip` 关键帧先看、歪头、靠近、犹豫、落笔、停笔看玩家、递笔/让位。

一次玩家提交后的标准节拍（≤3s 内完成）：

```
玩家提交 → 立即 LOOK_AT_DRAWING（0ms 起演，不等 AI）
         → 并行请求 /api/character-reaction（硬超时 3s）
         → 返回/本地规则给出 decision{motif, relation, emotion, pause_ms, recipe}
         → 程序算锚点 → 避让 → 展开为 CharacterDrawingPlan（带手抖/逐笔时长）
         → 角色 TILT_HEAD/HESITATE/APPROACH → 逐笔 DRAW_ON_OWN_LAYER → WAIT_FOR_PLAYER 看玩家
         → 记录 CHARACTER_TRIED_DRAWING / CHARACTER_GAVE_DRAWING（payload 带 motif/relation/recipe/source）
```

---

## 2. 代码现状基线（改造前必须知道的事实）

### 2.1 已冻结契约 `web/src/shared/contracts.ts`

- `PHASE_IDS`: BOOT, MEET, IDENTITY, GIFT_MISUNDERSTANDING, CHARACTER_HABIT, CO_CREATION, FREE_PAUSE, CHARACTER_RECALL, PLAYER_MOMENT, ENDING, DONE
- `EVENT_TYPES` 25 个（含 `CHARACTER_GAVE_DRAWING`、`CHARACTER_TRIED_DRAWING`、`PLAYER_ACCEPTED_CHARACTER_DRAWING`、`PLAYER_DECLINED_CHARACTER_DRAWING`、`PLAYER_REMOVED_CHARACTER_DRAWING`、`PLAYER_MOVED_DRAWING`、`PLAYER_SCALED_DRAWING`、`PLAYER_RESTORED_DRAWING`、`PLAYER_ADDED_STROKE` 等）
- `CHARACTER_ACTIONS` 20 个：IDLE, LOOK_AT_POINTER, LOOK_AT_DRAWING, APPROACH_DRAWING, LEAN_IN, TILT_HEAD, TRY_USE_DRAWING, IMITATE_STROKE, DRAW_ON_OWN_LAYER, PICK_UP_DRAWING, PUT_DOWN_DRAWING, PUSH_DRAWING_TO_PLAYER, HIDE_OWN_DRAWING, INVITE_PLAYER, HESITATE, HAPPY_SMALL, SAD_SMALL, REFUSE_GENTLY, WAIT_FOR_PLAYER, SIT_WITH_PLAYER
- `Emotion = curious | happy | hesitant | sad | neutral`；`ActionIntent{action, target_drawing_id, target_point, duration_ms, emotion, interruptible}`；`Memory`；`DrawingObject`；`Stroke`；`GameEvent`

### 2.2 手绘素材库（已落地，直接复用）

`web/src/character/motifs/`：`types.ts`、`index.ts`、`sky.ts`、`plant.ts`、`object.ts`、`animal.ts`、`motifs.test.ts`

- 24 个 motif：`smoke, cloud, sun, moon, star, rain, grass, flower, tree, bush, path, car, house, window, door, hat, band, cat, bird, fish, butterfly, balloon, heart, question-mark`
- 导出：`MOTIF_DEFS`、`getMotifDef(id)`、`resolveMotifStrokes(def, variantIndex)`（返回 `{order, width, style, points:[{x,y}]}`，本地归一化 0..1，确定性手抖）
- `MotifDef`：`{ id, category, size:{w,h}, anchor:"center"|"bottom-center"|"top-center", relations: MotifRelation[], strokes: MotifStrokeDef[], variants: MotifVariant[] }`
- **尚未被任何反应路径调用。**

### 2.3 角色渲染与表演

- `web/src/character/CharacterStagePerformance.ts`：**L2 兜底现状**。`SCENE_POSES` 把 14 个 `CharacterPerformanceScene` 映射到 5 张姿势图（`pose-observe/offer-pencil/point-self/point-blank/sit-wait`），有铅笔需求时回落到 8 部件 PNG 组合。仅静态贴图切换，无关键帧插值。
- `web/src/character/CharacterVisual.ts`：单实例；`ANIMATION_INTERVAL_MS = 120`（12fps 节流）；`dispose()` 存在但无人调用。
- `web/src/assets/AssetUrls.ts`：`CHARACTER_PART_URLS`（head/leftEye/rightEye/torso/leftArm/rightArm/leftLeg/rightLeg，统一 1312×1199 画布）、`CHARACTER_PENCIL_URLS`（pencil-up / pencil-left / pencil-left-variant）、`CHARACTER_POSE_URLS`。
- `web/src/character/CharacterController.ts`：`act(intent)` → `ActionQueue` → `onActionStarted(action)` → 定时 `duration_ms` → `onActionFinished`。`TRY_USE_DRAWING` 特殊分支用 `createResponsePoints()` 画一条硬编码圆弧并记 `CHARACTER_TRIED_DRAWING`。`onActionStarted` **目前只传 action id，不传目标点/时长。**
- `web/src/character/ActionQueue.ts`、`ActionExecutor.ts`：白名单校验与可中断队列。

### 2.4 画布与绘制

- `web/src/canvas/CanvasSystem.ts`：
  - `drawCharacterPoints(points)`（仅当 `points.length === 7 && phase === CO_CREATION` 时记 `CHARACTER_INVITED_PLAYER`）
  - `drawCharacterPlanStroke(points,color,width,validate,onProgress)` / `drawCharacterPlanOnDrawing(drawingId,...)` / `drawCharacterResponse(...)`
  - `moveDrawing(drawingId,dx,dy)`：**会记录** `PLAYER_MOVED_DRAWING`（角色自己移动礼物时不能用它，会误记为玩家行为）
  - `setDrawingTransform(drawingId, transform)`：只改 transform，不记事件（可复用）
  - `acceptCharacterDrawing / hideCharacterDrawing / restoreCharacterDrawing / removeLatestCharacterDrawing / removeCharacterDrawing`
  - `declineCharacterDrawing()`：**硬编码仅** `CO_CREATION` **可用**
  - `restoreLastHiddenStroke()`：只恢复玩家笔迹
  - `options.onPlayerMovedDrawing?: (drawing) => void`：已在 `commitTransform("move")` 调用，但 `main.ts` 未传
  - 几何函数在 `web/src/canvas/DrawingGeometry.ts`（`transformedPoint`、`getDrawingBounds(drawing, strokes)`）
- `web/src/canvas/CharacterDrawingOps.ts`：`animateStroke` 内**硬编码 700ms/笔**，需改为按计划总时长播放。
- `web/src/character/CharacterDrawingPlan.ts`：`validateCharacterDrawingPlan` 要求：`strokes` **3–12 笔**；每笔 **4–100 点**；`width ∈ [0.001,0.02]`；`style ∈ {blue-gray, graphite-soft}`；点全部落在 `composition` 内且 `t` 非递减 ≤8000；`pause_ms ∈ [0,2500]`；`presentation ∈ {place_between, leave_on_paper}`；`evidence_event_ids ⊆ memory.evidence_event_ids` 非空。
  - ⚠️ **展开器必须做归一化**：motif 可能只有 1–2 笔或单笔点数 <4 → 拆段补足到 ≥3 笔、重采样每笔 ≥4 点、总笔数 ≤12。

### 2.5 音频与纸面

- `web/src/audio/AudioCue.ts`：`AudioCuePlayer.play(cue)/stop(cue)`，OGG 文件；cue：`paper_touch, character_notice, character_draw, phase_enter, ending, pencil_down, pencil_up, drawing_start, drawing_stop, paper_move, erase, character_step, character_pencil`。`paper_touch`、`drawing_stop` 尚未使用。
- `PaperTexture` + `CanvasRenderer` 已接入暖米白纸纹（无差距）。

### 2.6 前端主流程 `web/src/main.ts`（需大改）

- 现有函数：`renderPhase`（含硬编码 `phaseScene` 表）、`playLocalPhaseAction`（硬编码 action 三元式）、`drawGiftAndOffer`（**硬编码 7 点方框** + `moveDrawing` + `PUSH_DRAWING_TO_PLAYER`）、`drawHabitDraft`（**硬编码 6 点草稿** + `HESITATE`）、`actOnDrawing`、`invitePlayerToDraw`、`createCharacterDrawingFromMemory`（旧 `/api/character-drawing-plan` 管线）、`respondToSubmittedDrawing`、`recallMemory`、`onActionStarted`（把动作粗映射到场景 + 播声音）、`onFactsChanged`（**未接任何角色反应**）、`restoreButton`（只恢复玩家笔迹）、`declineCharacterButton`（只在 CO_CREATION 显示）。
- 阶段推进由 `PhaseCompletionEvaluator.ts` / `PhaseExperience.ts` 的 `TimedPhaseHandler` 驱动，**不要改阶段条件**（本方案不改 evaluator）。

### 2.7 服务端 `server/`（Go 标准库）

- 路由在 `server/health.go` `New()` 注册：`GET /api/health`、`POST /api/mode`、`POST /api/analyze`、`POST /api/character-drawing-plan`。
- `Server` 结构：`mode, upstream, requestTimeout, drawingPlanTimeout, mux`；`UpstreamClient` 接口只声明 `Analyze`，`jsonUpstreamClient` 另实现了 `DrawingPlan`（通过类型断言 `planUpstream`）。
- `Config`（`server/config.go`）：`DRAW_LOVE_HOST/PORT/MODE/REQUEST_TIMEOUT/DRAWING_PLAN_TIMEOUT`、`DRAW_LOVE_UPSTREAM_ENDPOINT/API_KEY/API_KEY_HEADER/MODEL`。
- 错误响应 `writeError(writer, status, code, message, requestID)`；请求体 `MaxBytesReader` + `DisallowUnknownFields`。
- 现有测试：`server/*_test.go`（analyze/health/upstream/config/drawing plan/integration）。

### 2.8 测试现状

Vitest：`web/src/ai/AiClient.test.ts`、`character/CharacterController.test.ts`、`character/CharacterDrawingPlan.test.ts`、`character/motifs/motifs.test.ts`、`game/GameFlow.test.ts`、`game/PhaseCompletionEvaluator.test.ts`、`memory/MemoryBuilder.test.ts`（共 33 条，全绿）。Go：`go test ./...` 全绿。

---

## 3. 要交付的模块清单

| 编号 | 模块/文件 | 类型 |
| --- | --- | --- |
| M1 | `web/src/game/ReactionPolicy.ts` | 纯函数：阶段基线、情绪基调、偏好 motif、`shared_experience`、确定性加权采样 |
| M2 | `web/src/character/layout/`（`anchor.ts`、`occupancy.ts`、`layout.ts`、`expandReaction.ts`、`localRule.ts`、`index.ts`） | 纯函数：锚点、避让、尺度、`ReactionDecision → CharacterDrawingPlan` 展开、本地规则 |
| M3 | `web/src/character/rig.ts`、`clips.ts`、`recipes.ts`、`performer/CharacterPerformer.ts`、`performer/interpolate.ts` | L1 部件关键帧表演引擎 + 20 个 ActionClip + 6 个 ActionRecipe |
| M4 | `server/reaction.go`、`server/reaction_test.go`、`server/prompts/reaction-v1.txt`、`server/upstream.go` 追加方法、`server/config.go`、`server/health.go` | 新端点 `POST /api/character-reaction` |
| M5 | `web/src/ai/ReactionClient.ts`、`web/src/main.ts`、`web/src/canvas/CanvasSystem.ts`、`CharacterDrawingOps.ts`、`CharacterController.ts`、`CharacterVisual.ts` | 前端接线与替换硬编码 |
| M6 | `web/src/memory/MemoryBuilder.ts`、`main.ts` 结尾/回调逻辑 | motif 记忆摘要、`echo` 复用、结尾收束 |
| M7 | 测试 + 文档 + ADR | 单测、Go 契约测试、`docs/adr/0002-reaction-decision.md`、契约文档更新 |

---

## 4. 逐模块规格

### M1 `web/src/game/ReactionPolicy.ts`

```ts
export type ReactionDecisionKind = "add_detail" | "relay" | "echo" | "offer" | "hesitate" | "refuse";
export type ReactionRecipeId = "reaction.add_detail" | "reaction.relay" | "reaction.echo" | "reaction.offer" | "reaction.hesitate" | "reaction.refuse";

export interface ReactionDecision {
  v: 1;
  request_id: string; session_id: string; phase_id: PhaseId;
  drawing_id: string; revision: number;
  decision: ReactionDecisionKind;
  motif: string;                       // 必须在 MOTIF_DEFS 内
  relation: MotifRelation;             // 必须在 motif.relations 内
  emotion: Emotion;
  pause_ms: number;                    // 0..1200
  recipe: ReactionRecipeId;
  evidence_event_ids: string[];
  mode?: "live" | "demo";
  fallback?: boolean;
}
```

1. `PHASE_BASELINES: Record<PhaseId, PhaseBaseline>`（计划书 §14.1）：
   - MEET: curious, [hesitate, add_detail], `LOOK_AT_POINTER → TILT_HEAD → WAIT_FOR_PLAYER`
   - IDENTITY: curious, [add_detail, hesitate, relay], `INVITE_PLAYER → LOOK_AT_DRAWING → HESITATE`
   - GIFT_MISUNDERSTANDING: curious/hesitant, [relay, add_detail, hesitate], `HESITATE → APPROACH_DRAWING → DRAW_ON_OWN_LAYER`
   - CHARACTER_HABIT: happy, [offer, hesitate], `HAPPY_SMALL → DRAW_ON_OWN_LAYER → WAIT_FOR_PLAYER`
   - CO_CREATION: curious, [relay, offer, hesitate], `INVITE_PLAYER → DRAW_ON_OWN_LAYER → PUSH_DRAWING_TO_PLAYER`
   - FREE_PAUSE: neutral, [hesitate, offer], `SIT_WITH_PLAYER`
   - CHARACTER_RECALL: happy, [echo, hesitate], `LOOK_AT_DRAWING → PICK_UP_DRAWING → echo`
   - PLAYER_MOMENT: neutral, [hesitate, offer], `WAIT_FOR_PLAYER`
   - ENDING: happy, [offer], `HAPPY_SMALL → SIT_WITH_PLAYER`
   - BOOT/DONE: 无反应。`ReactionRecipeId → 默认 steps` 与计划书 §6.2.4 一致。
2. `deriveEmotionBaseline(phase, events): Emotion`：只看当前阶段（`PHASE_ENTERED` 之后）：
   - 最近为 `PLAYER_ACCEPTED_CHARACTER_DRAWING` / 在角色画上 `PLAYER_ADDED_STROKE` / `PLAYER_RESTORED_DRAWING` → `happy`
   - 最近为 `PLAYER_REMOVED_CHARACTER_DRAWING` / `PLAYER_HIDDEN_DRAWING` → `sad`，允许集合收窄为 `[sad, hesitant, neutral]`
   - 最近为 `PLAYER_DECLINED_CHARACTER_DRAWING` → `hesitant`
   - 否则阶段默认。`allowedEmotions(phase, events)` 供前后端校验；模型输出越界即拒绝走本地规则。
3. **偏好 motif** `choosePreferenceMotifs(sessionSeed: number)`：确定性 hash，排除 `smoke, rain, path, band, question-mark, heart`，从其余 18 个抽主/次偏好；写入 `SESSION_STARTED` 的 `payload: { preference_motif, secondary_motif }`。
4. `sharedExperience(events): number`（纯函数）：
   - `PLAYER_SUBMITTED_DRAWING` +1（上限 3）
   - `PLAYER_ACCEPTED_CHARACTER_DRAWING` +2（上限 4）
   - `PLAYER_ADDED_STROKE` 且该画有角色笔迹 +2（上限 4）
   - `PLAYER_MOVED_DRAWING` / `PLAYER_SCALED_DRAWING` 作用于角色画 +1（上限 2）
   - `PLAYER_REMOVED_CHARACTER_DRAWING` / `PLAYER_HIDDEN_DRAWING` −1（下限 −2）
   - 无玩家提交的 `PHASE_COMPLETED`（沉默推进） +1（上限 2）
   - `giftTier(score): "basic" | "preference"`：`score >= 6` → `preference`；**只决定礼物档位，不阻断流程**。
5. **确定性加权采样** `weightedSampleCandidates(...)`：`PRNG = hash(session_seed, turn_index)`（`turn_index` = 当前阶段内玩家提交次数）；权重 = `phasePrior × emotionPrior × (1+affinity) × (1+familiarity) × (1−recentPenalty) × (1+evidenceBoost) × bondFactor`。只影响 motif、`pause_ms` 微调、是否看回；**不得覆盖 relation 白名单与锚点合法性**（偏好 motif 的 `relations` 不含所选 relation 时权重归零）。得分写入 `payload.reaction_score`。
6. `buildReactionContext(...)`：输出 allowed decisions/motifs/relations/recipes、emotion 允许集合、偏好 motif、`turn_index`、`memory_summary`、`drawing_summary`，以及给服务端的请求体字段。

单测：基线表完整；情绪基调各分支；偏好不落在排除集；`shared_experience` 上下限与负分；同 seed 可复现、不同 seed 有差异。

### M2 `web/src/character/layout/`

`anchor.ts`

```ts
export interface AnchorResult { x: number; y: number; zone: Rect; }
export function computeAnchor(bounds: Rect, strokes: readonly Stroke[], relation: MotifRelation): AnchorResult
```

- `above/below/left/right`：对应边中点，`zone` 为紧贴边缘的带状区。
- `inside`：包围盒栅格化 8×8 占用格，取最大连续空白矩形中心。
- `on`：顶部 1/3 内笔迹最高点。
- clamp 到 `[0.04, 0.96]`；`bounds` 退化时退回画布中心安全区。只用 `transformedPoint` 后的显示坐标（不改 `DrawingGeometry`）。

`occupancy.ts`：`class OccupancyGrid`（16×16，`add(rect)`、`overlapRatio(rect)`）；把玩家可见笔迹与已有角色笔迹占格。

`layout.ts`：`placeMotif({ motif, relation, anchor, bounds, grid, seed })`

- 尺度：`scale = clamp(min(bounds.w,bounds.h) * 0.9 / max(motif.size.w, motif.size.h), 0.08, 0.28)`，并设下限避免图标过小；按 `motif.anchor`（`center/bottom-center/top-center`）对齐锚点。
- 碰撞：候选落点与占用格重叠 > 15% 时，沿 `relation` 方向偏移 0.04 重试，最多 4 次；仍失败换同 `category` 的备选 motif（从 `MOTIF_DEFS` 里挑 `relations` 含该 relation 的）；全部失败则退回 `hesitate`（只观察不画）。
- 位置优先级：锚点正位 > 侧向偏移 > 画布对侧空白区。
- 输出保证 motif 包围盒完整落在画布内（clamp 到 `[0.02, 0.98]`）。

`expandReaction.ts`：`expandReactionToPlan(decision, ctx): CharacterDrawingPlan | { kind: "observe" }`

- 调 `resolveMotifStrokes(getMotifDef(motif), variantIndex)`，`variantIndex = hash(seed, turn_index) % def.variants.length`。
- 局部 → 画布坐标：按 `motif.size` 比例映射到 `scale` 尺寸，保持长宽比。
- 每笔按长度分配 `t`：总绘制时长 `clamp(900 + 长度占比 * 1300, 900, 2200)` ms，单笔内 `t` 线性递增；笔间可留 60–120ms 停顿。
- 归一化以满足 `validateCharacterDrawingPlan`：单笔点数 <4 时线性插值补点；总笔数 <3 时把最长笔拆成 2–3 笔；总笔数 >12 时合并最短笔。
- `width` clamp 到 `[0.001,0.02]`；`style` 取 stroke.style。
- `composition` = 所有点包围盒（含 padding 使点不越界）。
- `expression_intent`：`add_detail/relay → share_attempt`；`offer/echo → remember_detail`；`hesitate → offer_company`。
- `presentation`：`offer/echo` 用 `place_between`；其余 `leave_on_paper`。
- `performance.pause_ms = decision.pause_ms`；`evidence_event_ids` 取 decision 与 ctx 交集（非空）。
- 可选"漏笔"：`offer` 时最后一笔少画 10–20% 长度（截短坐标）——用于"未完成邀请"；由调用方传 `offerIncomplete` 开关控制。

`localRule.ts`：`localReaction(phase, drawing, strokes, ctx): ReactionDecision`（`mode:"demo", fallback:true`）

- 形状特征：长宽比（`w/h`）、是否闭合（首尾点距离 < 0.03）、笔数。
  - 宽扁闭合 → `above: smoke` 或 `sun`
  - 高窄 → `right: flower`
  - 开放曲线 → `below: grass`
  - 抽象多点 → `echo` 最近的旧 motif（从 events payload 里找 `motif`）
- 阶段基线决定 `decision`/`recipe`/`emotion`；偏好 motif 在合法关系内优先。
- 兜底始终是"观察→犹豫→保留画作"，明确标记 `source: "local_rule"`，不伪装成 AI 结果。

**单测**：各 relation 锚点；越界 clamp；重叠避让与备选；固定种子确定性；展开结果必过 `validateCharacterDrawingPlan`；所有 24 个 motif 参数化展开通过。

### M3 角色表演（L1 关键帧为主，L2 姿势图为兜底）

`web/src/character/rig.ts`：部件锚点常量表（1312×1199 统一画布坐标）：

```ts
export const RIG = {
  canvas: { w: 1312, h: 1199 },
  origin: { x: 656, y: 623 },          // 角色重心/脚底参考点（待按 PNG 目视校准）
  headPivot: { x: 656, y: 520 },
  leftShoulder: { x: 540, y: 660 },
  rightShoulder: { x: 780, y: 660 },
  leftPupil: { x: 600, y: 430 },
  rightPupil: { x: 720, y: 430 },
  pencilGrip: { x: 880, y: 800 },
  partDrawRect: { x: -656, y: -623, w: 1312, h: 1199 },
} as const;
```

- 数值需**目视校准**（用脚本把部件叠加渲染成图验证），校准后写死为常量并注释说明。
- 渲染顺序：`leftLeg, rightLeg, torso, leftArm, rightArm, head, leftEye, rightEye`，铅笔叠在最上。
- 旋转：`leftArm/rightArm` 绕对应肩点；`head` 绕 `headPivot`；`leftEye/rightEye` 随 head 一起变换，瞳孔偏移由 `gaze` 驱动（±8px）；`torso` 轻微 squash。

`web/src/character/performer/interpolate.ts`（纯函数）：

```ts
export interface Keyframe<T> { t: number; value: T; }          // t ∈ [0,1] 非递减
export interface ActionClip {
  id: CharacterActionId;
  durationMs: [min: number, max: number];                      // 200..5000
  requiresTarget: "none" | "drawing" | "point";
  tracks: {
    position?: Keyframe<{ x: number; y: number }>[];           // 相对待机位归一化偏移
    body?: Keyframe<{ tilt: number; bob: number; squash: number }>[];
    gaze?: Keyframe<{ x: number; y: number }>[];               // -1..1；可由 targetPoint 覆盖
    leftArm?: Keyframe<number>[];                              // 角度（度）
    rightArm?: Keyframe<number>[];
    pencil?: Keyframe<{ visible: boolean; angle: number }>[];
  };
  easing: "linear" | "easeInOut" | "easeOut" | "spring";
  sound?: Array<{ cue: "pencil-tap" | "pencil-place" | "paper-slide" | "soft-step" | "paper-rustle" | "pencil-lift"; at: number }>;
  variants: 1 | 2 | 3;
}
export function sampleClip(clip: ActionClip, progress: number, variantSeed?: number): ClipFrame
```

- `progress ∈ [0,1]`；`easing` 对每段关键帧应用；`variants` 用固定种子给幅度 ±10% 扰动，可复现。
- `gaze` 若给了 `targetPoint`（画布归一化坐标），覆盖为朝向该点的方向向量（按角色当前屏幕位置换算，clamp 到 [-1,1]）。

`web/src/character/clips.ts`：20 个 `ActionClip` 数据（计划书 §6.2.3 表）：`LOOK_AT_DRAWING`(600–1200)、`LOOK_AT_POINTER`(持续)、`APPROACH_DRAWING`(500–900)、`LEAN_IN`(400–700)、`TILT_HEAD`(400–800, ±8° 弹性)、`HESITATE`(600–1000, 笔尖悬停缩回)、`TRY_USE_DRAWING`、`IMITATE_STROKE`(800–1500)、`DRAW_ON_OWN_LAYER`、`PICK_UP_DRAWING`/`PUT_DOWN_DRAWING`(500–800)、`PUSH_DRAWING_TO_PLAYER`(600–900)、`HIDE_OWN_DRAWING`(500–800)、`INVITE_PLAYER`(700–1200)、`HAPPY_SMALL`(500–800, 小跳/眼弯)、`SAD_SMALL`(700–1000, 头低身沉)、`REFUSE_GENTLY`(600–900, 后退摇头)、`WAIT_FOR_PLAYER`(持续)、`SIT_WITH_PLAYER`(900–1500)、`IDLE`(持续呼吸眨眼)。

- 每个 clip 的 `sound[].at` 按关键时刻对齐（如 `PUSH_DRAWING_TO_PLAYER` 推到一半 `paper-slide at 0.4`；`HESITATE` `pencil-lift at 0.3`；`INVITE_PLAYER` `pencil-place at 0.5`）。
- 持续型（`WAIT_FOR_PLAYER/SIT_WITH_PLAYER/IDLE/LOOK_AT_POINTER`）：首尾帧循环呼吸/眨眼，时长给合理值（如 2000–3000），结束后回到 `IDLE`。

`web/src/character/recipes.ts`：6 个 `ActionRecipe`（计划书 §6.2.4），`steps: Array<{ clip, target?, durationMs?, pauseAfterMs?, drawingSlot? }>`：

- `reaction.add_detail`: LOOK_AT_DRAWING(700) → TILT_HEAD(500) → APPROACH_DRAWING(600) → DRAW_ON_OWN_LAYER(drawingSlot) → WAIT_FOR_PLAYER(1200)
- `reaction.relay`: LOOK_AT_DRAWING(600) → TILT_HEAD(450) → DRAW_ON_OWN_LAYER(drawingSlot) → WAIT_FOR_PLAYER(1200)
- `reaction.echo`: LOOK_AT_DRAWING(500) → PICK_UP_DRAWING(700) → DRAW_ON_OWN_LAYER(drawingSlot) → PUSH_DRAWING_TO_PLAYER(900)
- `reaction.offer`: HAPPY_SMALL(600) → HESITATE(500) → DRAW_ON_OWN_LAYER(drawingSlot) → PUSH_DRAWING_TO_PLAYER(900)
- `reaction.hesitate`: LOOK_AT_DRAWING(900) → HESITATE(700) → TILT_HEAD(600) → WAIT_FOR_PLAYER
- `reaction.refuse`: LOOK_AT_DRAWING(500) → REFUSE_GENTLY(800) → SAD_SMALL(800) → WAIT_FOR_PLAYER
所有步骤均为白名单 `CharacterActionId`。

`web/src/character/performer/CharacterPerformer.ts`（L1 主渲染）：

- 复用 `AssetUrls` 的 8 部件 PNG 与 3 张铅笔 PNG；把图片加载抽为共享 `characterAssets.ts`。
- `play(clipId, { targetPoint?, durationMs?, onSound? })`：记录 `startedAt`，`requestAnimationFrame` 驱动（**移除 120ms 节流**，改 60fps）。
- `update(now)`：`progress = clamp((now - startedAt)/duration, 0, 1)` → `sampleClip` → 应用 rig 变换绘制；当 `progress` 跨过 `sound[].at` 时回调 `onSound(cue)`。
- `drawingTip?: { x, y }`：绘制期间由绘制回调传入当前笔尖归一化坐标 → 驱动 `gaze` 与手臂/铅笔指向。
- `interrupt()`：在 ~200ms 内平滑回到 `IDLE` 待机姿态，不留下悬空手臂或半截铅笔。
- 待机基准位：左下角，`centerX ≈ width * 0.17`，`centerY ≈ height * 0.72`，缩放使角色清晰可见（参考 L2 的 `maxWidth min(width*0.31,260)`）。`position` 轨道是相对待机位的归一化偏移（[-0.2,0.2]）。
- 姿势图降级：部件图未加载完成或低性能时委托 `CharacterStagePerformance` 渲染（保留现有类不动，只作兜底）。
- `CharacterVisual` 改为每帧 rAF 调 `performer.render(ctx,w,h,time)`（不再 120ms 节流），并在 `pagehide` 调 `characterVisual.dispose()`。

`CharacterController.ts` **改动**：

- `onActionStarted?: (action, intent) => void`（传完整 `ActionIntent` 含 `target_point`/`duration_ms`）。
- 新主流程不再让 `TRY_USE_DRAWING` 画硬编码圆弧：`TRY_USE_DRAWING` 只表演不画点；绘制由 `drawingSlot` 调 M2 展开的 plan。`createResponsePoints` 不再被主流程调用（保留或删除并同步测试）。
- 新增 `playRecipe(recipeId, { targetDrawingId, targetPoint, onStep, onDrawingSlot })`：按 steps 顺序 `act`，`pauseAfterMs` 等待，遇到 `drawingSlot` 调 `onDrawingSlot`（返回 Promise），玩家落笔即 `interrupt()` 中止。

**音效**：`main.ts` 的 `onActionStarted` 不再整体播声音，改为 `performer.play` 的 `onSound` 回调按 `at` 触发；`paper_touch` 在玩家落笔触发，`drawing_stop` 在玩家抬笔/停笔触发。

单测：`clips.ts` 20 个全在且 `durationMs ∈ [200,5000]`；`recipes.ts` 6 个且步骤全为白名单；`sampleClip` 首尾帧、缓动、确定性变体、`gaze` 覆盖。

### M4 服务端 `POST /api/character-reaction`

`server/config.go`：新增 `ReactionTimeout time.Duration`，默认 `3 * time.Second`，环境变量 `DRAW_LOVE_REACTION_TIMEOUT`（支持 `off`）；`DRAW_LOVE_REACTION_MODE` 默认 `directed`（`legacy` 时前端走旧 `/api/character-drawing-plan`；通过 `/api/health` 返回 `reaction_mode` 字段，前端读取）。

`server/health.go`：`Server` 增加 `reactionTimeout`；`New()` 注册 `server.mux.HandleFunc("POST /api/character-reaction", server.handleReaction)`；`jsonUpstreamClient` 实现 `Reaction(ctx, reactionRequest) (reactionResponse, error)`（类型断言 `reactionUpstream`）。

`server/reaction.go`：

```go
type reactionRequest struct {
  RequestID string `json:"request_id"`        // ^reaction-[0-9]+$
  SessionID string `json:"session_id"`
  PhaseID string `json:"phase_id"`
  DrawingID string `json:"drawing_id"`
  Revision int `json:"revision"`
  CanvasRevision int `json:"canvas_revision"`
  MemoryID string `json:"memory_id"`
  EvidenceEventIDs []string `json:"evidence_event_ids"`  // 1..12, ^e-[0-9]+$
  MemorySummary string `json:"memory_summary"`           // <=800 runes
  DrawingSummary string `json:"drawing_summary"`         // <=600 runes
  AllowedDecisions []string `json:"allowed_decisions"`
  AllowedMotifs []string `json:"allowed_motifs"`
  AllowedRelations []string `json:"allowed_relations"`
  AllowedRecipes []string `json:"allowed_recipes"`
  AllowedEmotions []string `json:"allowed_emotions"`
  AllowedMotifRelations map[string][]string `json:"allowed_motif_relations"` // 由前端从 MOTIF_DEFS 生成，避免双份表漂移
  PreferredMotif string `json:"preferred_motif,omitempty"`
  CanvasImageBase64 string `json:"canvas_image_base64,omitempty"` // 可选 <=400KB
}
type reactionResponse struct {
  V int `json:"v"`; RequestID string `json:"request_id"`; SessionID string `json:"session_id"`
  PhaseID string `json:"phase_id"`; DrawingID string `json:"drawing_id"`; Revision int `json:"revision"`
  Decision string `json:"decision"`; Motif string `json:"motif"`; Relation string `json:"relation"`
  Emotion string `json:"emotion"`; PauseMS int `json:"pause_ms"`; Recipe string `json:"recipe"`
  EvidenceEventIDs []string `json:"evidence_event_ids"`
  Mode string `json:"mode"`; Fallback bool `json:"fallback"`
}
```

- 流程：`MaxBytesReader(64<<10)` → Content-Type → `DisallowUnknownFields` + 单对象 → `validateReactionRequest` → mode/upstream 检查。**约定**：demo 或无上游 → `503 AI_UNAVAILABLE`（前端走 `localRule`）；live 但校验失败/超时 → `200 + fallback:true`（`mode:"demo"`）并填一个合法兜底 decision，前端标 `source:"fallback"`。
- 超时 `reactionTimeout`（3s），最多重试 1 次（仅网络/5xx；4xx 不重试）。
- 校验：motif ∈ `allowed_motifs` 且 relation ∈ `allowed_motif_relations[motif]` 且 ∈ `allowed_relations`；decision/recipe/emotion 在对应列表内；`pause_ms ∈ [0,1200]`；`evidence_event_ids ⊆ request`；身份一致；`v == 1`。

`server/upstream.go`：新增 `Reaction(ctx, reactionRequest) (reactionResponse, error)`：

- OpenAI 兼容 Chat Completions：`temperature: 0.7`、`response_format: {"type":"json_object"}`；system prompt 来自 `server/prompts/reaction-v1.txt`（< 400 token）；user content 放 `memory_summary`、`drawing_summary`、`allowed_*`、`preferred_motif`、`evidence_event_ids`；有图则追加 `image_url`（失败忽略图片）。
- 解析 `choices[0].message.content`（剥离 ```json 围栏），`DisallowUnknownFields` 解码。
- 复用现有 HTTP/认证逻辑（抽公共 `postChatCompletion`，避免复制粘贴）。

`server/prompts/reaction-v1.txt`：文件头注版本与变更记录；正文是 system prompt（只从列表选、不写坐标、motif 与 relation 语义相配、emotion 受基调约束、返回严格 JSON）。

`server/reaction_test.go`：请求校验（非法 request_id / 缺字段 / 超长 / 未知字段 → 400）；白名单越界 → 降级；上游超时 → 降级；上游 5xx → 重试 1 次；证据伪造 → 降级；happy path；demo 模式 → 503。

### M5 前端接线

`web/src/ai/ReactionClient.ts`：`create(input, signal)`，`fetch("/api/character-reaction")`，**默认超时 3500ms**，返回 `ReactionDecision | null`（网络/超时/校验失败返回 null，调用方走 `localRule`）。`validateReactionDecision(raw, input)` 与 Go 侧一致（用 `MOTIF_DEFS` 的 `relations`）。

`web/src/main.ts` **重构要点**：

1. **删除/替换硬编码**：`drawGiftAndOffer`、`drawHabitDraft` 改为走统一反应管道 `performReaction(...)`；不再有硬编码点数组。
2. **统一反应管道** `performReaction(phase, drawing, options)`：
   - `const ctx = buildReactionContext(...)`（M1）
   - 立即 `characterController.act({ action: "LOOK_AT_DRAWING", target_drawing_id: drawing.drawing_id, target_point: 画作中心, duration_ms: 800, emotion, interruptible: true })` + `performer.play("LOOK_AT_DRAWING", { targetPoint })` —— **不等 AI**。
   - 并行 `reactionClient.create(...)`；超时/失败 → `localReaction(...)`。
   - 校验 `phaseInstance`、`phase`、`canvasSystem.getCanvasRevision()`、`drawing.revision`、`drawing.visibility === "visible"`、`!canvasSystem.isDrawing()`、`!characterController.isBusy()`；过期则记 `AI_RESPONSE_DROPPED`（payload 带 `reason`）并放弃。
   - 展开 `expandReactionToPlan(decision, ctx)`：`kind === "observe"` → 只演 `HESITATE`/`WAIT_FOR_PLAYER` 不落笔；否则按 recipe 播放，`drawingSlot` 处调 `drawCharacterPlanStroke/drawCharacterPlanOnDrawing`（用 plan.strokes 逐笔），绘制期间把当前笔尖传给 `performer.drawingTip`。
   - 完成后记录事件（沿用现有类型，payload 加字段）：
     - `CHARACTER_TRIED_DRAWING` / `CHARACTER_USED_DRAWING`：`{ motif, relation, recipe, decision, anchor_drawing_id, decision_source: "live"|"local_rule"|"fallback", reaction_score?, plan_request_id }`
     - `CHARACTER_GAVE_DRAWING`（drawing_id = 新角色画 id）：`{ memory_id, response_to_drawing_id, motif, relation, recipe, decision_source }`
     - `CHARACTER_INVITED_PLAYER`（`invitation: "keep_modify_or_leave"`）
   - 状态文案由 `MOTIF_LABELS: Record<string,string>` 生成短句（如"小家伙看了看你的房子，在旁边添了一缕烟。"），**不写死**。
3. **替换** `playLocalPhaseAction` **阶段硬编码**：改为读 `PHASE_BASELINES[phase]` 的默认 recipe/action；`GIFT_MISUNDERSTANDING` 与 `CHARACTER_HABIT` 走下方偏好/送礼流程。
4. **偏好 motif 展示（CHARACTER_HABIT）**：`getPreferenceMotif()`（`SESSION_STARTED` payload 或 `choosePreferenceMotifs`）→ `expandReactionToPlan`（`offer`/`relay`，relation 取 motif 合法且在画布空白处）→ 逐笔画偏好 motif，`HESITATE`（带 `erase` 音效）→ 记 `CHARACTER_TRIED_DRAWING` payload 带 `motif, recipe: "habit.show_preference"`。用 plan 管线（非 `drawCharacterPoints` 7 点），避免误记 `CHARACTER_INVITED_PLAYER`。
5. **送礼四拍（GIFT_MISUNDERSTANDING）**：
   - 藏：`HIDE_OWN_DRAWING`/`HESITATE` → `LOOK_AT_DRAWING`
   - 画：用偏好 motif（`giftTier(sharedExperience(events)) === "preference"` 时画偏好 motif 且最后一笔少画 10–20% 形成未完成邀请；否则画基础完整 motif，如 `flower/star/cloud` 中 relations 合法者）——**必须走** `resolveMotifStrokes` **排版**。
   - 推：`PICK_UP_DRAWING` → `PUSH_DRAWING_TO_PLAYER`（音效 `paper-slide at 0.4`）；画作移动用 `canvasSystem.setDrawingTransform(drawing.drawing_id, { x: targetX, y, scale })`（**不要用** `moveDrawing`，否则误记 `PLAYER_MOVED_DRAWING`）。记 `CHARACTER_GAVE_DRAWING`（payload 含 `motif/relation/recipe/decision_source`）。
   - 等你：`WAIT_FOR_PLAYER`，无倒计时、不催。
   - 收尾：在 `onFactsChanged` 检测玩家回应并让角色演反应（见第 6 条）。
6. `onFactsChanged` **接角色反应**：比较本次与上次事件快照，针对新事件（当前阶段、且在"刚送出礼物/刚画完角色画"的等待窗口）：
   - `PLAYER_ACCEPTED_CHARACTER_DRAWING` → `HAPPY_SMALL` → `WAIT_FOR_PLAYER`
   - 在角色画上 `PLAYER_ADDED_STROKE` → `LOOK_AT_DRAWING` → `TILT_HEAD` → `SIT_WITH_PLAYER`
   - `PLAYER_MOVED_DRAWING` / `PLAYER_SCALED_DRAWING` 作用于角色画 → 轻量 `HAPPY_SMALL` → `WAIT_FOR_PLAYER`
   - `PLAYER_REMOVED_CHARACTER_DRAWING` / `PLAYER_HIDDEN_DRAWING` → `SAD_SMALL` → `WAIT_FOR_PLAYER`（不收回、不冷战）
   - `PLAYER_DECLINED_CHARACTER_DRAWING` → `TILT_HEAD` → `WAIT_FOR_PLAYER`（礼物仍留在纸上）
   - `PLAYER_RESTORED_DRAWING` → `HAPPY_SMALL` → `WAIT_FOR_PLAYER`
   - 无事件 → 保持 `WAIT_FOR_PLAYER`，不催
   - 反应动作仅当 `!characterController.isBusy()` 且 `!canvasSystem.isDrawing()` 时触发；同一事件不重复触发。
7. `declineCharacterDrawing()` **放宽**：允许在 `CO_CREATION` 以及"刚送出礼物且礼物可见的等待窗口"使用；按钮文案改「先放在这里」，从 `CO_CREATION` 扩展到礼物等待窗口可见。同步更新 `docs/adr/0001-co-creation-decline-event.md` 或新增 ADR 记录放宽原因；更新 `PhaseCompletionEvaluator` 测试（不改 evaluator 条件，只确保不破坏）。
8. `restoreButton`：先尝试 `restoreCharacterDrawing()`（若有被移除/隐藏的角色画），否则 `restoreLastHiddenStroke()`。
9. `onPlayerMovedDrawing`：`CanvasSystem` 选项传入，触发第 6 条的移动反应。
10. `pagehide`：调用 `characterVisual.dispose()`。

### M6 记忆、回声与结尾收束

- `MemoryBuilder.ts`：读取相关事件 payload 的 `motif/relation/recipe`，生成摘要（如"它曾画过一缕烟（smoke），放在你的房子上方。"）；`character_interpretation`/`outcome` 带 motif 中文名。保持现有 `score` 规则与字段结构不变（只丰富文本与 payload 透传）。
- `CHARACTER_RECALL` **的** `echo`：`recallMemory()` 选中的 memory 若 payload 有 `motif`，优先 `decision: "echo"` + 复用该 motif/relation；否则用偏好 motif。`expandReactionToPlan` 输出叠到玩家**新**画作锚点或画布空白（若原画仍可见优先附着原画附近）。记 `CHARACTER_TRIED_DRAWING`/`CHARACTER_GAVE_DRAWING` 带 `recipe: "reaction.echo"`。
- **结尾（ENDING）**：
  1. 最后一次 `echo`：记忆里最重要的 motif 或偏好 motif，只画一半（`offerIncomplete: true`）：`LOOK_AT_DRAWING → DRAW_ON_OWN_LAYER（半幅）→ INVITE_PLAYER → WAIT_FOR_PLAYER`；玩家补完最后一笔。
  2. 从真实事件挑 2–3 个关键词拼一句短陈述（不允许出现玩家没做过的事），显示在状态栏/纸边。
  3. `SIT_WITH_PLAYER` 后 3–5 秒出现标题"我爱你，怎么画？"与轻文案"画完了，我们就在这里。"
  4. 可选高光：`sharedExperience >= 6` 且补完过角色画时，`HAPPY_SMALL` + 小 `heart` motif（专留此处）。
  - 反对加新任务、反对数值决定"能不能得到我爱你"、反对长句模板。

### M7 测试与文档

**新增/更新测试**：

- `web/src/game/ReactionPolicy.test.ts`、`web/src/character/layout/*.test.ts`、`web/src/character/clips.test.ts`、`web/src/character/recipes.test.ts`、`web/src/character/performer/interpolate.test.ts`、`web/src/ai/ReactionClient.test.ts`、`web/src/memory/MemoryBuilder.test.ts` 增补。
- `server/reaction_test.go`、`server/config_test.go` 增补、`server/health_test.go` 增补。
- 保留并确保现有 33 条 Vitest 与全部 Go 测试通过。

**文档**：

- 新增 `docs/adr/0002-reaction-decision.md`（ReactionDecision 决策协议与 `/api/character-reaction` 契约 diff）。
- 更新 `docs/前后端契约.md`（新端点、payload 新增字段）、`docs/前后端联调清单.md`、`docs/AI_USAGE.md`（新 prompt 与模型用途）。
- 不新增素材，无需改 `docs/THIRD_PARTY_ASSETS.md`（除非校准脚本产出新图）。

---

## 5. 实施顺序（建议按此顺序提交，便于验证）

1. **M1 + M2**（纯函数，先单测）：`ReactionPolicy`、`layout` 全套 + 24 motif 展开参数化测试。
2. **M3**（表演层）：`rig.ts` 校准 → `interpolate.ts` → `clips.ts`（先 8 个核心动作：`LOOK_AT_DRAWING, TILT_HEAD, APPROACH_DRAWING, HESITATE, DRAW_ON_OWN_LAYER, WAIT_FOR_PLAYER, INVITE_PLAYER, IDLE`）→ `recipes.ts`（6 个）→ `CharacterPerformer` → `CharacterVisual` 60fps + `dispose` → `CharacterController.onActionStarted(action, intent)` + `playRecipe`。
3. **M4**（Go 服务端）：`config` → `health` 注册 → `reaction.go` → `upstream.go Reaction` → `prompts/reaction-v1.txt` → 测试。
4. **M5**（前端接线）：`ReactionClient` → `performReaction` → 替换 `drawGiftAndOffer`/`drawHabitDraft`/`playLocalPhaseAction` 硬编码 → `onFactsChanged` 反应 → `declineCharacterDrawing` 放宽 → `restoreButton` → `onPlayerMovedDrawing` → `pagehide dispose` → 音效按 `at` + `paper_touch`/`drawing_stop`。
5. **M6**（记忆/回声/结尾）。
6. **M7**（文档、ADR、回归）。
7. 全量验证：`cd web; npm run typecheck; npm test; npm run build`；`cd ..; go test ./...; go vet ./...; go build ./...`。

---

## 6. 验收清单（逐条勾选）

- [ ] 玩家提交后 0ms 内角色开始 `LOOK_AT_DRAWING` 表演（不等 AI）。
- [ ] Live 模式 `/api/character-reaction` P50 ≤ 2.5s、P95 ≤ 3.5s（3s 硬超时）；离线/超时/校验失败全部走 `localRule`，流程 0 阻断。
- [ ] 回应画的是 `resolveMotifStrokes` 展开的 motif，附着在玩家画作锚点（`above/below/left/right/inside/on`），无覆盖玩家原画、无出界、无重叠 >15%。
- [ ] 20 个 `ActionClip` 均可播放且动作可分辨（盲评"它在看/歪头/犹豫/递笔"≥4/5）；L2 姿势图仅作兜底。
- [ ] 玩家落笔后 ≤1 帧中断表演与绘制，平滑回待机，不留半截残留（或按设计保留已画笔迹）。
- [ ] 偏好 motif 每局至少出现 3 次（CHARACTER_HABIT 展示、送礼、回忆/一起画）；写入 `SESSION_STARTED` payload。
- [ ] 送礼四拍完整（藏→推→等你→收尾），画的是偏好 motif（档位由 `sharedExperience` 决定，不阻断），记 `CHARACTER_GAVE_DRAWING`（payload 含 motif/relation/recipe/source）。
- [ ] 玩家接受/添笔/移动/缩放/移除/先放在这里/恢复，角色均有对应反应；沉默不催。
- [ ] 拒绝后不惩罚、不锁阶段；`declineCharacterDrawing()` 在礼物等待窗口可用。
- [ ] `onPlayerMovedDrawing` 已接线；`restoreButton` 可恢复角色画；`pagehide` 调 `dispose()`。
- [ ] 音效按 clip `at` 对齐；`paper_touch`/`drawing_stop` 已用于玩家落笔/停笔。
- [ ] `MemoryBuilder` 摘要带 motif；`CHARACTER_RECALL` 的 `echo` 复用旧 motif。
- [ ] 结尾：半幅 motif 邀请补完 + 真实事件短陈述 + 标题出现；可选 `heart` 高光。
- [ ] 不新增 `PHASE_IDS` / `EVENT_TYPES` / 依赖；`docs/` 同步；`go test ./...`、`npm test`、`npm run typecheck`、`npm run build` 全绿。

---


