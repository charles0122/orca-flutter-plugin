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

import os from 'node:os';

let activeProcess: ChildProcessWithoutNullStreams | null = null;
let fsWatcher: fs.FSWatcher | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let stopRequested = false;
let rpcSeq = 1;

const session: FlutterSessionState = {
  status: 'idle',
  appId: null,
  deviceId: 'auto',
  targetId: '.::lib/main.dart',
  projectDir: '.',
  targetFile: 'lib/main.dart',
  statusMessage: 'Ready to launch Flutter',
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

function nowTime() {
  return new Date().toLocaleTimeString('en-US', { hour12: false });
}

function makeLogId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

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
  logs = [entry, ...logs].slice(0, 200);
  if (entry.severity === 'error') {
    console.error(`[OrcaFlutter][${entry.category}] ${entry.message}`);
  } else {
    console.log(`[OrcaFlutter][${entry.category}] ${entry.message}`);
  }
}

function sendRpc(methodPayload: Record<string, unknown>) {
  if (!activeProcess || activeProcess.killed) return false;
  activeProcess.stdin.write(`${JSON.stringify([methodPayload])}\n`);
  return true;
}

function resolveFlutterRuntime(projectAbsDir: string, workspaceRoot: string): {
  bin: string;
  env: NodeJS.ProcessEnv;
} {
  const home = os.homedir();
  const candidates = [
    path.join(projectAbsDir, '.fvm', 'flutter_sdk', 'bin', 'flutter'),
    path.join(workspaceRoot, '.fvm', 'flutter_sdk', 'bin', 'flutter'),
    process.env.FLUTTER_ROOT ? path.join(process.env.FLUTTER_ROOT, 'bin', 'flutter') : '',
    path.join(home, 'fvm', 'default', 'bin', 'flutter'),
    path.join(home, 'flutter', 'bin', 'flutter'),
    path.join(home, 'development', 'flutter', 'bin', 'flutter'),
    '/opt/homebrew/bin/flutter',
    '/usr/local/bin/flutter',
  ].filter(Boolean);

  const foundBin = candidates.find((candidate) => fs.existsSync(candidate));
  const extraDirs = [
    foundBin ? path.dirname(foundBin) : '',
    path.join(home, '.pub-cache', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ].filter(Boolean);
  const currentPath = process.env.PATH || '';
  const mergedPath = [...new Set([...extraDirs, ...currentPath.split(path.delimiter).filter(Boolean)])].join(
    path.delimiter
  );

  return {
    bin: foundBin || 'flutter',
    env: { ...process.env, PATH: mergedPath },
  };
}

async function resolveWorkspacePath(
  orca: OrcaWorkerContext
): Promise<{ root: string; rootSource: string; branch: string; terminalId?: string }> {
  const rawCtx = (await orca.host.call('workspace.readContext')) as
    | (OrcaWorkspaceContext & { path?: string; workspacePath?: string; rootPath?: string })
    | null;
  const branch = rawCtx?.branch || 'main';
  const terminalId = rawCtx?.terminals?.[0]?.id;
  let root = rawCtx?.workspacePath || rawCtx?.path || rawCtx?.rootPath || process.cwd();
  let rootSource = rawCtx?.workspacePath || rawCtx?.path || rawCtx?.rootPath ? 'workspace.readContext' : 'process.cwd';

  if (rawCtx?.workspaceId) {
    try {
      const listRes = (await orca.host.call('workspace.list')) as OrcaWorkspaceListResponse;
      const matched = listRes?.workspaces?.find((w) => w.id === rawCtx.workspaceId);
      if (matched?.path) {
        root = matched.path;
        rootSource = 'workspace.list';
      }
    } catch {
      // Fallback to context path or cwd if workspace.list is unavailable
    }
  }

  return { root, rootSource, branch, terminalId };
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

function listFlutterDevices(cwd: string, workspaceRoot: string): Promise<FlutterDeviceOption[]> {
  const runtime = resolveFlutterRuntime(cwd, workspaceRoot);
  return new Promise((resolve) => {
    execFile(runtime.bin, ['devices', '--machine'], { cwd, env: runtime.env, timeout: 8000 }, (err, stdout) => {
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
      const detected = await listFlutterDevices(probeDir, root);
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

  orca.panels.handle('flutter.clearLogs', () => {
    logs = [];
    return toJsonSafe({ session, logs, devices, targets });
  });

  orca.panels.handle('flutter.run', async (payload) => {
    if (activeProcess) {
      stopRequested = true;
      activeProcess.kill('SIGTERM');
      activeProcess = null;
    }

    const { root, rootSource, branch } = await resolveWorkspacePath(orca);
    const deviceId = typeof payload?.deviceId === 'string' && payload.deviceId ? payload.deviceId : session.deviceId;
    const selected = syncSelectedTarget(discoverFlutterTargets(root), payload?.targetId);
    const projectDir = selected?.projectDir || session.projectDir || '.';
    const targetFile = selected?.targetFile || session.targetFile || 'lib/main.dart';
    const projectAbsDir = path.resolve(root, projectDir);

    session.deviceId = deviceId;
    session.worktreeBranch = branch;
    session.appId = null;
    stopRequested = false;

    if (!fs.existsSync(path.join(projectAbsDir, 'pubspec.yaml'))) {
      session.status = 'error';
      session.statusMessage = `No pubspec.yaml found in ${projectAbsDir} (from ${rootSource})`;
      pushLog(
        classifyFlutterLog(
          `Error: No pubspec.yaml found under "${projectAbsDir}" (workspace source: ${rootSource}). Open a Flutter project or choose a Run Entry.`,
          nowTime(),
          makeLogId('no-pubspec'),
          { forceError: true, defaultCategory: 'Workspace' }
        )
      );
      broadcastState(orca);
      return toJsonSafe({ ok: false, branch, deviceId, session, logs, devices, targets });
    }

    const runtime = resolveFlutterRuntime(projectAbsDir, root);
    const runArgs = buildFlutterRunArgs(deviceId, targetFile);
    session.status = 'starting';
    session.statusMessage = `Launching ${targetFile} (${projectDir === '.' ? 'root' : projectDir})...`;

    pushLog(
      classifyFlutterLog(
        `[start] cwd=${projectAbsDir} (${rootSource}) | cmd=${runtime.bin} ${runArgs.join(' ')}`,
        nowTime(),
        makeLogId('start'),
        { defaultCategory: 'Launch' }
      )
    );

    const proc = spawn(runtime.bin, runArgs, {
      cwd: projectAbsDir,
      env: runtime.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    activeProcess = proc;
    startWatch(projectAbsDir);

    let lastOutputLine = '';

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      if (activeProcess !== proc) return;
      const trimmed = line.trim();
      if (!trimmed) return;

      const events = parseMachineLine(line);
      if (events.length === 0) {
        lastOutputLine = trimmed;
        pushLog(classifyFlutterLog(trimmed, nowTime(), makeLogId('stdout'), { defaultCategory: 'Stdout' }));
        broadcastState(orca);
        return;
      }

      let changed = false;
      for (const evt of events) {
        if (evt.event === 'app.start' && evt.params?.appId) {
          session.appId = String(evt.params.appId);
          session.statusMessage = `Attached appId ${session.appId}`;
          pushLog(classifyFlutterLog(`Attached session (${session.appId})`, nowTime(), makeLogId('attach'), { defaultCategory: 'Session' }));
          changed = true;
        } else if (evt.event === 'app.progress' && typeof evt.params?.message === 'string') {
          session.statusMessage = evt.params.message;
          lastOutputLine = evt.params.message;
          pushLog(classifyFlutterLog(evt.params.message, nowTime(), makeLogId('prog'), { defaultCategory: 'Progress' }));
          changed = true;
        } else if (evt.event === 'app.debugPort' && evt.params?.wsUri) {
          session.wsUri = String(evt.params.wsUri);
          pushLog(classifyFlutterLog(`VM Service ready: ${session.wsUri}`, nowTime(), makeLogId('vm'), { defaultCategory: 'VM Service' }));
          changed = true;
        } else if (evt.event === 'app.started') {
          session.status = 'running';
          session.statusMessage = `Running ${targetFile}`;
          pushLog(classifyFlutterLog(`App started (${targetFile})`, nowTime(), makeLogId('started'), { defaultCategory: 'Session' }));
          changed = true;
        } else if (evt.event === 'app.log' && typeof evt.params?.log === 'string') {
          lastOutputLine = evt.params.log.trim();
          const isErrLog = Boolean(evt.params.error);
          pushLog(
            classifyFlutterLog(
              evt.params.log,
              nowTime(),
              makeLogId('log'),
              isErrLog ? { forceError: true, defaultCategory: 'Flutter Error' } : undefined
            )
          );
          changed = true;
        } else if (evt.event === 'daemon.logMessage' && typeof evt.params?.message === 'string') {
          const isErr = evt.params.level === 'error';
          lastOutputLine = evt.params.message;
          pushLog(
            classifyFlutterLog(evt.params.message, nowTime(), makeLogId('daemon'), {
              forceError: isErr,
              defaultCategory: 'Daemon',
            })
          );
          changed = true;
        } else if (evt.event === 'app.stop') {
          const stopErr = typeof evt.params?.error === 'string' ? evt.params.error : '';
          if (stopErr) {
            lastOutputLine = stopErr;
            session.status = 'error';
            session.statusMessage = stopErr;
            pushLog(classifyFlutterLog(`app.stop: ${stopErr}`, nowTime(), makeLogId('stop'), { forceError: true, defaultCategory: 'Session' }));
          } else if (session.status === 'starting') {
            session.status = 'error';
            session.statusMessage = lastOutputLine || 'Flutter stopped before app started';
            pushLog(classifyFlutterLog(session.statusMessage, nowTime(), makeLogId('stop'), { forceError: true, defaultCategory: 'Session' }));
          } else {
            session.status = 'idle';
            session.statusMessage = 'Session stopped';
            pushLog(classifyFlutterLog('Session stopped (app.stop)', nowTime(), makeLogId('stop'), { defaultCategory: 'Session' }));
          }
          session.appId = null;
          changed = true;
        }
      }
      if (changed) broadcastState(orca);
    });

    const errRl = readline.createInterface({ input: proc.stderr });
    errRl.on('line', (line) => {
      if (activeProcess !== proc) return;
      const trimmed = line.trim();
      if (!trimmed) return;
      lastOutputLine = trimmed;
      pushLog(
        classifyFlutterLog(trimmed, nowTime(), makeLogId('err'), {
          defaultCategory: 'Stderr',
        })
      );
      broadcastState(orca);
    });

    proc.on('error', (err) => {
      if (activeProcess !== proc) return;
      session.status = 'error';
      session.appId = null;
      session.statusMessage = `Failed to spawn "${runtime.bin}": ${err.message}`;
      activeProcess = null;
      pushLog(
        classifyFlutterLog(
          `Error: Failed to spawn "${runtime.bin}" (${err.message}). Check PATH / FLUTTER_ROOT / FVM.`,
          nowTime(),
          makeLogId('spawn'),
          { forceError: true, defaultCategory: 'Flutter CLI' }
        )
      );
      broadcastState(orca);
    });

    proc.on('exit', (code, signal) => {
      if (activeProcess !== proc) return;
      const wasStarting = session.status === 'starting';
      const failed = !stopRequested && (code !== 0 || wasStarting);

      if (failed) {
        session.status = 'error';
        const reason = lastOutputLine
          ? `flutter exited (code=${code ?? 'null'}): ${lastOutputLine}`
          : `flutter run exited (code=${code ?? 'null'}, signal=${signal ?? 'none'}) before startup completed`;
        session.statusMessage = reason;
        pushLog(
          classifyFlutterLog(reason, nowTime(), makeLogId('exit'), {
            forceError: true,
            defaultCategory: 'Exit',
          })
        );
      } else if (session.status !== 'error') {
        session.status = 'idle';
        session.statusMessage = stopRequested ? 'Stopped by user' : 'Flutter session ended';
        pushLog(
          classifyFlutterLog(
            `[exit] flutter exited (code=${code ?? 'null'}, signal=${signal ?? 'none'})`,
            nowTime(),
            makeLogId('exit'),
            { defaultCategory: 'Exit' }
          )
        );
      }

      session.appId = null;
      activeProcess = null;
      stopRequested = false;
      broadcastState(orca);
    });

    return toJsonSafe({ ok: true, branch, deviceId, session, logs, devices, targets });
  });

  orca.panels.handle('flutter.stop', () => {
    stopRequested = true;
    fsWatcher?.close();
    fsWatcher = null;
    if (activeProcess) {
      activeProcess.kill('SIGTERM');
      activeProcess = null;
    }
    session.status = 'idle';
    session.statusMessage = 'Stopped by user';
    session.appId = null;
    pushLog(classifyFlutterLog('Stopped by user', nowTime(), makeLogId('stop'), { defaultCategory: 'Session' }));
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
