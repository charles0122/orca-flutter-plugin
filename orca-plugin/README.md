# OrcaFlutter for Orca ADE

VS Code-grade **Debug Toolbar**, **Agentic Auto Hot Reload / Hot Restart**, and **Widget Diagnostics Bridge** for Flutter developers inside Orca.

## Features
- **Debug Toolbar**: Run/Stop, Hot Reload, Hot Restart, Inspect Widget, Debug Paint, Slow Animations, and Theme Override right inside an Orca panel.
- **Conversational Auto-Sync**: Watches the active Git worktree and automatically chooses `hot-reload`, `hot-restart`, `pub get`, or `build_runner` when an AI agent modifies Dart files.
- **Structured Diagnostics**: Captures `RenderFlex overflow` and runtime exceptions from `flutter run --machine` with one-click **Send to Agent**.

## Local Development & Checks
```bash
orca plugin types
npm run typecheck
orca plugin check .
orca plugin test .
```

## Optional: Enable Dart Official MCP Server
Add to your agent MCP configuration (requires Dart 3.9+):
```json
{
  "mcpServers": {
    "dart": {
      "command": "dart",
      "args": ["mcp-server", "--force-roots-fallback"]
    }
  }
}
```
