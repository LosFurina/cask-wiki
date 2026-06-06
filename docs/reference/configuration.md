# 配置参考

`.llm-wiki/config.json` 完整字段说明。

```json
{
  "vault": ".",
  "domain": "general",
  "domains": [
    { "id": "general", "name": "通用", "description": "通用知识库" }
  ],
  "agent": {
    "command": "pi -p"
  },
  "publish": {
    "out": "../site/src/content"
  }
}
```

### vault
类型: string，默认: `"."`

vault 根目录路径，相对于配置文件所在位置。

### domain
类型: string，默认: `"general"`

默认域 ID。向后兼容字段，新配置建议使用 `domains` 数组。

### domains
类型: array

域定义列表。每个域包含：
- `id` — 英文标识，如 `"tech"`
- `name` — 中文名称，如 `"技术学习"`
- `description` — 描述，如 `"编程、架构、工具链"`

由 `llm-wiki init --domains` 或交互式输入自动生成。

### agent.command
类型: string，可选

外部 Agent 的命令。支持内置 shorthand（`"pi -p"` / `"claude"` / `"codex"`）或任意 shell 命令。

不配置时，`llm-wiki ingest` 走 dry-run 模式。

### publish.out
类型: string，可选

Astro 发布输出目录路径。配置后 `llm-wiki publish` 可不加 `--out` 参数直接运行。