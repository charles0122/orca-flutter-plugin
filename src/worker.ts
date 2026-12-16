import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  buildFlutterRunArgs,
  buildRestartCommand,
  buildServiceExtensionCommand,
  classifyFileChange,
  classifyFlutterLog,
  formatAgentFixPrompt,
  formatTargetLabel,
  hasDartMainFunction,
  isFlutterPubspec,
  parseDevicesJson,
  parseMachineLine,
  sortFlutterTargets,
  type FlutterDeviceOption,
  type FlutterLogEntry,
  type FlutterSessionState,
  type FlutterTargetOption,
} from './flutterMachine';

interface OrcaWorkspaceContext {
  workspaceId?: string;
  branch?: string;
  displayName?: string;
  terminals?: Array<{ id: string; title?: string }>;
}

interface OrcaWorkspaceListResponse {
  workspaces?: Array<{
    id: string;
    path: string;
    branch: string | null;
  }>;
}

interface OrcaWorkerContext {
  host: {
    call: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  };
  panels: {
    handle: (action: string, handler: (payload?: Record<string, unknown>) => Promise<unknown> | unknown) => void;
    post?: (event: string, payload?: unknown) => void;
  };
}

let activeProcess: ChildProcessWithoutNullStreams | null = null;
let fsWatcher: fs.FSWatcher | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let rpcSeq = 1;

const session: FlutterSessionState = {
  status: 'idle',
  appId: null,
  deviceId: 'auto',
  targetId: '.::lib/main.dart',
  projectDir: '.',
  targetFile: 'lib/main.dart',
  wsUri: null,
  worktreeBranch: 'main',
  debugPaint: false,
  inspectMode: false,
  slowAnimations: false,
  perfOverlay: false,
  darkModeOverride: false,
  textScale: 1.0,
  lastReloadMs: null,
};

let logs: FlutterLogEntry[] = [];
let devices: FlutterDeviceOption[] = [];
let targets: FlutterTargetOption[] = [];

function toJsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function broadcastState(orca: OrcaWorkerContext) {
  try {
    orca.panels.post?.('flutter.state', toJsonSafe({ session, logs, devices, targets }));
  } catch {
    // Ignore when no panel listener is attached yet
  }
}

function pushLog(entry: FlutterLogEntry) {
  logs = [entry, ...logs].slice(0, 120);
}

function sendRpc(methodPayload: Record<string, unknown>) {
  if (!activeProcess || activeProcess.killed) return false;
  activeProcess.stdin.write(`${JSON.stringify([methodPayload])}\n`);
  return true;
}

async function resolveWorkspacePath(
  orca: OrcaWorkerContext
): Promise<{ root: string; branch: string; terminalId?: string }> {
  const rawCtx = (await orca.host.call('workspace.readContext')) as OrcaWorkspaceContext | null;
  const branch = rawCtx?.branch || 'main';
  const terminalId = rawCtx?.terminals?.[0]?.id;
  let root = process.cwd();

  if (rawCtx?.workspaceId) {
    try {
      const listRes = (await orca.host.call('workspace.list')) as OrcaWorkspaceListResponse;
      const matched = listRes?.workspaces?.find((w) => w.id === rawCtx.workspaceId);
      if (matched?.path) {
        root = matched.path;
      }
    } catch {
      // Fallback to cwd if workspace.list is unavailable
    }
  }

  return { root, branch, terminalId };
}

const IGNORED_WORKSPACE_DIRS = new Set([
  'node_modules',
  '.git',
  '.dart_tool',
  'build',
  'ios',
  'android',
  'macos',
  'linux',
  'windows',
  'web',
  '.symlinks',
  '.fvm',
  '.orca',
  'dist',
]);

function collectDartEntrypoints(projectAbsDir: string, projectDirRel: string): FlutterTargetOption[] {
  const libDir = path.join(projectAbsDir, 'lib');
  if (!fs.existsSync(libDir)) return [];

  const found: FlutterTargetOption[] = [];
  const walkLib = (dir: string, depth: number) => {
    if (depth > 3) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkLib(fullPath, depth + 1);
      } else if (
        entry.isFile() &&
        entry.name.endsWith('.dart') &&
        !entry.name.endsWith('.g.dart') &&
        !entry.name.endsWith('.freezed.dart')
      ) {
        let isEntry = entry.name === 'main.dart' || /^main_[a-z0-9_]+\.dart$/i.test(entry.name);
        if (!isEntry) {
          try {
            const source = fs.readFileSync(fullPath, 'utf8');
            isEntry = hasDartMainFunction(source);
          } catch {
            isEntry = false;
          }
        }
        if (isEntry) {
          const targetFile = path.relative(projectAbsDir, fullPath).replace(/\\/g, '/');
          found.push({
            id: `${projectDirRel}::${targetFile}`,
            projectDir: projectDirRel,
            targetFile,
            label: formatTargetLabel(projectDirRel, targetFile),
          });
        }
      }
    }
  };

  walkLib(libDir, 0);
  return found;
}

