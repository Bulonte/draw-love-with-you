# 《我爱你，怎么画？》——A+B+D 互动重构计划书

- 版本：v1.4（2026-12-26，原则修正：以**目标效果**为准，现有代码只作为实现起点与差距记录；不再为迁就已有实现而削弱设计。同步 main `06cab9c` 后修订 §4.1/§6/§9/§10/§12/§13/§14.5/§15/§16）
- 状态：规划稿，待评审后实施
- 关联文档：
  - `idea&discuss/我爱你，怎么画？——改进后的完整方案.md`
  - `idea&discuss/互动发散讨论-本地草稿.md`（v1.2 来源讨论）
  - `idea&discuss/绘画用例测试/README.md`
  - `draw-love-with-you/docs/《我爱你，怎么画？》开发规范.md`
  - `draw-love-with-you/docs/前后端契约.md`
  - `draw-love-with-you/docs/adr/0001-co-creation-decline-event.md`

---

## 1. 为什么要重构

### 1.1 实测暴露的问题

关闭超时后跑了 9 个真实 Live API 用例（房子、花束、抽象曲线 × 多阶段），结果：

| 指标 | 实测值 |
| --- | --- |
| 成功率 | 9/9 |
| 平均耗时 | 71,337 ms |
| 最短 / 最长 | 49,382 ms / 101,984 ms |
| 每份计划笔画 | 5–7 笔，49–68 点 |
| 回应占画布宽度 | 15%–35% |
| 回应占画布高度 | 7%–26% |
| `expression_intent` | 9 次全部为 `remember_detail` |
| `presentation` | 9 次全部为 `place_between` |

结论不是“画得不够像”，而是这条技术路线本身有四个硬伤：

1. **让大模型直接写坐标，等于让它同时做构图、造型、笔顺、排版**。模型没有稳定的空间布局能力，输出必然是碎片化的细长图形，且贴边、偏小。
2. **延迟不可用于互动**。70 秒的等待让“来回相处”变成“提交作业”。
3. **阶段与记忆没有产生差异**。所有输入都退化成同一句 prompt 摘要，9 次返回同一种意图和摆放方式。
4. **只有结果没有表演**。玩家看不到小家伙在看、犹豫、靠近、停笔、试探，最后突然出现一幅抽象涂鸦，无法归因成“它在回应我”。

### 1.2 设计偏差

原方案 §6 明确写的是：**AI 返回意图和动作候选，程序从有限动作库里执行**。当前实现把最不可控的“逐点坐标生成”交给了最不擅长它的模型，偏离了原设计。

---

## 2. 重构目标与原则

### 2.1 目标

互动要同时满足五件事：

1. **可读**：玩家一眼能看出小家伙画了什么、在做什么。
2. **可归因**：能看出它回应的是“我刚刚这一笔/这张画”。
3. **有来回**：几秒内有反应，玩家能接话、纠正、再回应。
4. **有变化**：后面复用之前发生过的细节，玩家能认出“这是刚才那件事”。
5. **有身体和停顿**：看、歪头、停笔、想擦、递笔、让位，比形状本身更有情绪。

### 2.2 核心分工（A+B+D 合并）

> **AI 做导演，程序做画师，角色先表演。**

| 角色 | 负责 | 不负责 |
| --- | --- | --- |
| AI（导演） | 选反应类型、选素材 motif、选附着关系与情绪 | 不写坐标、不画线、不推进阶段 |
| 程序（画师） | 从手绘素材库取图元，按锚点与避让规则排版，生成带手抖/停顿的逐笔轨迹 | 不做语义判断 |
| 角色（演员） | 观察→犹豫→落笔→停笔→看玩家→让位/递笔 | 不直接改写玩家笔迹 |

### 2.3 非目标

- 不做自由坐标生成（保留为实验开关，不进入主流程）。
- 不引入图像生成模型、不引入新三方库、不替换 Canvas 2D 与 Go 标准库。
- 不新增事件类型、不改阶段流转表；复用现有白名单与动作队列。
- 不判定玩家动机，不把沉默解释为同意。

---

## 3. 三个方向的整合设计

### 3.1 方向 A：AI 选反应 + 手绘素材库 + 动作库（骨架）

AI 只输出一个小的 `ReactionDecision`：

```json
{
  "v": 1,
  "request_id": "reaction-12",
  "session_id": "run-1",
  "phase_id": "GIFT_MISUNDERSTANDING",
  "drawing_id": "drawing-3",
  "revision": 4,
  "decision": "add_detail",
  "motif": "smoke",
  "relation": "above",
  "emotion": "curious",
  "pause_ms": 600,
  "recipe": "reaction.add_detail",
  "evidence_event_ids": ["e-12"]
}
```

- `decision` 枚举：`add_detail`（补细节）、`relay`（接力改造）、`echo`（复用旧 motif）、`offer`（递出自己的小画）、`hesitate`（只观察不画）、`refuse`（轻轻拒绝）。
- `motif` 来自手绘素材库白名单（约 24–36 个，见 §4）。
- `relation` 枚举：`above | below | left | right | inside | on`。
- `recipe` 来自动作库配方白名单（见 §6.2.4）；缺省时由 `decision` 映射。
- `emotion` 复用现有 `Emotion` 枚举。
- 其余字段全部由程序校验：身份、revision、记忆证据、白名单。

三个库的分工：

| 库 | 内容 | 谁选 | 谁执行 |
| --- | --- | --- | --- |
| 手绘素材库（motif） | 24 个可读图元的点数据 | AI | 排版引擎展开为 `CharacterDrawingPlan` |
| 动作库（clip + recipe） | 20 个动作片段与反应配方 | AI 选 recipe | `CharacterPerformer` 播放 |
| 记忆库（Memory） | 已发生的 motif / recipe / 玩家回应 | 程序按证据选 | 回调时复用 |

程序把 `ReactionDecision` 展开为现有的 `CharacterDrawingPlan`（`strokes` + `composition` + `performance`），继续走 `validateCharacterDrawingPlan` → `CharacterDrawingOps.drawPlanStroke` 管道。**下游渲染、存储、事件、导出全部不用改。**

### 3.2 方向 B：笔迹接力 / 局部改造（附着规则）

小家伙不另起一幅孤立的画，而是**附着在玩家画作的几何锚点上**：

| relation | 锚点来源（程序从玩家笔迹几何计算） | 典型组合 |
| --- | --- | --- |
| `above` | 画作包围盒上边缘中点 | 屋顶上方加 `smoke`、`cloud`、`sun` |
| `below` | 包围盒下边缘中点 | 房子下方加 `grass`、`path`；长线下方加 `car` |
| `left/right` | 包围盒左右边缘中点 | 旁边加 `cat`、`flower`、`star` |
| `inside` | 包围盒内最大空白区 | 房子内加 `window`、`door` |
| `on` | 包围盒上缘/顶部局部 | 鱼戴 `hat`、花夹在耳边、圆上添 `rays` 变太阳 |

锚点全部由**程序几何计算**，AI 只说“加什么、加在哪一侧”。这样即使模型判断偏差，结果也只会是“位置略意外”，不会出现“画到纸外/盖住玩家原画”。

### 3.3 方向 D：角色表演与节奏（先演后画）

在等待 AI 的 1–3 秒里，角色不能静止。表演由程序驱动的节拍表执行，不依赖 AI：

```text
观察(看玩家最新笔迹) → 靠近/歪头 → 犹豫/停笔 → 落笔逐笔绘制 → 停笔看玩家 → 让位/递笔/等待
```

- 节拍表用现有 `ActionIntent`（`LOOK_AT_DRAWING`、`LEAN_IN`、`TILT_HEAD`、`HESITATE`、`DRAW_ON_OWN_LAYER`、`INVITE_PLAYER`、`WAIT_FOR_PLAYER`、`SIT_WITH_PLAYER`）排队执行，复用 `ActionQueue` 与 `CharacterController`。
- 现有 `CharacterVisual` 只有 4 个状态且固定在右下角，需要扩展为可寻址的“表演状态机”（见 §6）。
- 玩家一落笔，立即中断表演与绘制（沿用现有 `onPlayerStartedDrawing` 的中断链）。

---

## 4. 手绘素材库规格（最关键的可行性保障）

### 4.1 素材条目结构

每个 motif 是一份纯 TS/JSON 数据（不依赖运行时解析 SVG 路径采样）：

