<!-- 标题格式：<type>(<scope>): <subject>，如 feat(canvas): add stroke smoothing -->

## 变更目的
关联工单：<!-- 如 #102 -->
- [ ] 新功能 feat / [ ] 修复 fix / [ ] 重构 refactor / [ ] 文档/配置 docs·chore

## 变更范围（模块）
<!-- canvas / character / memory / ai / server / audio / ui ；禁止跨模块顺带改无关文件 -->

## 自检清单（合并门禁，逐项打勾）
- [ ] 分支命名合规，PR 规模 ≤400 行（或已说明拆分计划）
- [ ] lint / typecheck / go vet 通过；相关单元/集成测试通过
- [ ] 无 `any`/`@ts-ignore`/密钥/`console.log` 残留；阈值与超时走配置无硬编码
- [ ] 若改契约(§6/§7)/状态机(§8)/AI 边界(§9)：已附 RFC/ADR 且测试夹具同步更新，CODEOWNER 已批准
- [ ] 缺陷修复附回归用例；AI 场景用假模型/确定性夹具（不直调真实模型）
- [ ] 文档已同步（README/CHANGELOG/模块注释）
- [ ] Release 相关：未经 debug 面板残留、正式画面无调试 UI（如涉导出/打包请注明验证方式）

## 风险与回滚
<!-- 影响面：数据契约/存档兼容/竞态/离线通关；回滚方式：revert 本 PR 或回滚tag -->

## 验证记录
<!-- 粘贴测试命令与结果摘要：如 npm test、go test ./...、离线全流程冒烟截图/日志要点 -->
