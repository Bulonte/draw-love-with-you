# 角色 AI 绘画阶段与记忆用例

本目录包含三种代表性玩家画作（房子、花束、抽象曲线）和五种绘画阶段（`IDENTITY`、`GIFT_MISUNDERSTANDING`、`CO_CREATION`、`FREE_PAUSE`、`CHARACTER_RECALL`）的可复现测试脚本。计划格式为归一化坐标上的多笔迹 JSON；脚本保存完整输入、成功的原始 AI 计划及耗时，`render-results.mjs` 按画布比例将原图和计划笔迹合成为 PNG 预览。

## 关闭超时后的实测结果

将 `DRAW_LOVE_DRAWING_PLAN_TIMEOUT` 和 `DRAW_LOVE_REQUEST_TIMEOUT` 设为 `off` 并重启 Live API 后，九个阶段/记忆用例全部成功（`9/9`）：

| 用例 | 玩家画作 | 阶段 | 耗时 | 笔画 / 点数 | 预览 |
| --- | --- | --- | ---: | ---: | --- |
| case-01 | 房子与门窗 | IDENTITY | 85,749 ms | 6 / 54 | `case-01-identity.png` |
| case-02 | 房子与门窗 | GIFT_MISUNDERSTANDING | 49,382 ms | 7 / 55 | `case-02-gift_misunderstanding.png` |
| case-03 | 房子与门窗 | CO_CREATION | 58,002 ms | 6 / 68 | `case-03-co_creation.png` |
| case-04 | 房子与门窗 | FREE_PAUSE | 70,953 ms | 6 / 63 | `case-04-free_pause.png` |
| case-05 | 房子与门窗 | CHARACTER_RECALL | 70,622 ms | 5 / 57 | `case-05-character_recall.png` |
| case-06 | 花束礼物 | GIFT_MISUNDERSTANDING | 101,984 ms | 6 / 49 | `case-06-gift_misunderstanding.png` |
| case-07 | 花束礼物 | CHARACTER_RECALL | 92,905 ms | 6 / 51 | `case-07-character_recall.png` |
| case-08 | 抽象曲线与点 | CO_CREATION | 57,963 ms | 7 / 56 | `case-08-co_creation.png` |
| case-09 | 抽象曲线与点 | CHARACTER_RECALL | 54,469 ms | 7 / 64 | `case-09-character_recall.png` |

- 平均耗时：**71,337 ms**（约 71.3 秒）
- 中位数：70,622 ms
- 最短：49,382 ms；最长：101,984 ms
- 全部请求成功；没有本地 fallback 或 HTTP 502 记录

## 效果检查

- 九份计划均为 5–7 笔、49–68 个归一化坐标点，且包含直线段、拐点和多方向变化，不是此前单一的弧形笔迹。
- 笔画集中在玩家画作旁边的小区域，整体宽度约画布的 15%–35%、高度约 7%–26%。其中房子和花束的部分回应偏小且偏扁，视觉上更像小图标或装饰细节，而不是大幅、易辨认的角色画作。
- 抽象曲线用例包含三个短点状笔画（case-08 的 stroke-5/6/7，各 6 点但长度约 0.007），对应原画中的三个点；其余笔画具有明确的折角和轮廓。
- 预览图按计划点坐标直接渲染，能确认笔迹形态和构图范围，但不等同于真实游戏页面的响应式画布与动画截图。

## 测试环境说明

关闭超时仅用于本次测量：服务端通过 `DRAW_LOVE_DRAWING_PLAN_TIMEOUT=off` 关闭绘画计划上下文和上游客户端超时，通过 `DRAW_LOVE_REQUEST_TIMEOUT=off` 关闭 HTTP 读写超时；前端 `DrawingPlanClient` 设为 `timeoutMs: null`，仍保留浏览器取消和页面离开时的中止逻辑。

本轮结果来自受控 `/api/character-drawing-plan` 用例，不重放完整游戏事件历史；不同阶段仅作为输入参数和对应记忆摘要。

## 重跑

确认 Live API 在 `127.0.0.1:51135` 监听，健康检查显示 `mode=live`、`ai_available=true` 后执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\run-cases.ps1
```

成功计划可以用下列命令转成 PNG 预览：

```powershell
node .\render-results.mjs
```

预览由计划点坐标按画布比例渲染；用来查看构图和笔迹形状，不包含真实页面的响应式 UI 与动画截图。
