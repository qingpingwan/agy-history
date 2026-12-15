---
name: history-manager
description: >-
  Open and operate the AGY History Manager UI and tools to browse Antigravity
  conversations across projects (including archived sessions), archive,
  unarchive, rename, delete conversations, and copy or export full conversation
  transcripts with customizable settings for other AI agents.
---

# AGY History Manager

Use the `agy-history` MCP server (`agy-history_history`) to manage local Antigravity conversation history visually or programmatically.

## Tools

- `open_history_manager`: Opens the interactive **AGY History Manager** UI (available in the side pane, full-page global sidebar, or inline in chat). Call this whenever the user wants to browse, manage, archive, delete, or copy/export conversation histories visually.
- `list_conversations`: Lists conversations across all projects (including archived ones when `includeArchived: true`), enriched with project names and transcript availability.
- `archive_conversation`: Archive or unarchive a conversation by ID.
- `delete_conversation`: Permanently delete a conversation by ID. Always confirm with the user before deleting unless they explicitly named the conversation(s) to delete.
- `export_conversation`: Format a conversation transcript according to saved (or overridden) export settings — optionally copying to clipboard and/or saving to a file.
- `get_export_settings` / `update_export_settings`: Read or update persistent export & copy preferences (output mode, save directory, file format, include tool calls/results, include thinking, default prefix prompt).
