# OrcaFlutter for Orca ADE

VS Code-grade **Debug Toolbar**, **Agentic Auto Hot Reload / Hot Restart**, and **Widget Diagnostics Bridge** for Flutter developers inside [Orca ADE](https://orca.dev).

## Repository Layout
- `orca-plugin.json` — Orca Manifest v2 (`trusted-worker` + Declarative UI `"ui": "components"`).
- `src/panel.tsx` — Native Orca Declarative UI panel styled like the VS Code debug toolbar: an icon strip where only the actions that can run right now are coloured, plus a compact output/diagnostics list.
- `src/worker.ts` — Trusted worker spawning `flutter run --machine`, watching `lib/` for agent edits, and bridging diagnostics via `terminal.sendText`.
- `src/flutterMachine.ts` — Pure TypeScript JSON-RPC parser, file-change classifier, and diagnostic formatter.
- `demo/` — Tiny Flutter app (iOS/macOS/web runners included) for trying the toolbar end to end; flip **Break the layout** to feed the Diagnostics tab.
- `workbench/` — Optional interactive web preview & plugin ZIP exporter (runs via `npm run dev`).

## Install in Orca
- **From GitHub**: Add this repository URL directly in Orca's plugin installer (Orca reads `orca-plugin.json` at the repo root).
- **From Local Folder**: Clone this repository and select the repository root folder in Orca.

## Local Live Development (No GitHub Push Needed)
Run inside your cloned plugin folder while Orca is open:
```bash
npm install
npm run plugin:dev   # runs `orca plugin dev watch .` (auto hot-reloads plugin & streams logs)
```

## Other Plugin Checks
```bash
npm run plugin:types
npm run plugin:typecheck
npm run plugin:check
npm run plugin:test
npm run plugin:build
```

## Optional: Enable Dart Official MCP Server
Add to your Orca / agent MCP configuration (requires Dart 3.9+):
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
