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
npm run plugin:dev   # drops FVM SDK symlinks, then `orca plugin dev watch .`
```
Orca rejects any symlink inside a plugin folder. `fvm use` and `fvm flutter` in `demo/` recreate `demo/.fvm/flutter_sdk`; run Flutter from `PATH` instead, or the next reload fails with `symlink not allowed in plugin content`.

## Other Plugin Checks
```bash
npm run plugin:types
npm run plugin:typecheck
npm run plugin:check
npm run plugin:test
npm run plugin:build
```

## Dart MCP Server
Installing and approving this plugin registers the official Dart MCP server on that Orca host. It shows up under **Settings → MCP servers → From plugins** as `dart` (`dart mcp-server --force-roots-fallback`). This needs Orca `>=1.4.276` and Dart SDK 3.9+ on the host. After install, turn the server on for the agents and workspaces that should call `hot_reload` and `hot_restart`. Disabling or uninstalling the plugin removes it.