> 现状（v1.3）：24 个 motif 已在本地工作区实现于 `web/src/character/motifs/`（`sky/plant/object/animal.ts` + `index.ts` + `types.ts` + `motifs.test.ts`），并已导出到 `web/src/character/index.ts`。下列类型是**目标规格**，与现有代码一致的部分直接采用；现有代码里 `variants` 是 `MotifVariant[]` 而非 `2|3` 个数，这是更好的实现方式（变体用确定性变换描述，不重复存点），按它写：

```ts
export const MOTIF_CATEGORIES = ["sky", "plant", "animal", "object", "weather", "mark"] as const;
export const MOTIF_RELATIONS = ["above", "below", "left", "right", "inside", "on"] as const;
export const MOTIF_ANCHORS = ["center", "bottom-center", "top-center"] as const;
export const MOTIF_STYLES = ["blue-gray", "graphite-soft"] as const;

export interface MotifStrokeDef {
  order: number;                     // 绘制顺序，越小越先画
  width: number;                     // 0.004–0.008
  style: MotifStyle;
  points: readonly MotifPoint[];     // [x, y] ∈ [0,1]×[0,1]
}

export interface MotifVariant {
  seed: number;
  jitter: number;                    // 法向抖动幅度（相对 motif 尺寸）
  mirror: boolean;
  rotate: number;                    // 弧度，绕 (0.5, 0.5)
  scaleX: number;
  scaleY: number;
}

export interface MotifDef {
  id: string;
  category: MotifCategory;
  size: { readonly w: number; readonly h: number };
  anchor: MotifAnchor;
  relations: readonly MotifRelation[];
  strokes: readonly MotifStrokeDef[]; // 1–5 笔
  variants: readonly MotifVariant[];  // 2–3 个手绘变体（确定性变换，不重复存点）
}

// 导出：MOTIF_DEFS、getMotifDef(id)、resolveMotifStrokes(def, variantIndex)（确定性手抖，可复现）
```

- 首版 24 个 motif：`smoke, cloud, sun, moon, star, rain, grass, flower, tree, bush, path, car, house, window, door, hat, band, cat, bird, fish, butterfly, balloon, heart, question-mark`（**已完成**，含单测与 `idea&discuss/绘画用例测试/手绘素材预览/` 渲染预览）。
- **素材生成方式**：一次性用脚本/人工在归一化网格上描点导出 TS 数据，入仓 `web/src/character/motifs/`；不在运行时调用模型生成。
- 风格统一：圆头、轻微抖动、可读轮廓，禁止闭环自动平滑（沿用已修复的 `CanvasRenderer` 角色笔迹 `lineTo` 策略）。
- **尚未接入**：`resolveMotifStrokes` 还没有被任何 `ReactionDecision` 或排版引擎调用；`main.ts` 的 `drawGiftAndOffer` / `drawHabitDraft` 仍用硬编码点（见 §14.5、§16）。

### 4.2 为什么不用 SVG / Path2D 采样

`Path2D` 无法可靠取点做逐笔动画；运行时解析 SVG path 需要额外库（违反“仅标准库/无新依赖”）。直接存点数组最稳、最好测试、最好做手抖扰动。

---

## 5. 排版与笔迹生成（程序侧算法）

### 5.1 锚点计算（纯函数，可单测）

输入：玩家 `DrawingObject` + 可见 `Stroke[]`（经 transform 变换后的显示坐标）。

```ts
function computeAnchor(drawing, strokes, relation): { x, y, zone: Rect }
```

- 用现有 `getDrawingBounds()` 得到包围盒。
- `above/below/left/right`：取对应边中点，`zone` 为紧贴边缘的带状区域。
- `inside`：把包围盒栅格化为 8×8 占用格，取最大连续空白矩形中心。
- `on`：取包围盒顶部 1/3 内的笔迹最高点。
- 结果 clamp 到 `[0.04, 0.96]`，并保证展开后的 motif 完整落在画布内。

### 5.2 避让与尺度

- 尺度：`scale = clamp(min(bounds.w, bounds.h) * 0.9 / max(motif.w, motif.h), 0.08, 0.28)`，并设下限，避免“图标过小”。
- 碰撞检测：用 16×16 占用栅格统计玩家与已有角色笔迹；候选落点若与占用格重叠超过 15%，按 `relation` 方向偏移 0.04 重试，最多 4 次，仍失败则换同 category 的备选 motif。
- 位置优先级：锚点正位 > 侧向偏移 > 画布对侧空白区。

### 5.3 手绘化（手抖、停顿、漏笔）

- 对每个点施加沿法向的低频抖动（振幅约 motif 尺寸的 1.5%），用固定种子保证可复现。
- 逐笔时间：按笔画长度分配 `t`，总绘制时长 900–2200 ms（现有 `drawPlanStroke` 固定 700ms/笔，需要改为按计划时长播放）。
- 可选“漏笔”：最后一笔少画 10%–20% 长度，模拟没画完，留给玩家补画（对应原方案的“未完成邀请”）。
- 输出仍组装成 `CharacterDrawingPlan`，`composition` 取所有点的包围盒，`performance.pause_ms` 用 AI 给的 0–1200ms。

### 5.4 本地降级（AI 不可用/超时/校验失败）

- 规则表：按阶段 + 玩家画作形状特征（长宽比、是否闭合、笔数）选 motif：
  - 宽扁闭合 → `above: smoke` 或 `sun`
  - 高窄 → `right: flower`
  - 开放曲线 → `below: grass`
  - 抽象多点 → `echo` 最近的旧 motif
- 兜底始终是“观察→犹豫→保留画作”，并明确标记 `source: "local_rule"`，不伪装成 AI 结果。

---

## 6. 角色表演层与动作库（方向 D）

### 6.1 现状与目标差距（按 main `06cab9c` 更新）

> 原则：以**目标效果**（看得懂、有来回、有变化、有身体和停顿）为准；下面记录现有代码已走到哪一步、离效果还差什么，不因为“已经实现了”就降低要求。

| 现有 | 离目标的差距 |
| --- | --- |
| `CharacterVisual`：**已改为单实例**（`main.ts` 顶部创建一次，状态 4 个：hidden/idle/observing/trying/interrupted，120ms 刷新），rAF 泄漏已修复；只负责状态切换，不驱动部件动画 | 仍不能看向指定坐标、不能靠近/后退、不能持笔/停笔、不能递笔 |
| `CharacterStagePerformance`（**已新增**）：按 `CharacterPerformanceScene`（14 个场景）渲染。有姿势图时直接贴完整姿势图，否则用 8 个部件 PNG 组合；`draw` / `habit-erase` / `handoff` 场景叠加铅笔贴图 | **核心差距**：只是场景级静态贴图切换。14 个场景只映射到 5 张姿势图（多对一），`meet/observe/recall` 同一张、`habit/wait/ending/reassure` 同一张——阶段之间看起来几乎一样。没有 `ActionClip` 关键帧、没有帧级插值、没有视线/手臂/笔尖的连续运动；`dispose()` 未在页面卸载时调用 |
| `CharacterController` + `ActionQueue`：已有 `ActionIntent` 执行与中断，**新增 `onActionStarted` 回调**；`main.ts` 用它在动作开始时切场景、播音效 | 动作仍是“定时器 + 状态文字”，视觉上只是换一张图；没有 `ActionRecipe` 编排，多个动作落到同一场景（如 `SIT_WITH_PLAYER`/`WAIT_FOR_PLAYER` 都是 `wait`） |
| `ActionExecutor` 白名单 20 个动作 | 大部分没有独立的视觉表现，动作之间的差异玩家看不出来 |
| `assets/character/`：头/眼/躯干/左右臂/左右腿（统一 1312×1199 画布）、3 张铅笔贴图、5 张姿势图；已复制到 `web/public/assets/` 并被 `AssetUrls.ts` 引用 | 素材已就位，但**只用了姿势图，部件图只在无姿势图时兜底**；部件关键帧（L1）没有用起来 |
| `assets/audio/*.ogg`：8 个音效；已复制到 `web/public/assets/audio/` | **已接入**：`AudioCuePlayer` 改为 `HTMLAudioElement` 播放 OGG，`pencil-draw-loop` 循环；`main.ts` 在落笔/抬笔/角色动作/绘制开始结束等节点触发。差距：音效按“动作开始”整体触发，没有按 clip 进度 `at` 精确对齐；`paper_touch`、`drawing_stop` 两个 cue 已定义但暂未使用 |
| 暖米白纸纹 `01-paper-warm.png` | **已接入** `PaperTexture` + `CanvasRenderer` 离屏纸张层，导出 PNG 含纸张；无差距 |

