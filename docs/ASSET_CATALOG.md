# 素材入库与协同开发说明

> 本文是项目素材的统一入口，供角色、画布、音效、流程和发布协作者使用。
> 素材文件放在 `assets/`；运行时只使用仓库内的运行版本，不直接引用项目外的母版文件。

## 1. 当前入库状态

| 类别 | 目录 | 当前状态 | 是否已接入代码 |
| --- | --- | --- | --- |
| 角色部件 | `assets/character/` | 已入库 | 已接入角色视觉层；PNG 按共同坐标系绘制 |
| 角色姿势 | `assets/character/pose-*.png` | 已入库 | 作为姿势参考/备用素材，未直接贴图播放 |
| 铅笔道具 | `assets/character/pencil-*.png` | 已入库 | 已接入角色绘画状态的道具层 |
| 纸面环境 | `assets/paper/` | 已入库 | 暖米白背景已接入 Canvas 纸张层，按比例裁切铺满 |
| 音效运行版本 | `assets/audio/*.ogg` | 已入库 | 已接入音效播放器及绘画/角色动作触发点 |
| 音效 WAV 母版 | 项目外 `声音素材/source/` | 已保留 | 不入库、不参与打包 |
| 使用说明 | `docs/` | 已入库 | 文档资源 |

素材已经通过远端素材提交合并到 `main`。本文件描述资源用途和接入边界，不改变阶段流程或共享契约。AI 生成和许可披露见 `docs/AI_USAGE.md` 与 `docs/THIRD_PARTY_ASSETS.md`。

## 2. 目录约定

```text
assets/
├── character/       # 角色部件、姿势参考、铅笔道具（原始运行资源）
├── paper/           # 纸张背景、纸纹、笔触参考、橡皮擦（原始运行资源）
└── audio/           # 运行时 OGG 音效源文件

web/public/assets/
├── character/       # Vite 公共目录中的角色 PNG 运行副本
├── 01-paper-warm.png # Vite 公共目录中的暖米白纸张运行副本
└── audio/           # Vite 公共目录中的 OGG 运行副本

docs/
├── ASSET_CATALOG.md          # 本文，素材统一目录
├── AUDIO_ASSET_USAGE.md      # 音效播放和技术说明
├── AI_USAGE.md               # AI 生成记录
└── THIRD_PARTY_ASSETS.md     # 第三方素材与许可登记
```

## 3. 角色素材

### 3.1 可拆分部件

所有角色部件采用共同的 `1312 × 1199` 坐标画布，适合在 Canvas 角色图层中按锚点组合。PNG 是透明运行/预览资源，SVG 是从部件线稿提取的路径资源，用于需要逐笔描绘的视觉演出。

| 文件 | 类型 | 用途 | 接入备注 |
| --- | --- | --- | --- |
| `01_head_outline.png` | PNG | 头部外轮廓 | 独立眼睛图层；不要重复绘制头图中的眼睛 |
| `01_head_outline.svg` | SVG | 头部中心线路径 | 可用于逐笔绘制 |
| `02_eye_left.png` / `.svg` | PNG/SVG | 左眼 | 眨眼、视线偏移 |
| `03_eye_right.png` / `.svg` | PNG/SVG | 右眼 | 眨眼、视线偏移 |
| `04_torso.png` / `.svg` | PNG/SVG | 躯干 | 呼吸、身体倾斜 |
| `05_left_arm.png` / `.svg` | PNG/SVG | 左臂 | 指向、邀请、绘画 |
| `06_right_arm.png` / `.svg` | PNG/SVG | 右臂 | 递笔、绘画、推画 |
| `07_left_leg.png` / `.svg` | PNG/SVG | 左腿 | 移动、坐下 |
| `08_right_leg.png` / `.svg` | PNG/SVG | 右腿 | 移动、坐下 |

### 3.2 姿势参考图

| 文件 | 场景 | 接入建议 |
| --- | --- | --- |
| `pose-point-self.png` | 指向自己 | 用于 IDENTITY 邀请演出参考 |
| `pose-point-blank.png` | 指向空白位置 | 用于邀请玩家绘画 |
| `pose-observe.png` | 凑近观察 | 用于观察玩家画作 |
| `pose-offer-pencil.png` | 推笔邀请 | 用于赠予和共创邀请 |
| `pose-sit-wait.png` | 坐下等待 | 用于沉默、陪伴和开放停顿 |

姿势图是完整演出参考，不应替代可组合角色部件。优先使用部件动画，只有部件动画无法满足表现时才使用姿势图。

### 3.3 铅笔道具

| 文件 | 用途 |
| --- | --- |
| `pencil-up.png` | 竖向持笔或放置 |
| `pencil-left.png` | 横向递笔或放置 |
| `pencil-left-variant.png` | 横向备用变体 |

## 4. 纸面素材