function discoverFlutterTargets(workspaceRoot: string): FlutterTargetOption[] {
  const flutterDirs: string[] = [];

  const walkWorkspace = (dir: string, depth: number) => {
    if (depth > 4) return;
    const pubspecPath = path.join(dir, 'pubspec.yaml');
    if (fs.existsSync(pubspecPath)) {
      try {
        const pubspecContent = fs.readFileSync(pubspecPath, 'utf8');
        if (isFlutterPubspec(pubspecContent)) {
          flutterDirs.push(dir);
        }
      } catch {
        // Ignore unreadable pubspec.yaml
      }
    }

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') || IGNORED_WORKSPACE_DIRS.has(entry.name)) continue;
      walkWorkspace(path.join(dir, entry.name), depth + 1);
    }
  };

  walkWorkspace(workspaceRoot, 0);

  const discovered: FlutterTargetOption[] = [];
  for (const projectAbsDir of flutterDirs) {
    const relDir = path.relative(workspaceRoot, projectAbsDir).replace(/\\/g, '/') || '.';
    const entries = collectDartEntrypoints(projectAbsDir, relDir);
    if (entries.length > 0) {
      discovered.push(...entries);
    } else {
      discovered.push({
        id: `${relDir}::lib/main.dart`,
        projectDir: relDir,
        targetFile: 'lib/main.dart',
        label: formatTargetLabel(relDir, 'lib/main.dart'),
      });
    }
  }

  return sortFlutterTargets(discovered);
}

function syncSelectedTarget(discovered: FlutterTargetOption[], requestedId?: unknown) {
  targets = discovered;
  if (discovered.length === 0) return null;
  const preferredId = typeof requestedId === 'string' && requestedId ? requestedId : session.targetId;
  const matched = discovered.find((t) => t.id === preferredId) ?? discovered[0];
  session.targetId = matched.id;
  session.projectDir = matched.projectDir;
  session.targetFile = matched.targetFile;
  return matched;
}

function listFlutterDevices(cwd: string): Promise<FlutterDeviceOption[]> {
  return new Promise((resolve) => {
    execFile('flutter', ['devices', '--machine'], { cwd, timeout: 8000 }, (err, stdout) => {
      if (err || !stdout) {
        resolve([]);
        return;
      }
      resolve(parseDevicesJson(stdout));
    });
  });
}

function startWatch(worktreeRoot: string) {
  fsWatcher?.close();
  const libDir = path.join(worktreeRoot, 'lib');
  if (!fs.existsSync(libDir)) return;

  fsWatcher = fs.watch(libDir, { recursive: true }, (_eventType, filename) => {
    if (!filename || session.status !== 'running' || !session.appId) return;
    const fullPath = path.join(libDir, filename.toString());

    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      let content: string | undefined;
      try {
        content = fs.readFileSync(fullPath, 'utf8');
      } catch {
        content = undefined;
      }

      const action = classifyFileChange(fullPath, content);
      if (action === 'hot-reload' && session.appId) {
        sendRpc(buildRestartCommand(rpcSeq++, session.appId, false, 'agent-file-watch'));
      } else if (action === 'hot-restart' && session.appId) {
        sendRpc(buildRestartCommand(rpcSeq++, session.appId, true, 'structural-change'));
      }
    }, 400);
  });
}