### 6.2 动作库（Action Library）

与手绘素材库同构：**AI 只选择动作 id、目标点和情绪；动作库把动作 id 播放成可读的表演。**

#### 6.2.1 动作片段（ActionClip）

```ts
interface ActionClip {
  id: CharacterActionId;                  // 复用现有白名单动作，新动作加入白名单
  durationMs: [min: number, max: number]; // 落在 200..5000
  requiresTarget: "none" | "drawing" | "point";
  tracks: {
    position?: Keyframe<{ x: number; y: number }>; // 相对待机位的归一化偏移
    body?: Keyframe<{ tilt: number; bob: number; squash: number }>;
    gaze?: Keyframe<{ x: number; y: number }>;     // -1..1；可由 targetPoint 驱动
    leftArm?: Keyframe<number>;                    // 角度（度）
    rightArm?: Keyframe<number>;
    pencil?: Keyframe<{ visible: boolean; angle: number }>;
  };
  easing: "linear" | "easeInOut" | "easeOut" | "spring";
  sound?: Array<{ cue: "pencil-tap" | "pencil-place" | "paper-slide" | "soft-step" | "paper-rustle"; at: number }>; // at 为 0..1 进度
  variants: 1 | 2 | 3;                    // 轻微随机变体，固定种子可复现
}
```

- 关键帧用归一化时间 `0..1`，播放时按 `duration_ms` 插值。
- `gaze` 可由 `target_point` 驱动：`LOOK_AT_DRAWING` 自动朝向玩家画作中心，而不是写死。
- clip 是纯数据 + 纯函数插值，可单测，可在离线 Demo 中复现。

#### 6.2.2 两级表现（均只用 Canvas 2D，不新增依赖）

| 级别 | 做法 | 成本 | 适用 |
| --- | --- | --- | --- |
| **L1 骨架关键帧（主路径）** | 用已入库部件 PNG，按锚点（肩、瞳孔、手、重心）做平移/旋转/缩放，叠加程序化歪头、眨眼、呼吸、手臂摆动 | 中等：一次性锚点标定 | 全部 20 个动作 |
| **L2 姿势贴图兜底** | 直接切换 `pose-observe / pose-offer-pencil / pose-point-self / pose-point-blank / pose-sit-wait`，配淡入淡出与轻微位移 | 低 | 部件动画做不出来时、或快速验证阶段 |

> 目标与现状：main 的 `CharacterStagePerformance` 目前是 **L2 优先**——只要有姿势图就整张贴图（`SCENE_POSES` 14 个场景 → 5 张姿势图，多对一），仅在 `draw`/`habit-erase`/`handoff` 等需要铅笔时回落到 8 部件组合 + 铅笔贴图。这个方案能达到“看得出大概姿态”，但达不到“有身体和停顿”：同一张姿势图对应多个阶段/动作，玩家分辨不出“在看、在犹豫、在递笔”。
>
> 因此**目标仍是 L1 为主路径**：每个动作都有独立的 `ActionClip` 关键帧（视线、歪头、手臂、铅笔、位置），帧级插值；现有 L2 姿势贴图保留为**降级兜底**（部件动画做不出来时、离线/低性能设备、或 clip 尚未补齐的动作）。现有 `CharacterPerformanceScene` 可复用为 clip 的首帧姿势提示。

- 部件统一 1312×1199 画布，旋转轴需一次标定（左右肩、瞳孔中心、握笔点），结果写成常量表，是唯一的资产侧工作量。
- 铅笔是独立贴图，需定义“握笔点”偏移；`TRY_USE_DRAWING` 时笔尖跟随正在绘制的笔画末端（复用 `CharacterDrawingOps` 已有的进度回调）。
- 每帧仅几次 `drawImage`/路径绘制，远低于 8ms 单帧预算。

#### 6.2.3 20 个动作的 clip 设计

| 动作 | 表演设计 | 时长 | 音效 |
| --- | --- | --- | --- |
| `LOOK_AT_DRAWING` | 视线移向目标画作，身体轻微转向 | 600–1200ms | 无 |
| `LOOK_AT_POINTER` | 视线跟随指针/笔尖 | 持续 | 无 |
| `APPROACH_DRAWING` | 向目标点移动，缩短到 0.25 距离处 | 500–900ms | `soft-step` |
| `LEAN_IN` | 身体前倾并放大 5%，凑近查看 | 400–700ms | `paper-rustle` |
| `TILT_HEAD` | 歪头 ±8°，带弹性回弹 | 400–800ms | 无 |
| `HESITATE` | 笔尖悬停、缩回、小幅晃动 | 600–1000ms | `pencil-lift` |
| `TRY_USE_DRAWING` | 进入落笔姿态，逐笔绘制，画完停笔看玩家 | 由计划决定 | `pencil-tap` + 循环 |
| `IMITATE_STROKE` | 先看一笔，再模仿一笔 | 800–1500ms | `pencil-tap` |
| `DRAW_ON_OWN_LAYER` | 在角色图层落笔 | 由计划决定 | `pencil-tap` + 循环 |
| `PICK_UP_DRAWING` / `PUT_DOWN_DRAWING` | 手臂下探/抬起，画作轻微跟手 | 500–800ms | `paper-slide` |
| `PUSH_DRAWING_TO_PLAYER` | 手臂前推，画作朝玩家方向滑动 | 600–900ms | `paper-slide` |
| `HIDE_OWN_DRAWING` | 身体侧移挡住，再露出 | 500–800ms | `paper-rustle` |
| `INVITE_PLAYER` | 递笔或指向空白处 | 700–1200ms | `pencil-place` |
| `HAPPY_SMALL` | 小跳或眼睛弯起 | 500–800ms | 无 |
| `SAD_SMALL` | 头低、身体下沉 | 700–1000ms | 无 |
| `REFUSE_GENTLY` | 轻轻后退并摇头 | 600–900ms | `soft-step` |
| `WAIT_FOR_PLAYER` | 放笔、坐好、偶尔眨眼 | 持续 | `pencil-place` |
| `SIT_WITH_PLAYER` | 走到画旁坐下 | 900–1500ms | `soft-step` |
| `IDLE` | 呼吸、眨眼、偶尔看向玩家 | 持续 | 无 |

#### 6.2.4 动作配方（ActionRecipe）

单个 clip 之上再加一层反应配方，与 §3.1 的 `decision` 对应：

```ts
interface ActionRecipe {
  id: "reaction.add_detail" | "reaction.relay" | "reaction.echo" | "reaction.offer" | "reaction.hesitate" | "reaction.refuse";
  steps: Array<{
    clip: CharacterActionId;
    target?: "drawing" | "point" | "none";
    durationMs?: number;
    pauseAfterMs?: number;
    drawingSlot?: boolean; // 此处插入一次逐笔绘制
  }>;
}
```

示例：

- `add_detail`：`LOOK_AT_DRAWING(700)` → `TILT_HEAD(500)` → `APPROACH_DRAWING(600)` → `DRAW_ON_OWN_LAYER`（绘制）→ `WAIT_FOR_PLAYER(1200)`
- `hesitate`：`LOOK_AT_DRAWING(900)` → `HESITATE(700)` → `TILT_HEAD(600)` → `WAIT_FOR_PLAYER`
- `echo`：`LOOK_AT_DRAWING(500)` → `PICK_UP_DRAWING(700)` → `DRAW_ON_OWN_LAYER`（绘制）→ `PUSH_DRAWING_TO_PLAYER(900)`

所有步骤都是现有白名单动作，仍走 `ActionQueue`，玩家一落笔立刻 `interrupt()`。

### 6.3 表演层改造（不新增依赖；按 main `06cab9c` 更新）

> 目标效果：角色对每个动作都有**可分辨、连续**的身体表演（看→歪头→靠近→落笔→停笔看玩家→让位/递笔），而不是在 5 张姿势图之间切换。

