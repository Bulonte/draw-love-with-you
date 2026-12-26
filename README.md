# 我爱你，怎么画？ — How Do I Draw "I Love You"?

![Status](https://img.shields.io/badge/status-demo%20ready-green)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Browser-blue)
![Stack](https://img.shields.io/badge/stack-TypeScript%20%2B%20Vite%20%2B%20Go-informational)
![Duration](https://img.shields.io/badge/playtime-5--7%20min-green)

> 如果没有共同的语言，**“我爱你”应该怎么画？**

一款单人、短时长的纸面绘画互动游戏。你和一张纸上的小家伙共用一支笔——它不会说人类的语言，也会误解你的画。你可以补画、接受误解、撤销、保留，或者什么也不做。它记住的不是某个物体的标准名称，而是你们这一局里真实发生过的事。

> **先让玩家和它经历一件值得记住的事，再让它用自己的方式，把那件事讲回来。**

[English summary](#english-summary) · [快速开始](#快速开始) · [开发规范](#开发规范) · [路线图](#路线图)

## 比赛评审材料

- [项目说明与演示建议](docs/评审提交说明.md)
- [生成式 AI 使用记录](docs/AI_USAGE.md)
- [第三方素材登记](docs/THIRD_PARTY_ASSETS.md)
- [Windows 可运行 Demo](artifacts/draw-love-with-you.exe)（从 GitHub 下载请查看仓库 Releases；提交压缩包内附 EXE）

公开源码仓库：<https://github.com/Bulonte/draw-love-with-you/tree/end>

---

## 这是一个什么游戏？

你在一张空白纸上自由绘画。纸上的小家伙会观察、临摹、误解、试用你的画：

- 把你画的**鱼戴成帽子**
- 把**花夹在耳边**
- 把**长线当成道路**
- 看不懂时，把画摆在身边歪着头观察

没有“画对/画错”，没有标准答案，也不需要画出爱心。误解不是失败——你如何回应它（补画、顺着它继续画、保留、撤销、拒绝、沉默），决定了它之后会记住什么。结尾，小家伙会用一种只有这一局发生过的方式，把其中一个细节重新画给你看。

最终画面不是预制素材，而是**这一局真实发生过的笔迹**拼成的。不同玩家，画得再不一样，也能得到截然不同的结尾。

### 体验时长与形式

| 项目 | 内容 |
|---|---|
| 类型 | 单人、短时长、纸面绘画互动、轻叙事体验 |
| 时长 | 5–7 分钟，可重玩（每局回响不同） |
| 输入 | 鼠标 / 触控板 / 触屏绘画（Pointer Events） |
| 平台 | 首版 Windows 本地运行、浏览器显示画面，最终交付单文件 EXE |
| AI 的角色 | 只在有限节点提供画作理解候选；不控制主流程，离线可完整通关 |

### 核心循环

```
观察 → 画或不画 → 小家伙尝试理解 → 玩家回应或不回应 → 小家伙调整 → 记忆留在纸上
```

### 你会经历什么

| 幕 | 内容 | 时长 |
|---|---|---|
| 序幕 | 纸上相遇：小家伙探出头，你落下第一笔 | 约 20 秒 |
| 第一幕 | 认识彼此：邀请你画一个代表自己的形象 | 约 40 秒 |
| 第二幕 | 第一次误解与赠予：它把你的画戴成帽子，你决定补画还是顺着它 | 60–90 秒 |
| 第三幕 | 小家伙的习惯：它画得不满意准备擦掉，你可以留住那张废稿 | 60–90 秒 |
| 第四幕 | 共同创作：双方在同一幅画上轮流加笔 | 约 90 秒 |
| 第五幕 | 主动回调：它重新画出这一局发生过的某个细节 | 约 60 秒 |
| 第六幕 | 用学到的方式回应你：保留、误解、留白……它选择一种 | 60–90 秒 |
| 终幕 | 如果没有共同的语言，“我爱你”应该怎么画？ | 40–60 秒 |

---

## 为什么做这个游戏？

很多带 AI 的互动作品，是“你输入一句话，AI 返回一段文本”；或“画一个指定物体，系统判对错”。这种体验里，玩家看不出自己的行为和结果有什么关系。

本项目把重点从“AI 能不能识别”转向：

1. 玩家先做了一件具体的事；
2. 角色形成一种理解（可以是错的）并采取行动；
3. 玩家决定纠正、接受、补充或不回应；
4. 角色在稍后用另一个玩家能认出的细节回应这段经历。

AI 在这里不是替代设计，而是让有限的角色动作能对不同玩家的自由画作做出局部、可控的回应。

四条不可动摇的设计原则：

- **允许误解，但误解必须能继续**——识别错误是玩法材料，不是错误状态；
- **只记事实，不替玩家解释动机**——系统记录“补画/保留/撤销”，不判定“玩家善良/喜欢它”；
- **角色有自己的意愿**——它可以疑惑、拒绝、放下；拒绝不惩罚玩家；
- **结尾不替玩家表白**——不把“我也爱你”设为通关条件，沉默也可以成立。

---

## 技术方案

```
Windows 启动程序 (Go)
  ├── 启动本地 HTTP 服务 (127.0.0.1)
  ├── 托管前端静态资源 / 内嵌单 EXE (go:embed)
  ├── 代理多模态模型请求、校验响应
  └── 离线 fallback
        ↓
浏览器页面
  ├── 游戏状态机（程序控制，不交给 AI）
  ├── Canvas 画布（分层笔迹、可撤销/移动/导出）
  ├── 角色动作（白名单）
  ├── 事件记录 + 互动记忆选择（证据链回调）
  └── PNG / JSON 导出
```

| 层 | 选型 | 说明 |
|---|---|---|
| 前端 | TypeScript + Vite | 类型安全，适合状态机与数据结构 |
| 画布 | HTML Canvas 2D | 原生分层、回放、截图、PNG 导出 |
| 输入 | Pointer Events | 统一鼠标、触控板、触屏 |
| 本地服务 | Go 标准库 | 托管、端口选择、单文件打包 |
| AI | 多模态模型（图片 + 结构化 JSON） | 只负责候选理解；校验后才执行 |

关键机制（细节见完整方案 §7–§12）：

- **笔迹即数据**：每一笔保存为归一化坐标 `[0,1]` 的点阵 + 时间戳，可逐笔回放，不是一张扁平位图；
- **事件与记忆证据链**：每个有意义的动作记一条 Event；形成前后关系的互动生成 Memory，后续回调只选用有完整证据事件的记忆；
- **revision 竞态校验**：发请求时记录 `drawing_id + revision + phase_id`，玩家补画后 revision 递增，晚到响应自动作废，不执行错误动作；
- **动作白名单**：模型只能从 19 个预设动作中选择（如 `TRY_USE_DRAWING`、`TILT_HEAD`、`SIT_WITH_PLAYER`），永不执行任意代码；
- **双模式**：`Live AI` 真实调用模型；`Deterministic Demo` 用确定性预设响应，离线与现场演示均可完整通关。

### 两种演示模式

| 模式 | 说明 |
|---|---|
| Live AI | 调用已配置的多模态模型，获得对画面的候选理解 |
| Deterministic Demo | 离线预设响应，保证断网时也能完整展示全流程（演示模式下 UI 会明确标注） |

---

## 快速开始

项目包含可构建的 Vite 前端、Go 本地 API 和 OpenAI 兼容的多模态代理。游戏流程由本地状态机控制；Live AI 只返回画作候选和白名单动作建议，服务端与前端都会校验响应身份和字段，失败时回退到本地动作。

### 环境要求

- Node.js 20 或更新版本
- Go（版本见 `go.mod`）
- Windows 10/11（首版）

### 配置 Live AI

将 `.env.example` 复制为 `.env.local`，设置 `DRAW_LOVE_MODE=live`，并填写完整 Chat Completions 地址、模型名和本地 API Key。`.env.local` 已被 Git 忽略。DeepSeek `deepseek-flash` 的文本和图片请求已验证可用。

### 本地开发

先在项目根目录启动 Go API。Live 模式需要在启动 Go 前导入 `.env.local`：

```powershell
Get-Content .env.local | ForEach-Object {
  if ($_ -match '^\\s*([^#=\\s]+)\\s*=\\s*(.*)$') {
    [Environment]::SetEnvironmentVariable($matches[1], $matches[2].Trim().Trim('"').Trim("'"), 'Process')
  }
}
go run ./cmd/launcher
```

Go 会打印一个本地地址，例如 `http://127.0.0.1:57417`。另开终端启动 Vite；把 API 地址端口传给 `DRAW_LOVE_API_TARGET`（若 Go 打印的端口不是示例值）：

```powershell
cd web
npm ci
$env:DRAW_LOVE_API_TARGET = 'http://127.0.0.1:57417'
npm run dev
```

浏览器打开 Vite 输出的地址。`/api/*` 会转发到 Go 服务。

### 构建与测试

```powershell
cd web
npm run build
npm test
cd ..
go test ./...
```

### Go API 本地运行（Demo）

```powershell
cd draw-love-with-you
go run ./cmd/launcher
```

Go 默认使用确定性 Demo 响应。可用接口为 `GET /api/health`、`POST /api/mode`、`POST /api/analyze`。

### 打包为单文件 EXE

```powershell
# 当前脚本拒绝缺失/空白/占位 index.html 或缺少 Vite JS 资源的产物。
# 前端工程完成并生成 web/dist 后，在 Windows PowerShell 运行：
.\scripts\build-windows.ps1
```

双击 EXE 后会自动选择可用端口、启动本地服务并在浏览器打开游戏页。正式演示包请优先验证 `Deterministic Demo` 模式可完整通关。

### 涉及的本地接口（`/api/*`）

```text
GET  /            返回前端入口
GET  /assets/*    静态资源
GET  /api/health  服务与模型代理状态（含当前模式）
POST /api/analyze 代理画作理解请求（响应经字段、阶段、revision、白名单校验后才生效）
POST /api/mode    切换 live / demo 模式
```

API Key 仅通过环境变量或本地未提交配置提供，禁止写入前端、Git 仓库或截图日志。

---

## 项目结构

```text
.
├── cmd/launcher/        # Go 入口：启服、选端口、打开浏览器
├── server/              # Go 服务层：静态托管、AI 代理、fallback、配置
├── web/
│   ├── index.html
│   ├── src/
│   │   ├── main.ts            # 入口装配
│   │   ├── game/              # 状态机与主流程
│   │   ├── canvas/            # 画布、笔迹存储、渲染、导出
│   │   ├── character/         # 角色控制器、动作执行、动画状态
│   │   ├── memory/            # 事件记录、记忆构建与选择
│   │   ├── ai/                # AI 客户端、响应校验、降级策略
│   │   ├── audio/
│   │   └── debug/             # 开发调试面板（正式包剥离）
│   └── styles/
├── assets/              # 美术 / 音频资产（character/ paper/ audio/）
├── docs/                # 全部文档（方案、开发规范、ADR、试玩报告）
│   ├── 我爱你，怎么画？——完整项目方案.md
│   ├── 《我爱你，怎么画？》开发规范.md
│   ├── adr/             # 架构决策记录
│   └── reports/         # 测试与试玩报告
├── tests/fixtures/      # 测试夹具（确定性画例 / AI 响应样例）
└── README.md
```

完整设计说明见 [`docs/我爱你，怎么画？——完整项目方案.md`](docs/我爱你，怎么画？——完整项目方案.md)；团队协作标准见[开发规范](#开发规范)。

---

## 开发规范

本项目按大厂标准协作，核心约束（详见 [`docs/《我爱你，怎么画？》开发规范.md`](docs/《我爱你，怎么画？》开发规范.md)）：

- **分支**：Trunk-Based，短分支经 PR + Squash Merge 合入 `main`，禁止直推；
- **类型**：TypeScript `strict`，禁止 `any`/`@ts-ignore` 绕过；外部输入一律 `unknown` 后校验收窄；
- **契约**：Event / Stroke / Drawing / Memory 字段结构是唯一事实来源，新增字段只加不删，变更须评审；
- **状态机**：阶段只能按合法路径推进，子阶段仅提交 `PhaseComplete`，**AI 不能推进主流程**；
- **安全**：服务只监听 `127.0.0.1`；密钥仅存环境变量；调试面板正式包剥离；
- **测试**：缺陷修复必须附回归用例；发布前必须过“离线全流程”清单（空白画、乱线、重复画、补画竞态、弱网/超时/JSON 错误等）。

参与开发前请从 `.github/pull_request_template.md` 的自检清单开始，提交时逐项核对。

---

## 路线图

- [ ] **最小垂直切片**：玩家画 → 小家伙误解 → 玩家补画/接受 → 小家伙调整行为；Canvas 分层、撤销、JSON 记录、假模型响应跑通
- [ ] **完整流程**：全部阶段（序幕→终幕）、共同创作、记忆回调、结尾构图与 PNG 导出
- [ ] **接入真实模型**：超时、错误格式、晚到响应、离线 fallback 全部验证
- [ ] **试玩打磨**：空白/乱线/复杂画/拒绝/沉默 等异常路径；双击启动的演示 EXE

---

## English summary

**How Do I Draw "I Love You"?** is a 5–7 minute, single-player paper-drawing game. You share a sheet of paper with a small, wordless creature. You draw freely; it tries to understand — and often misunderstands, wearing your fish as a hat or treating a long line as a road. You may correct it, play along, keep, undo, or say nothing. The game remembers what actually happened in *your* run, and near the end the creature re-draws one real detail from your shared history. There is no correct drawing and no required reply. What you made together is the ending.

Built with TypeScript + Vite + Canvas 2D on the front end and a local Go server (single Windows `.exe` via `go:embed`). AI, when present, only suggests interpretations from a fixed action whitelist — it never drives the story. Offline deterministic mode can complete the full game.

---

## 许可

许可证待定（正式开源前请在本节明确填写，并与仓库可见性保持一致）。在确定之前，请勿将本仓库代码用于商业分发。
