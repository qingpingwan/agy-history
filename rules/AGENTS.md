# AGY History Manager Rules

When the user asks to browse, inspect, archive, unarchive, delete, or copy/export Antigravity conversation history across projects:

1. Prefer calling `open_history_manager` (from the `agy-history_history` MCP server) when the user wants a visual interface to browse projects, manage archived conversations, configure copy/export settings, or copy transcripts.
2. Before calling `delete_conversation` on behalf of the user in chat, verify the exact conversation title/ID and confirm destructive deletion if there is any ambiguity.