1. **`CharacterPerformer`（目标模块；以 `CharacterStagePerformance` 为实现起点）**
   - 现状：`main.ts` 已单实例持有 `characterPerformance = new CharacterStagePerformance()` 与 `characterVisual = new CharacterVisual(characterCanvas, characterPerformance)`，rAF 泄漏已消除。
   - 目标：把渲染主路径从“姿势图整张贴”改为 **L1 部件关键帧**（按 `ActionClip` 驱动位置、视线、手臂、铅笔、倾斜、呼吸、眨眼）；现有 L2 渲染保留为降级兜底。新增 `rig.ts` 常量表标定左右肩、瞳孔中心、握笔点。
   - 仍缺：`CharacterVisual.dispose()` 未在 `pagehide`/卸载时调用，需补上。
2. **动作与视觉绑定**
   - `CharacterController` 已有 `onActionStarted(action)` 回调，`main.ts` 目前用它切场景/播音效；目标是 `onActionStarted` 时把 `action` 交给 `CharacterPerformer.play(action, targetPoint, durationMs)`，用 clip 插值取代 `setScene` 的静态贴图切换；`setScene` 只作降级。
   - `TRY_USE_DRAWING` 期间 `performer` 进入“落笔”姿态，笔尖跟随正在绘制的笔画末端。
3. **配方编排（`ReactionChoreography`）**
   - 读取 `ActionRecipe`，按步骤入队；遇到 `drawingSlot` 时调用绘制管道。
   - 中断时平滑回到待机位，不留下悬空手臂或半截铅笔。

### 6.4 音效与纸面（已落地，v1.3 补记；v1.4 补差距）

- `AudioCuePlayer` 已改为 OGG 播放（`web/src/audio/AudioCue.ts` + `AudioAssets.ts`），`pencil-draw-loop` 循环且单实例；`main.ts` 在 `onPlayerStartedDrawing` / `onPlayerFinishedDrawing` / `onActionStarted` / `onCharacterDraw` 等节点触发。
- 目标差距：音效目前按“动作开始/结束”整体触发，**没有按 clip 进度 `sound[].at` 精确对齐**（例如 `PUSH_DRAWING_TO_PLAYER` 的手推到一半才响纸滑声）；`AudioCue` 里 `paper_touch`、`drawing_stop` 已定义但暂无调用点，应按真实事实补上（玩家落笔/停笔）。`paper-rustle` / `eraser-rub` 目前由 `HESITATE` 场景触发。
- 暖米白纸纹已通过 `PaperTexture` + `CanvasRenderer` 离屏层接入，导出 PNG 含纸张；无差距。

---

## 7. 新交互流程（以“玩家画房子”为例）

1. 玩家落笔，`PLAYER_STARTED_DRAWING`：角色停笔让位（现有逻辑）。
2. 玩家按“提交这张画”，`PLAYER_SUBMITTED_DRAWING`。
3. **立即**（0ms）：角色 `LOOK_AT_DRAWING` 看向房子，歪头，状态文案“小家伙凑近看了看”。
4. 并行发起 `POST /api/character-reaction`（小请求：不传大图或只传 ≤512px 缩略图 + 笔迹摘要 + 最近 3 条记忆 + 可用 motif 列表）。
5. 1.5–3s 内返回 `ReactionDecision{ motif: "smoke", relation: "above", emotion: "curious" }`。
6. 程序计算锚点（屋顶上方），避让通过，展开为 1–3 笔的 `smoke` 计划，带手抖。
7. 角色靠近，逐笔画出烟；画完停笔看玩家，`WAIT_FOR_PLAYER`。
8. 玩家可以：补画烟、把烟移走、接受、继续画别的。所有操作走现有 `PLAYER_ADDED_STROKE / MOVED / ACCEPTED / REMOVED`。
9. 记忆记录：`CHARACTER_TRIED_DRAWING` + `CHARACTER_GAVE_DRAWING`，payload 带 `{ motif: "smoke", relation: "above", recipe: "reaction.add_detail", anchor_drawing_id, decision_source: "live" }`。
10. 后续 `CHARACTER_RECALL` 阶段：`echo` 决策直接复用 `smoke`（甚至叠加到玩家新画作上），玩家能认出“这是它之前画过的那缕烟”。

---

## 8. 接口与契约设计

### 8.1 新端点：`POST /api/character-reaction`

- 请求（≤ 64 KB，图片可选且 ≤ 512px / ≤ 400 KB）：

```json
{
  "request_id": "reaction-12",
  "session_id": "run-1",
  "phase_id": "GIFT_MISUNDERSTANDING",
  "drawing_id": "drawing-3",
  "revision": 4,
  "canvas_revision": 7,
  "memory_id": "m-live-e-12",
  "evidence_event_ids": ["e-12"],
  "memory_summary": "……",
  "drawing_summary": "bounds 0.2,0.3,0.3,0.25; strokes 4; closed; tallish",
  "allowed_motifs": ["smoke", "sun", "flower", "cat", "..."],
  "allowed_relations": ["above", "below", "left", "right", "inside", "on"],
  "allowed_recipes": ["reaction.add_detail", "reaction.relay", "reaction.echo", "reaction.offer", "reaction.hesitate", "reaction.refuse"],
  "canvas_image_base64": "可选缩略图"
}
```

- 响应：`ReactionDecision`（§3.1）+ `mode: "live" | "demo"` + `fallback: bool`。
- 服务端校验：字段白名单、motif 必须在 `allowed_motifs` 内、relation 必须在 `allowed_relations` 内、recipe 必须在 `allowed_recipes` 内、`pause_ms ∈ [0,1200]`、`evidence_event_ids ⊆ 请求`、身份一致；任一失败返回 `200 + fallback: true`（沿用 `/api/analyze` 的降级风格，不 500）。
- 超时：**默认 3s**（配置 `DRAW_LOVE_REACTION_TIMEOUT`），最多重试 1 次；超时即用本地规则（§5.4），不阻塞角色表演。
- Prompt 很短（< 400 token），输出 < 120 token；`temperature: 0.7`；`response_format: json_object`。
- 模型侧不需要看图也能工作；传缩略图只是提升“看懂画了什么”的准确率，失败时忽略图片继续。

### 8.2 与现有契约的关系

- **不改** `Stroke / DrawingObject / GameEvent / Memory / Analyze` 任何字段。
- **不新增事件类型**：payload 增加 `motif / relation / decision / source` 字段属于“只加不删”。
- 现有 `POST /api/character-drawing-plan` 保留，作为实验开关：`DRAW_LOVE_REACTION_MODE=legacy` 时走旧路径，默认 `directed`。
- 规范 §6.2 要求接口变更附契约 diff 与兼容说明：本方案新增端点，不改旧端点，PR 中补一页契约 diff 与 Go 侧契约测试即可。

### 8.3 Prompt 管理

- 模板入仓 `server/prompts/reaction-v1.txt`，文件头注版本与变更记录（符合规范 §9.7）。
- 修改 Prompt 需附 ≥3 个测试画例的前后输出对比。

---

## 9. 技术可行性核对（逐项对照现有代码）

| 需求 | 现有能力 | 需要的改动 | 风险 |
| --- | --- | --- | --- |
| AI 输出小 JSON | `/api/analyze` 已是同模式（Go 代理 + 严格校验 + fallback） | 复制结构新增 `reaction.go`，约 200 行 | 低 |
| 素材库渲染 | 24 个 motif 已实现（`web/src/character/motifs/`，含 `resolveMotifStrokes` 确定性手抖）；`CanvasRenderer` 已能画角色多笔迹 | 把 motif 点接入排版引擎与 `CharacterDrawingPlan` | 低 |
| 逐笔动画 | `CharacterDrawingOps.animatePlanStroke` 已有（`drawPlanStroke`/`animatePlanInDrawing`） | 把固定 700ms 改为按计划 `t` 总时长播放 | 低 |
| 附着到玩家画作 | `DrawingStore` 有 `bounds`、`transform`；`DrawingGeometry` 有 `getDrawingBounds` | 新增 `anchor.ts` + `layout.ts` 纯函数 | 低 |
| 碰撞避让 | 无 | 16×16 栅格占用表，纯计算，单帧 < 1ms | 低 |
| 角色看向/靠近/持笔 | `CharacterStagePerformance` 已接入（14 场景 → 5 张姿势图，多对一，单实例已修）；`CharacterController` 新增 `onActionStarted` | 以 L1 部件关键帧为主路径（`ActionClip` 插值），L2 姿势图只作兜底；补 `CharacterVisual.dispose()` 卸载调用 | 中 |
| 动作库 | 20 个白名单动作已存在；`ActionQueue`/`CharacterController` 已有执行、中断与 `onActionStarted` | 新增 `ActionClip` / `ActionRecipe` 纯数据与插值函数，在 `onActionStarted` 中触发 clip | 中 |
| 部件旋转轴 | `web/public/assets/character/` 已统一 1312×1199 画布，PNG 透明，已被 `AssetUrls.ts` 引用 | 一次性标定左右肩、瞳孔、握笔点，写成常量表 | 中 |
| 音效 | `AudioCuePlayer` 已改为 OGG 播放（`HTMLAudioElement`，循环单实例），`main.ts` 已在落笔/抬笔/动作/绘制节点触发 | 按 `ActionClip.sound[].at` 精确定位（目前按动作开始整体触发）；补用 `paper_touch`、`drawing_stop` 两个未用 cue | 低 |
| 纸面 | `PaperTexture` + `CanvasRenderer` 已接入暖米白纸纹，导出含纸张 | 无 | 低 |
| 记忆回调 | `MemoryBuilder` 记录 `CHARACTER_TRIED_DRAWING` 等；`MemorySelector` 选分 | payload 加 motif；`MemoryBuilder` 读 payload 生成“它曾画过 smoke”摘要 | 低 |
| 无新依赖 | 前端仅 TS/Vite/Vitest，后端仅 Go 标准库 | 全部自实现，不引库 | 低 |
| 性能 | 60fps 预算 | 素材 <200KB，排版单次 <2ms | 低 |
| 断网/超时 | 已有 demo 模式与本地动作兜底 | 本地规则表 | 低 |

