# Agent 配置

## 配置方式

编辑 `.llm-wiki/config.json`：

```json
{
  "agent": {
    "command": "pi -p"
  }
}
```

## 内置 shorthand

| 配置值 | 实际执行 | 说明 |
|--------|---------|------|
| `"pi -p"` | `pi -p` | shell 模式，pi 从 stdin 读 prompt |
| `"claude"` | `claude --print` | Claude Code print 模式 |
| `"codex"` | `codex --ask-for-approval never --sandbox workspace-write exec -` | Codex sandbox 模式 |

## 自定义命令

任何非内置的字符串会走 shell 模式执行，从 stdin 接收 prompt。例如：

```json
{ "agent": { "command": "my-agent --flag" } }
```

要求：非交互式命令，能从 stdin 读取 prompt。

## 无 Agent 模式（Dry-run）

不配置 `agent.command` 时，`llm-wiki ingest` 打印 prompt 并退出。用户可手动复制到任意 Agent 执行。

## 在 vault 下直接使用 Agent

无论是否配置了 agent.command，都可以 cd 到 vault 目录后直接运行 Agent：

```bash
cd my-wiki
pi "帮我看看最近 ingest 了什么"
```

pi 会自动加载 AGENT.md / AGENT-schema.md / AGENT-workflows.md 等规则文件。