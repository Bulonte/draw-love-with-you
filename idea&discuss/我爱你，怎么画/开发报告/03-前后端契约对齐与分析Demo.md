# 模块报告 03：前后端契约对齐与分析 Demo

- 日期：2026-12-25
- 负责人：B（Go 服务 / AI 代理）
- 分支：`feat/1-server-health`
- 状态：契约对齐及 Demo 模式完成；Live 上游代理待后续接入

## 本模块内容

- 将冻结版 `docs/前后端契约.md` 纳入仓库。
- `GET /api/health` 调整为契约字段 `mode`、`ai_available`；当前没有 Live 上游，`ai_available` 为 `false`。
- `POST /api/mode` 成功响应调整为只返回 `mode`；非法模式使用 `MODE_NOT_FOUND`。
- API 错误响应增加 `request_id`；错误 Content-Type 统一返回 400 `BAD_REQUEST`。
- 新增 `POST /api/analyze`：限制 JSON 请求体 4 MiB，校验必填字段、阶段、上下文数量、动作白名单；校验 PNG base64、解码体积不超过 2 MiB、宽高不超过 1024。
- Demo 模式按 `phase_id + revision` 选择固定预设，同一输入返回确定性响应，并回传请求/阶段/画作/revision 标识。
- Live 模式当前没有上游端点/供应商协议配置，暂返回契约格式的 `200 + fallback:true`，动作降级为 `LOOK_AT_DRAWING`；不声称已有真实 AI 代理。
- 静态 handler 仅接收 `/` 与 `/assets/*`，并改为单次打开/读取文件。

## 验证

- `go test ./...`：通过
- `go test -race ./...`：通过
- `go vet ./...`：通过
- `go build ./...`：通过
- `git diff --check`：通过

## 未完成项

Live 上游代理、API Key 配置、8 秒超时、最多一次重试、上游结构化 JSON 转译与错误 fallback 需在上游服务协议/供应商参数确定后完成。当前 Live fallback 只保证前端能继续运行，不代表已连接 AI。