**明确不做**：运行时 SVG 采样、图像生成模型、自动描摹玩家笔迹、LLM 逐点坐标输出（仅保留旧开关）。

---

## 10. 分阶段实施计划（按 main `06cab9c` 修订）

> 标记 ✅ 仅表示“已完成且达到目标效果”，不是“代码已存在”。**现有实现只是起点，凡达不到效果要求的仍按待做处理。**

### P0 契约与素材

- 写 ADR-0002（ReactionDecision 决策协议）与契约 diff。
- 24 个 motif 数据格式与白名单：✅ 已完成（`web/src/character/motifs/`，含单测与预览图；验收需人工盲评“像不像”）。
- 定义 `ActionClip` / `ActionRecipe` 数据格式；完成核心 8 个动作 clip（`LOOK_AT_DRAWING, TILT_HEAD, APPROACH_DRAWING, HESITATE, DRAW_ON_OWN_LAYER, WAIT_FOR_PLAYER, INVITE_PLAYER, IDLE`）与 6 个 recipe。
- 写纯函数测试：clip 时长范围与关键帧插值。

### P1 排版引擎与本地规则

- `computeAnchor`、避让栅格、尺度计算、`resolveMotifStrokes` 接入、`ReactionDecision → CharacterDrawingPlan` 展开器。
- 本地规则表（阶段 + 形状特征 → motif + recipe）。
- 单测覆盖：各 relation 锚点、越界 clamp、重叠避让、确定性（固定种子）。

### P2 角色表演层与动作库

- 锚点标定：左右肩、瞳孔中心、握笔点，写入 `web/src/character/rig.ts` 常量表。
- **把渲染主路径从 L2 姿势图切换为 L1 部件关键帧**：现有 `CharacterStagePerformance` 只换 5 张贴图，达不到“每个动作可分辨”；需新增 `CharacterPerformer`（或以 `CharacterStagePerformance` 为起点改造）按 `ActionClip` 驱动位置、视线、手臂、铅笔、倾斜、呼吸、眨眼，现有姿势图/部件渲染降级为兜底。`CharacterVisual.dispose()` 补到页面卸载。
- 20 个动作 clip 数据补全；`ReactionChoreography` 按 `ActionRecipe` 入队，由 `CharacterController` 的 `onActionStarted` 触发 clip（取代现在的 `setScene` 静态切换）。
- 中断时平滑回到待机位（`interrupt()` 已有）。
- 玩家落笔中断链路验证。
- 音效：按 clip 的 `sound[].at` 精确对齐（目前按动作开始整体触发）；补用 `paper_touch` / `drawing_stop`。

### P3 服务端 `/api/character-reaction` 与前端接入

- Go：`server/reaction.go`、`server/prompts/reaction-v1.txt`、上游映射、校验、3s 超时与 fallback、契约测试。
- 前端：`ReactionClient`，替换 `main.ts` 中 `respondToSubmittedDrawing` 的调用；保留 `legacy` 开关。
- 记忆 payload 加 `motif/relation`，`MemoryBuilder` 摘要带 motif。

### P4 记忆回调与收尾

- `CHARACTER_RECALL` 阶段 `echo` 复用旧 motif 与旧 recipe（可叠加到玩家新画作）。
- 20 个动作 clip 补全（24 个 motif 已 ✅）；`MemoryBuilder` 摘要带 motif 与 recipe。
- 音效精确定位：按 clip 进度触发已有 OGG 素材（`pencil-tap`、`pencil-lift`、`pencil-place`、`paper-slide`、`soft-step`、`paper-rustle`、`eraser-rub`）。
- 测试目录新增“定向反应”用例：同一画作 × 多阶段，验证 motif/relation 有差异且延迟 < 3s。

---

## 11. 验收标准

### 11.1 量化指标

| 指标 | 现状 | 目标 |
| --- | --- | --- |
| 反应延迟（P50 / P95） | 71s / 102s | ≤ 2.5s / ≤ 3.5s |
| 回应可读（人工盲评“能说出画了什么”） | 0/9 | ≥ 7/9 |
| 不同阶段产生不同 motif/relation | 0/9 差异 | 至少 3 种组合 |
| 回应与玩家画作的几何关联（附着而非游离） | 否 | 100% 通过锚点校验 |
| 动作可读（盲评能说出“它在看/歪头/犹豫/递笔”） | 未验证 | ≥ 4/5 核心动作 |
| 动作播放中断响应 | 未验证 | 玩家落笔后 ≤ 1 帧停止并回到待机位 |
| 遮挡/出界/覆盖玩家原画 | 未知 | 0 次 |
| AI 失败时流程阻断 | 会等待/失败 | 0 次（本地规则接管） |

### 11.2 试玩观察项（沿用原方案 §10）

- 玩家能否指出“它刚才画的是烟，因为我画了房子”？
- 玩家有没有因为小家伙的反应，改变原本要画的内容？
- 后续 `echo` 时，玩家能否认出“这是它之前用过的东西”？
- 玩家能否用具体细节描述小家伙的性格？
- 沉默、拒绝、AI 失败时是否仍然自然？

### 11.3 测试用例（更新 `idea&discuss/绘画用例测试/`）

- 同一组房子/花束/抽象曲线 × 5 阶段，断言：响应 < 3s、motif 在白名单、锚点 relation 正确、无碰撞。
- 动作库：每个 clip 的时长范围、关键帧插值、变体种子可复现；每个 recipe 的步骤都是白名单动作。
- 离线模式：断网跑全流程，确认本地规则能产出可读回应。
- 中断测试：角色绘制或表演中途玩家落笔，确认立即停止且平滑回到待机位，不产生半截残留（或按设计保留已画笔迹）。

---

## 12. 风险与兜底

| 风险 | 影响 | 兜底 |
| --- | --- | --- |
| 素材库质量不足，画出来仍“不像” | 可读性 | 24 个 motif 已实现，仍需人工盲评验收；不够再补变体，不扩到抽象符号 |
| 模型选了不合适的 motif | 归因奇怪 | 服务端按 `relation` 白名单过滤（如 `smoke` 只允许 `above`）；程序可拒绝并换备选 |
| 角色部件与 Canvas 缩放不匹配 | 表演发虚 | L2 姿势贴图兜底（`CharacterStagePerformance` 已实现）；`web/public/assets/character/` 统一 1312×1199 画布，按锚点缩放 |
| 动作太像“木偶” | 表演僵硬 | 控制幅度，加入停顿、回弹、呼吸、眨眼等次级运动；每动作 1–3 个变体 |
| 场景与动作硬编码映射 | 阶段表现同质 | 现 `CharacterStagePerformance` 的 14 个场景→5 张姿势图是多对一，`main.ts` 用 `phaseScene`/`onActionStarted` 硬编码切换；P2 用 `ActionClip` 关键帧取代 |
| 角色表演“看起来差不多” | 互动感 | 目标仍是 L1 部件关键帧；L2 姿势图只作兜底。验收时用盲评“能说出它在看/歪头/犹豫/递笔”卡住，不因为“已接入 14 场景”就放行 |
| 硬编码送礼点 | 玩家看不出“这是它的东西” | 用 `resolveMotifStrokes` 的偏好 motif 替换 `drawGiftAndOffer` / `drawHabitDraft` 的固定点；未替换前不算完成 §14.5 |
| `CharacterVisual` 未在卸载时 `dispose()` | 页面切换后 rAF 残留 | 单实例已修；补 `pagehide` 时 `characterVisual.dispose()` |
| 延迟仍偏高 | 互动感 | 小 prompt + 无图优先；3s 硬超时；表演在等待期持续进行，玩家感知不到“卡住” |
| 契约扩散 | 返工 | 不改旧端点、不改事件白名单；新端点独立，失败即 fallback |
| 记忆回调像复读 | 情感失真 | `echo` 需满足“玩家对该 motif 有过后续动作”才触发；否则用新 motif |