export default function activate(orca: OrcaWorkerContext) {
  orca.panels.handle('flutter.getState', async () => {
    try {
      const { root, branch } = await resolveWorkspacePath(orca);
      session.worktreeBranch = branch;
      const selected = syncSelectedTarget(discoverFlutterTargets(root));
      const probeDir = selected ? path.resolve(root, selected.projectDir) : root;
      const detected = await listFlutterDevices(probeDir);
      if (detected.length > 0) devices = detected;
    } catch {
      // Ignore context lookup errors when no workspace is focused
    }
    return toJsonSafe({ session, logs, devices, targets });
  });

  orca.panels.handle('flutter.selectTarget', async (payload) => {
    try {
      const { root } = await resolveWorkspacePath(orca);
      syncSelectedTarget(discoverFlutterTargets(root), payload?.targetId);
    } catch {
      // Ignore lookup errors
    }
    return toJsonSafe({ session, logs, devices, targets });
  });

  orca.panels.handle('flutter.run', async (payload) => {
    if (activeProcess) {
      activeProcess.kill('SIGTERM');
      activeProcess = null;
    }

    const { root, branch } = await resolveWorkspacePath(orca);
    const deviceId = typeof payload?.deviceId === 'string' && payload.deviceId ? payload.deviceId : session.deviceId;
    const selected = syncSelectedTarget(discoverFlutterTargets(root), payload?.targetId);
    const projectDir = selected?.projectDir || session.projectDir || '.';
    const targetFile = selected?.targetFile || session.targetFile || 'lib/main.dart';
    const projectAbsDir = path.resolve(root, projectDir);

    session.deviceId = deviceId;
    session.worktreeBranch = branch;
    session.appId = null;

    if (!fs.existsSync(path.join(projectAbsDir, 'pubspec.yaml'))) {
      session.status = 'error';
      pushLog(
        classifyFlutterLog(
          `Error: No pubspec.yaml found under "${projectAbsDir}". Open a Flutter project or choose a nested Run Entry.`,
          new Date().toLocaleTimeString('en-US', { hour12: false }),
          `no-pubspec-${Date.now()}`
        )
      );
      broadcastState(orca);
      return toJsonSafe({ ok: false, branch, deviceId, session, logs, devices, targets });
    }

    session.status = 'starting';
    const runArgs = buildFlutterRunArgs(deviceId, targetFile);
    const proc = spawn('flutter', runArgs, {
      cwd: projectAbsDir,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    activeProcess = proc;
    startWatch(projectAbsDir);

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      const events = parseMachineLine(line);
      let changed = false;
      for (const evt of events) {
        if (evt.event === 'app.start' && evt.params?.appId) {
          session.appId = String(evt.params.appId);
          changed = true;
        } else if (evt.event === 'app.debugPort' && evt.params?.wsUri) {
          session.wsUri = String(evt.params.wsUri);
          changed = true;
        } else if (evt.event === 'app.started') {
          session.status = 'running';
          changed = true;
        } else if (evt.event === 'app.log' && typeof evt.params?.log === 'string') {
          pushLog(
            classifyFlutterLog(
              evt.params.log,
              new Date().toLocaleTimeString('en-US', { hour12: false }),
              `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
            )
          );
          changed = true;
        } else if (evt.event === 'app.stop') {
          session.status = 'idle';
          session.appId = null;
          changed = true;
        }
      }
      if (changed) broadcastState(orca);
    });

    const errRl = readline.createInterface({ input: proc.stderr });
    errRl.on('line', (line) => {
      if (!line.trim()) return;
      pushLog(
        classifyFlutterLog(
          line,
          new Date().toLocaleTimeString('en-US', { hour12: false }),
          `err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        )
      );
      broadcastState(orca);
    });

    proc.on('error', (err) => {
      session.status = 'error';
      session.appId = null;
      activeProcess = null;
      pushLog(
        classifyFlutterLog(
          `Error: Failed to spawn flutter CLI (${err.message})`,
          new Date().toLocaleTimeString('en-US', { hour12: false }),
          `spawn-${Date.now()}`
        )
      );
      broadcastState(orca);
    });

    proc.on('exit', () => {
      if (session.status !== 'error') {
        session.status = 'idle';
      }
      session.appId = null;
      activeProcess = null;
      broadcastState(orca);
    });

    return toJsonSafe({ ok: true, branch, deviceId, session, logs, devices, targets });
  });

  orca.panels.handle('flutter.stop', () => {
    fsWatcher?.close();
    fsWatcher = null;
    if (activeProcess) {
      activeProcess.kill('SIGTERM');
      activeProcess = null;
    }
    session.status = 'idle';
    session.appId = null;
    return toJsonSafe({ ok: true, session, logs, devices, targets });
  });

  orca.panels.handle('flutter.reload', (payload) => {
    if (!session.appId) return toJsonSafe({ ok: false, reason: 'No active Flutter session', session, logs, devices, targets });
    const fullRestart = Boolean(payload?.fullRestart);
    const t0 = Date.now();
    const sent = sendRpc(buildRestartCommand(rpcSeq++, session.appId, fullRestart, 'toolbar'));
    session.lastReloadMs = Date.now() - t0;
    return toJsonSafe({ ok: sent, fullRestart, session, logs, devices, targets });
  });

  orca.panels.handle('flutter.toggleExtension', (payload) => {
    if (!session.appId) return toJsonSafe({ ok: false, reason: 'No active Flutter session', session, logs, devices, targets });
    const ext = String(payload?.extension || '');
    const params = (payload?.params as Record<string, unknown>) || {};
    const sent = sendRpc(buildServiceExtensionCommand(rpcSeq++, session.appId, ext, params));

    if (ext === 'ext.flutter.debugPaint') session.debugPaint = Boolean(params.enabled);
    if (ext === 'ext.flutter.inspector.show') session.inspectMode = Boolean(params.enabled);
    if (ext === 'ext.flutter.timeDilation') session.slowAnimations = Number(params.timeDilation) > 1;
    if (ext === 'ext.flutter.brightnessOverride') session.darkModeOverride = params.value === 'Brightness.dark';

    return toJsonSafe({ ok: sent, session, logs, devices, targets });
  });

  orca.panels.handle('flutter.askAgent', async (payload) => {
    const entry = payload?.entry as FlutterLogEntry | undefined;
    if (!entry) return toJsonSafe({ ok: false, mode: 'none' });
    const { terminalId } = await resolveWorkspacePath(orca);
    const prompt = formatAgentFixPrompt(entry);
    if (terminalId) {
      await orca.host.call('terminal.sendText', { terminalId, text: prompt, enter: false });
      return toJsonSafe({ ok: true, mode: 'terminal', prompt });
    }
    await orca.host.call('notifications.show', {
      title: 'OrcaFlutter',
      body: '未检测到终端会话，已生成修复上下文供复制到原生对话。',
    });
    return toJsonSafe({ ok: true, mode: 'clipboard', prompt });
  });
}
