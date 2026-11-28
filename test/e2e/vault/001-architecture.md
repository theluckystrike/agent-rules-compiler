---
agent_rule: true
rule_priority: 10
project: core
---
# Architecture Guidelines

- Keep pure TypeScript logic separate from Obsidian runtime UI modules.
- Write vault updates atomically with `vault.process` and preserve existing CRLF or LF line endings.
- Avoid global state or default hotkeys that conflict with user bindings.