---

## 13. 一页总结

- 现在的问题不是“画得抽象”，而是把“构图 + 造型 + 笔顺”交给了 LLM，导致慢、小、同质、无归因。
- 新方案：**AI 只做选择，程序保证可读，角色先表演再落笔，回应附着在玩家画作上，记忆复用可见 motif 与动作。**
- 三个库分工：手绘素材库（AI 选画什么）+ 动作库（AI 选怎么演）+ 记忆库（复用画过和演过的）。
- 技术路径：`CharacterDrawingPlan` 渲染管道、`ActionQueue`、`CharacterController`、`MemoryBuilder`、Go 代理模式；以及 main 已落地的 `CharacterStagePerformance`、OGG 音效、暖米白纸纹、单实例 `CharacterVisual`。新增的是纯函数排版引擎、动作 clip/recipe 数据与 **L1 部件关键帧驱动的 `CharacterPerformer`**（现有 L2 姿势图降级为兜底），全部无新依赖、可单测、可离线兜底。
- 现状与目标的差距（v1.4）：24 个 motif、角色素材/姿势/铅笔、OGG 音效、暖米白纸纹、单实例 `CharacterVisual` 与 L2 场景表演已落地，但 L2 只把 14 个场景映射到 5 张姿势图，**达不到“动作可分辨、有身体和停顿”的效果**；动作 clip 关键帧（L1）、`/api/character-reaction`、排版引擎与记忆 motif 回调仍待做。
- 先做 8 个 motif + 8 个核心动作的垂直切片验证“有感觉”，再补全到 24 个 motif 与 20 个动作（motif 数据已提前完成，仍需人工盲评验收）。
- v1.2 新增 §14（互动深化设计：阶段基线、偏好 motif、回合、共同经历值、送礼与接受/拒绝、结尾收束）与 §15（逐项可行性评估与被否决项）。这些是第二阶段增强，不改变 P0–P4 主路径；P2/P3 完成并验证“有感觉”后再按 §14.7 顺序接入。§16 给出与 main 最新改动的对照（只记差距，不以现状削弱目标）。

---

## 14. 互动深化设计（v1.2，吸收发散讨论）

> 来源：`idea&discuss/互动发散讨论-本地草稿.md`。只吸收技术上可行、且不破坏现有冻结契约与“沉默可成立 / AI 离线兜底”原则的部分；被否决的点保留在 §15 中说明理由。**本阶段不新增事件类型、不改 `PHASE_IDS`。**

### 14.1 阶段基线表与情绪基调

每个阶段写死一组允许的 `decision`、默认情绪与默认 recipe，AI 只能在候选集内选：

| 阶段 | 默认情绪 | 允许 decision | 默认 recipe |
| --- | --- | --- | --- |
| MEET | curious | hesitate, add_detail | `LOOK_AT_POINTER → TILT_HEAD → WAIT_FOR_PLAYER` |
| IDENTITY | curious | add_detail, hesitate, relay | `INVITE_PLAYER → LOOK_AT_DRAWING → HESITATE` |
| GIFT_MISUNDERSTANDING | curious / hesitant | relay, add_detail, hesitate | `HESITATE → APPROACH_DRAWING → DRAW_ON_OWN_LAYER` |
| CHARACTER_HABIT | happy | offer, hesitate | `HAPPY_SMALL → DRAW_ON_OWN_LAYER → WAIT_FOR_PLAYER` |
| CO_CREATION | curious | relay, offer, hesitate | `INVITE_PLAYER → DRAW_ON_OWN_LAYER → PUSH_DRAWING_TO_PLAYER` |
| FREE_PAUSE | neutral | hesitate, offer | `SIT_WITH_PLAYER` |
| CHARACTER_RECALL | happy | echo, hesitate | `LOOK_AT_DRAWING → PICK_UP_DRAWING → echo` |
| PLAYER_MOMENT | neutral | hesitate, offer | `WAIT_FOR_PLAYER` |
| ENDING | happy | offer | `HAPPY_SMALL → SIT_WITH_PLAYER` |

- **情绪基调由程序先算**：玩家刚接受/添笔/移动它的画 → 偏 `happy`；玩家移走/隐藏它的画 → 偏 `sad`/`hesitant`；刚进入阶段 → 阶段默认情绪。模型只能在基调允许集合内选，避免“被拒绝还笑嘻嘻”。
- 落点：纯函数 `web/src/game/ReactionPolicy.ts`（事件流 + 阶段 → 候选集与基调），不新增事件类型。

### 14.2 加权采样与偏好 motif

- **偏好**：开局用 `session_seed` 从素材库抽 1 个主偏好 + 1 个次偏好，写入 `SESSION_STARTED` 的 payload（开放 `Record`）。排除 `question-mark, smoke, band, rain, path`（符号/附属物）与 `heart`（专留结尾高光）。
- **偏好必须可被学会**：本局至少出现 3 次（CHARACTER_HABIT 展示、送礼、回忆/一起画再各一次）；提示文案最多极轻一句，不直接点破。
- **加权采样**（程序侧确定性 PRNG，`hash(session_seed, turn_index)`）：
`score = phasePrior × emotionPrior × (1 + affinity) × (1 + familiarity) × (1 − recentPenalty) × (1 + evidenceBoost) × bondFactor`
  - 权重只影响候选 motif、recipe 变体、`pause_ms`、是否看回玩家；**不改变语义合法性**，`relation` 白名单与锚点规则优先（偏好不得把 `fish` 硬贴到屋顶）。
  - 得分写入事件 payload 的 `reaction_score`，便于回放排查。
  - 第一版只加权 motif 与一个微行为（停顿/看回），避免“随机且不可解释”。

### 14.3 回合与柔性门槛

- **不改 `PHASE_IDS`**。拉长靠阶段内回合：`round++`，阶段不前进，角色换一个反应（`recentPenalty` 防复读）。
- 阶段完成条件从“单个证据”改为“满足条件的一组证据”（如 CHARACTER_HABIT 需角色至少展示一次偏好；送礼前允许 2–3 回合相处）；沉默路径在固定回合后同样可达。
- `FREE_PAUSE` 保持真正留白，不加倒计时；目标时长 7–10 分钟。
- 注意区分两种“礼物”：现有 `GIFT_MISUNDERSTANDING` 是“它把你的画当成别的礼物/误解”；新的是“它把自己的东西送给你”，文案分开，phase id 不动。

### 14.4 共同经历值与礼物档位

- **不叫“好感度”、不做硬门槛**（违反“只记录可观察行为，不推断玩家动机/情感”与“沉默可成立”）。叫 `shared_experience`，事件流纯函数，可重算可单测：

| 可观察行为 | 分值 | 上限 |
| --- | --- | --- |
| `PLAYER_SUBMITTED_DRAWING` | +1 | 3 |
| `PLAYER_ACCEPTED_CHARACTER_DRAWING` | +2 | 4 |
| `PLAYER_ADDED_STROKE`（在角色画过的画上） | +2 | 4 |
| `PLAYER_MOVED_DRAWING` / `PLAYER_SCALED_DRAWING`（角色画） | +1 | 2 |
| `PLAYER_REMOVED_CHARACTER_DRAWING` / `PLAYER_HIDDEN_DRAWING` | -1 | -2 |
| 阶段自然推进（沉默） | +1 | 2 |

- 阈值**只决定礼物档位，不阻断流程**：基础档始终可达；偏好档（如 ≥6）送偏好 motif 且画到一半邀请补完。
- 移动/缩放算正面回应，但只记原始事件、不补造接受事件。