| 文件 | 类型 | 用途 | 状态 |
| --- | --- | --- | --- |
| `01-paper-warm.png` | 背景 | 正式暖米白纸张方案 | 已确认；当前未接入运行渲染 |
| `02-paper-clean.png` | 背景 | 浅暖白备选方案 | 保留参考，不作为正式默认 |
| `03-paper-grain.png` | 参考纹理 | 纸张颗粒参考 | 当前图像不是已验收的无缝平铺纹理 |
| `04-pencil-strokes.png` | 参考图 | 玩家/角色笔触风格参考 | 不作为运行时固定笔迹 |
| `05-eraser.png` | 透明 PNG | 橡皮擦道具 | 等擦除动作接入 |

纸张背景通过 `CanvasRenderer` 离屏纸张层绘制，不与玩家/角色笔迹混在同一数据层。运行文件放在 `web/public/assets/01-paper-warm.png`，从 `assets/paper/01-paper-warm.png` 复制；后续更新源文件时需同步更新运行副本。导出 PNG 应包含纸张和实际笔迹，不包含 UI、调试信息或本机路径。

## 5. 音效素材

运行时音效统一使用 `assets/audio/*.ogg`。WAV 母版保留在项目外的 `C:\Users\ASUS\Desktop\素材\声音素材\source\`，不参与前端打包。

| 文件 | 时长 | 使用时机 | 播放规则 |
| --- | ---: | --- | --- |
| `pencil-draw-loop.ogg` | 4.00 s | 玩家持续绘画 | 只允许一个实例循环；开始绘画启动，抬笔或中断停止 |
| `pencil-tap.ogg` | 0.20 s | 笔尖落纸 | 单次播放 |
| `pencil-lift.ogg` | 0.24 s | 停笔抬笔 | 单次播放 |
| `pencil-place.ogg` | 0.48 s | 铅笔放下/递出 | 角色动作开始时单次播放 |
| `eraser-rub.ogg` | 0.80 s | 橡皮擦除 | 擦除动作开始时播放 |
| `paper-rustle.ogg` | 0.80 s | 纸面轻微整理 | 限制重复触发 |
| `paper-slide.ogg` | 0.60 s | 画作被推移 | 推动画作时单次播放 |
| `soft-step.ogg` | 0.20 s | 小家伙明显移动 | 只在移动动作节点播放，不按帧播放 |

音效必须绑定真实输入或动作事实，不绑定阶段按钮点击。播放失败不能阻塞绘画、角色动作或阶段推进。

详细参数和接入规则见 `docs/AUDIO_ASSET_USAGE.md`。运行副本位于 `web/public/assets/audio/`，更新 `assets/audio/` 源文件后需要同步复制，避免开发运行版本落后于素材仓库。

## 6. 共享模块接入边界

### 素材侧可以独立修改

- `assets/character/`
- `assets/paper/`
- `assets/audio/`
- `docs/ASSET_CATALOG.md`
- `docs/AUDIO_ASSET_USAGE.md`
- `docs/AI_USAGE.md`
- `docs/THIRD_PARTY_ASSETS.md`

### 接入前需要和流程负责人协调

以下文件可能同时被流程开发修改，素材协作者不要直接并行改动：

- `web/src/main.ts`
- `web/src/audio/`
- `web/src/game/`
- `web/src/character/CharacterController.ts`
- `web/src/shared/contracts.ts`
- `web/src/canvas/`

角色素材接入建议通过独立的视觉模块和公开接口完成。素材加载模块只负责加载、绘制和姿态参数，不负责阶段推进、AI 判断、事件写入或记忆选择。

## 7. 命名与格式规则

- 文件名使用小写 kebab-case；角色部件保留已有的编号前缀。
- 运行音频使用 OGG；WAV 只作为项目外母版保存。
- PNG 用于透明图层或参考图；SVG 用于真实路径和逐笔绘制资源。
- 坐标和笔迹数据由代码按项目契约保存为归一化坐标，素材文件不携带业务 ID。
- 不要覆盖原始母版；任何裁剪、去底、转码都生成新的处理文件。
- 新增素材必须同步填写来源、生成工具、许可证和处理记录。

## 8. 交付前验收清单

- [x] 角色部件 PNG 与 SVG 已入库
- [x] 角色姿势和铅笔道具已入库
- [x] 暖米白纸张方案已确认
- [x] 透明橡皮擦已入库
- [x] 8 个 OGG 音效已生成并人工试听确认
- [x] WAV 母版已保留
- [x] 音效和素材说明文档已建立
- [ ] 角色部件在实际 Canvas 尺寸下完成视觉验收
- [x] 纸张背景接入正式渲染层
- [ ] 音效实机混音验收
- [x] 记录网页版豆包“自动”模型设置及其无法确定固定版本的限制
- [ ] 生成 Windows 发布包并完成最终素材检查

## 9. 协同开发流程

1. 素材变更先更新本文件和对应专门说明。
2. 素材提交只包含 `assets/` 和 `docs/` 相关文件，不混入阶段逻辑。
3. 代码接入前，先与流程负责人确认公开接口和触发事件。
4. 音效、角色视觉和纸张渲染接入完成后，分别做独立验收，再做完整流程试玩。
5. 任何涉及共享契约、动作白名单、阶段状态机或事件字段的变更，必须先按项目规范走 RFC/ADR。