### 14.5 送礼演出与玩家的接受/拒绝

四拍（复用白名单动作与既有事件）：**藏**（`HIDE_OWN_DRAWING`/`HESITATE` → `LOOK_AT_DRAWING`）→ **推**（`PICK_UP_DRAWING → PUSH_DRAWING_TO_PLAYER`，`paper-slide`，记录 `CHARACTER_GAVE_DRAWING`）→ **等你**（不催、无倒计时）→ **收尾**（下表）。

| 玩家动作 | 事件 | 读作 | 角色反应 |
| --- | --- | --- | --- |
| 「留下小家伙的画」 | `PLAYER_ACCEPTED_CHARACTER_DRAWING` | 明确接受 | `HAPPY_SMALL` → `WAIT_FOR_PLAYER` |
| 在礼物上添一笔 / 补完 | `PLAYER_ADDED_STROKE`（礼物 drawing_id） | 一起画（更重） | `LOOK_AT_DRAWING` → `TILT_HEAD` → `SIT_WITH_PLAYER` |
| 拖动 / 缩放礼物 | `PLAYER_MOVED_DRAWING` / `PLAYER_SCALED_DRAWING` | 默认接受（在摆位置） | 轻量 `HAPPY_SMALL` → `WAIT_FOR_PLAYER` |
| 「移除小家伙的画」 | `PLAYER_REMOVED_CHARACTER_DRAWING` | 拒绝 | `SAD_SMALL` → `WAIT_FOR_PLAYER`（不收回、不冷战） |
| 「先放在这里」（原「先这样就好」） | `PLAYER_DECLINED_CHARACTER_DRAWING` | 暂时不要，不删除 | `TILT_HEAD` → `WAIT_FOR_PLAYER`，礼物仍留在纸上 |
| 「恢复」 | `PLAYER_RESTORED_DRAWING` | 反悔了又要了 | `HAPPY_SMALL` → `WAIT_FOR_PLAYER` |
| 什么都不做 | 无事件 | 沉默 | 保持 `WAIT_FOR_PLAYER`，不催 |

- 不做新的“接受/拒绝”弹窗；`accept()` 保持只记录事件、不改变可见性（接受是可被后续行为改写的判断）。
- 「先这样就好」按钮从 `CO_CREATION` 扩展到“刚送出礼物且礼物可见”的等待窗口，文案改「先放在这里」。
- 拒绝后不惩罚、不锁阶段；按钮文案不带情绪勒索。
- 实现注意：`declineCharacterDrawing()` 现硬编码仅 `CO_CREATION`；`restoreLastHiddenStroke()` 只恢复玩家笔迹，角色画恢复需接 `restoreCharacterDrawing()`；接受/移动/移除/添笔需在 `onFactsChanged` 接上 `characterController.act(...)` 反应。
- **v1.3 现状（main `06cab9c`）**：`main.ts` 已有简化版 `drawGiftAndOffer()`（`GIFT_MISUNDERSTANDING` 进入时用**硬编码 7 点**画一个小方框并 `moveDrawing` 推到玩家一侧，再 `PUSH_DRAWING_TO_PLAYER` + `paper_move` 音效）与 `drawHabitDraft()`（`CHARACTER_HABIT` 画硬编码 6 点草稿 + `HESITATE`/`erase`）。按目标效果看，它们只是“推”的雏形，**达不到送礼的效果**：① 没有“藏”这一拍（`HIDE_OWN_DRAWING` 未用）；② 画的是固定方框/草稿，不是 `resolveMotifStrokes` 的偏好 motif（玩家看不出“这是它喜欢的东西”）；③ 没有 `CHARACTER_GAVE_DRAWING` 记录；④ 玩家接受/拒绝/添笔尚无角色反应；⑤ `onActionStarted` 已把 `PUSH_DRAWING_TO_PLAYER/PICK_UP_DRAWING/PUT_DOWN_DRAWING` 映射到 `gift` 场景并播 `paper_move`，可直接复用。P2/P3 接入时应把这两处硬编码点替换为 §14.5 四拍 + motif 排版输出。

### 14.6 结尾收束

- **不靠角色说“我爱你”**，靠“最后一张共同完成的画 + 静坐”：
  1. ENDING 前最后一次 `echo`（记忆里最重要的 motif 或偏好 motif），只画一半：`LOOK_AT_DRAWING → DRAW_ON_OWN_LAYER（半幅）→ INVITE_PLAYER → WAIT_FOR_PLAYER`；玩家补完最后一笔。
  2. 从真实事件挑 2–3 个关键词拼一句短陈述（不允许出现玩家没做过的事），显示在纸边/状态栏。
  3. `SIT_WITH_PLAYER` 后 3–5 秒出现标题“我爱你，怎么画？”与轻文案“画完了，我们就在这里。”——让标题本身成为答案。
  4. 可选高光：共同经历值高且补完过角色的画时，给 `HAPPY_SMALL` + 一个小 `heart`（专留给这里）。
- 反对在 ENDING 加新任务（如“现在画一颗心”）；反对用数值决定“能不能得到我爱你”；反对长句/模板。

### 14.7 接入顺序

1. **先做**：§14.1 阶段基线表 + 情绪基调；§14.2 偏好 motif + CHARACTER_HABIT 展示；§14.5 送礼四拍 + §14.6 结尾第一层（一起补完最后一笔）。
2. **第二批**：§14.2 加权采样、§14.3 回合制、§14.4 共同经历值分档、§14.6 结尾第三四层。

---

## 15. 可行性评估（逐项）

| 发散点 | 可行性 | 依据（现有代码/契约） | 结论 |
| --- | --- | --- | --- |
| 阶段基线表 + 情绪基调 | **高** | `PhaseExperience.ts`、`PhaseCompletionEvaluator.ts`、`Emotion` 枚举已存在；新增纯函数 `ReactionPolicy.ts` | **吸收**（§14.1） |
| 权重交给 AI 输出 | **不可行** | 9 个用例已证明模型退化；规则禁止 AI 推进/决定语义 | **否决** |
| 程序侧加权采样 | **高** | 纯函数 + 确定性 PRNG，可单测；写入 payload 只加不删 | **吸收**（§14.2，第二批） |
| 每局随机偏好 motif | **高** | 24 个 motif 已落地；`SESSION_STARTED` payload 开放 | **吸收**（§14.2） |
| 偏好决定语义/覆盖 relation | **不可行** | 违反锚点与 relation 白名单，易出“鱼贴屋顶” | **否决**（只在合法候选内加权） |
| 往 `PHASE_IDS` 加阶段 | **高成本/易冲突** | 冻结契约 + `PhaseCompletionEvaluator` + `GameFlow.test` + 队友改 main | **否决**（用回合替代） |
| 阶段内回合制 + 柔性门槛 | **中高** | 不改 phase id，改评估器内部条件；`PhaseCompletionEvaluator` 可单测 | **吸收**（§14.3，第二批） |
| “好感度”隐藏阈值硬门槛 | **不可行** | 违反“只记录可观察行为”与“沉默可成立/离线兜底” | **否决** |
| 共同经历值（纯函数）+ 礼物档位 | **高** | 事件流可重算；`MemoryBuilder` 已有同类计分模式 | **吸收**（§14.4，第二批） |
| 送礼四拍（藏→推→等你→收尾） | **中（已有雏形）** | 目标效果：藏→推→等你→收尾四拍完整、画的是偏好 motif、玩家接受/拒绝有反应。现有 `main.ts` 的 `drawGiftAndOffer()`（硬编码点 + `moveDrawing` + `PUSH_DRAWING_TO_PLAYER` + `paper_move`）与 `drawHabitDraft()` 只是“推”的雏形；`HIDE_OWN_DRAWING`/`PICK_UP_DRAWING`/`PUT_DOWN_DRAWING`/`WAIT_FOR_PLAYER` 在 20 白名单；`onActionStarted` 已映射 `gift` 场景；`CHARACTER_GAVE_DRAWING` 已存在（`createCharacterDrawingFromMemory` 中记录） | **吸收**（§14.5，需把硬编码点替换为 motif 排版，补“藏”拍与 `CHARACTER_GAVE_DRAWING`） |
| 玩家接受/拒绝映射 | **高** | 事件已存在（`PLAYER_ACCEPTED_CHARACTER_DRAWING`、`PLAYER_MOVED_DRAWING`、`PLAYER_REMOVED_CHARACTER_DRAWING`、`PLAYER_DECLINED_CHARACTER_DRAWING`、`PLAYER_RESTORED_DRAWING`）；只需放宽 `declineCharacterDrawing()` 的 `CO_CREATION` 限制并接反应动作 | **吸收**（§14.5） |
| 拒绝后角色反应动作 | **高** | `HAPPY_SMALL`/`SAD_SMALL`/`TILT_HEAD`/`SIT_WITH_PLAYER` 已在白名单；需在 `onFactsChanged` 接 `characterController.act` | **吸收** |
| 恢复被移除的角色画 | **中** | `CanvasSystem.restoreCharacterDrawing()`/`CharacterDrawingOps.restore()` 已存在但未接按钮；`restoreButton` 目前只恢复玩家笔迹 | **吸收但需补接线** |
| 结尾三层 + 可选 heart 高光 | **高** | 复用 `echo`、`DRAW_ON_OWN_LAYER`、`INVITE_PLAYER`、`SIT_WITH_PLAYER` 与 `heart` motif | **吸收**（§14.6） |
| 结尾加“画一颗心”任务 | **不可行** | 违反“结尾允许离开/沉默可成立/不替玩家表白” | **否决** |
| 数值决定能否得到“我爱你” | **不可行** | 同上，且与情感克制冲突 | **否决** |

**总评**：可取之处全部落在“纯函数 + 既有白名单动作/事件 + payload 只加不删”范围内，不新增依赖、不改冻结契约；需要额外注意的只有三处接线（`declineCharacterDrawing()` 阶段限制、`restoreCharacterDrawing()` 未接按钮、`onFactsChanged` 接角色反应动作）。

---

## 16. 与 main 最新改动（`06cab9c`）的对照：以目标效果为准

> 原则：**有出入的地方优先看效果，不迁就已有代码。** 下表不是“把计划书改成代码的样子”，而是记录“代码走到了哪一步、离目标效果还差什么、按目标要做成什么样”。已反映到 §4.1、§6、§9、§10、§12、§13、§14.5、§15。

### 16.1 代码已落地、但只算“起点”的部分（不因此降低目标）

| 项 | 目标效果 | main 现状 | 离目标的差距（必须补） |
| --- | --- | --- | --- |
| 24 个 motif 素材库 | 玩家一眼能认出“它画了什么” | ✅ 24 个全部实现，`web/src/character/motifs/`，含 `resolveMotifStrokes` 确定性手抖与单测 | 仍需人工盲评验收“像不像”；`resolveMotifStrokes` 尚未接入任何反应路径 |
| 角色部件/姿势/铅笔素材 | 动作可分辨、有连续身体表演 | 素材已复制到 `web/public/assets/`，`AssetUrls.ts` 引用，`CharacterStagePerformance` 渲染 | **只用了 5 张姿势图整张贴**；部件 PNG 只在无姿势图时兜底，部件关键帧（L1）没用起来 |
| `CharacterStagePerformance` | 每个动作有独立的视线/歪头/手臂/铅笔/位置运动 | 14 个场景 → 5 张姿势图（多对一）：`meet/observe/recall` 同图，`habit/wait/ending/reassure` 同图 | 阶段和动作“看起来差不多”；没有 `ActionClip`、没有帧级插值。目标仍是 **L1 部件关键帧为主、L2 姿势图兜底** |
| `onActionStarted` + 场景切换 | 动作即表演，动作之间能看出差别 | `CharacterController` 新增回调，`main.ts` 用它切场景/播音效 | 只是换一张图 + 播一个音效，动作差异不可读；需改为按 `ActionClip` 插值 |
| OGG 音效 | 音效对齐动作的关键时刻 | `AudioCuePlayer` 已改为 `HTMLAudioElement` 播 OGG，`pencil-draw-loop` 循环单实例；已接 9 个 cue | 目前按“动作开始/结束”整体触发，未按 clip 进度 `sound[].at` 对齐；`paper_touch`、`drawing_stop` 两个 cue 未用 |
| 暖米白纸纹 | 纸面质感 | `PaperTexture` + `CanvasRenderer` 离屏层，导出含纸张 | 无差距 |
| `CharacterVisual` 单实例 | 无泄漏、稳定 60fps | 已改单实例，rAF 泄漏消除 | `dispose()` 未在页面卸载时调用 |

### 16.2 与目标效果有出入、需要按效果改回的地方

1. **不要把目标降成“在 5 张姿势图之间切换”**：`CharacterStagePerformance` 是起点不是终点。`SCENE_POSES` 把 14 个场景映射到 5 张图（`meet/observe/recall` 同图、`habit/wait/ending/reassure` 同图），这正是“阶段看起来差不多”的直接原因。目标仍是 L1 部件关键帧（`ActionClip`）为主、L2 姿势图只作降级兜底（已改 §6.2.2/§6.3）。
2. **送礼“推”的雏形达不到送礼效果**：`drawGiftAndOffer()` 用硬编码 7 点画方框、`drawHabitDraft()` 用硬编码 6 点画草稿——玩家看不出“这是它喜欢的东西”，也没有“藏”这一拍。目标仍是 §14.5 四拍 + 偏好 motif（`resolveMotifStrokes` 输出）+ `CHARACTER_GAVE_DRAWING` + 玩家回应后的角色反应；现有函数只复用其 `moveDrawing` / `PUSH_DRAWING_TO_PLAYER` / `paper_move` 骨架。
3. **阶段与动作不要继续硬编码**：`main.ts` 的 `phaseScene` 表与 `playLocalPhaseAction` 的 `action` 三元表达式把阶段/动作写死，这正是“9 次返回同一种意图”在表演层的翻版。目标是阶段基线由 `ReactionPolicy`（§14.1）给出，`main.ts` 只读表。
4. **音效要绑定到真实时刻**：`docs/AUDIO_ASSET_USAGE.md` 要求“音效绑定真实输入或动作事实”；`paper_touch`、`drawing_stop` 已定义未用，应在玩家落笔/停笔时补上，并与 `ActionClip.sound[].at` 统一，而不是只在动作开始播一次。
5. **`CharacterVisual.dispose()` 仍无人调用**：单实例修了泄漏，但页面卸载/切会话时未 `dispose()`，§6.3/§12 的兜底项仍有效。
6. **`onPlayerMovedDrawing` 已加但未接**：`commitTransform` 在移动提交时已调用 `this.options.onPlayerMovedDrawing?.(drawing)`，`main.ts` 尚未传该选项；§14.5 的“拖动/缩放算默认接受”应接上它。
7. **`drawCharacterPoints(points)` 可直接复用**：`drawCharacterSeed()` 委托给 `drawCharacterPoints()`，仅当 `points.length === 7 && CO_CREATION` 时记录 `CHARACTER_INVITED_PLAYER`；送礼/习惯草稿走它不会误记邀请事件——正好用于 motif 排版输出，**但不要因此把目标退回硬编码点**。

### 16.3 仍然成立、不需要改的部分

- §3 的 `ReactionDecision` 协议、§8 的 `/api/character-reaction` 端点设计、§5 排版引擎、§4.2 不用 SVG/Path2D：均未受 main 改动影响。
- §14 的“不改 `PHASE_IDS`、不新增事件类型、纯函数计分、沉默可成立”原则：与 main 现状一致（`PhaseCompletionEvaluator` 仍是单证据规则，`contracts.ts` 事件白名单未变）。
- §14.1 的 9 个阶段默认情绪/decision 表：`PhaseExperience.ts` 仍是原 9 阶段文案，可直接对接。

### 16.4 建议的下一步（按效果优先级）

1. **先让动作看得出差别**：把 `drawGiftAndOffer` / `drawHabitDraft` 的硬编码点替换为 `resolveMotifStrokes` 输出（用偏好 motif，先不做随机偏好也行），验证“用素材库画的礼物”观感；同时把 `CharacterStagePerformance` 的主路径改为 L1 部件关键帧，先做 3 个差异最大的动作（`LOOK_AT_DRAWING` / `TILT_HEAD` / `HESITATE`）做 A/B 对比。
2. 补 §14.5 三处接线：`declineCharacterDrawing()` 的 `CO_CREATION` 限制放宽 + `main.ts` 接 `onPlayerMovedDrawing` + `onFactsChanged` 接角色反应动作。
3. 再做完整 `ActionClip` 关键帧（20 个动作）与 `/api/character-reaction` 接入。

