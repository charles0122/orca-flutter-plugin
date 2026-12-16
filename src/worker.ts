import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  attachmentForWorkspace,
  buildFlutterRunArgs,
  buildRestartCommand,
  buildServiceExtensionCommand,
  classifyFileChange,
  classifyFlutterLog,
  emulatorAttachments,
  formatAgentFixPrompt,
  formatTargetLabel,
  hasDartMainFunction,
  isFlutterPubspec,
  parseDevicesJson,
  parseJsonc,
  parseLaunchConfigurations,
  pickWorkspaceBranch,
  parseMachineLine,
  runSlotKey,
  sortFlutterTargets,
  splitArgs,
  splitDartDefines,
  type FlutterDeviceOption,
  type FlutterLogEntry,
  type FlutterRunMode,
  type FlutterSessionState,
  type FlutterStatus,
  type FlutterTargetOption,
  type LaunchPreset,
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

let rpcSeq = 1;

interface RunSlot {
  key: string;
  deviceId: string;
  mode: FlutterRunMode;
  process: ChildProcessWithoutNullStreams | null;
  stopRequested: boolean;
  logs: FlutterLogEntry[];
  status: FlutterStatus;
  appId: string | null;
  wsUri: string | null;
  branch: string;
  projectDir: string;
  targetFile: string;
  statusMessage: string;
  debugPaint: boolean;
  inspectMode: boolean;
  slowAnimations: boolean;
  perfOverlay: boolean;
  darkModeOverride: boolean;
  textScale: number;
  lastReloadMs: number | null;
  watcher: fs.FSWatcher | null;
  debounce: ReturnType<typeof setTimeout> | null;
  lastOutputLine: string;
}

const slots = new Map<string, RunSlot>();
let visibleKey = 'default';
let followedDeviceId = '';
let cachedRoot = '';
let lastAttachmentUdid = '';
let launchPresets: LaunchPreset[] = [];

function blankSlot(key: string, deviceId: string): RunSlot {
  return {
    key,
    deviceId,
    mode: 'debug',
    process: null,
    stopRequested: false,
    logs: [],
    status: 'idle',
    appId: null,
    wsUri: null,
    branch: '',
    projectDir: '.',
    targetFile: 'lib/main.dart',
    statusMessage: 'Ready to launch Flutter',
    debugPaint: false,
    inspectMode: false,
    slowAnimations: false,
    perfOverlay: false,
    darkModeOverride: false,
    textScale: 1.0,
    lastReloadMs: null,
    watcher: null,
    debounce: null,
    lastOutputLine: '',
  };
}

const session: FlutterSessionState = {
  status: 'idle',
  appId: null,
  deviceId: 'auto',
  targetId: '.::lib/main.dart',
  projectDir: '.',
  targetFile: 'lib/main.dart',
  statusMessage: 'Ready to launch Flutter',
  wsUri: null,
  worktreeBranch: '',
  runningBranch: '',
  runningProject: '',
  runMode: 'debug',
  followedDeviceId: '',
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
let stateRev = 0;
let refreshGen = 0;
let focusedWorkspaceId = '';

function nowTime() {
  return new Date().toLocaleTimeString('en-US', { hour12: false });
}

function makeLogId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function toJsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function takeSnapshot() {
  stateRev += 1;
  return toJsonSafe({ rev: stateRev, session, logs, devices, targets, launchPresets });
}

function projectVisible() {
  const slot = slots.get(visibleKey);
  session.followedDeviceId = followedDeviceId;
  if (!slot) {
    session.status = 'idle';
    session.appId = null;
    session.wsUri = null;
    session.runningBranch = '';
    session.runningProject = '';
    session.runMode = 'debug';
    session.statusMessage = 'Ready to launch Flutter';
    logs = [];
    return;
  }
  session.status = slot.status;
  session.appId = slot.appId;
  session.wsUri = slot.wsUri;
  session.statusMessage = slot.statusMessage;
  session.debugPaint = slot.debugPaint;
  session.inspectMode = slot.inspectMode;
  session.slowAnimations = slot.slowAnimations;
  session.perfOverlay = slot.perfOverlay;
  session.darkModeOverride = slot.darkModeOverride;
  session.textScale = slot.textScale;
  session.lastReloadMs = slot.lastReloadMs;
  session.runMode = slot.mode;
  session.runningBranch = slot.status === 'idle' ? '' : slot.branch;
  session.runningProject = slot.status === 'idle' ? '' : slot.projectDir;
  logs = slot.logs;
}

function showSlot(key: string) {
  visibleKey = key;
  projectVisible();
}

function broadcastState(orca: OrcaWorkerContext) {
  projectVisible();
  const snap = takeSnapshot();
  try {
    orca.panels.post?.('flutter.state', snap);
  } catch {
    // Ignore when no panel listener is attached yet
  }
  return snap;
}

function pushLog(slot: RunSlot, entry: FlutterLogEntry) {
  slot.logs = [entry, ...slot.logs].slice(0, 200);
  if (entry.severity === 'error') {
    console.error(`[OrcaFlutter][${entry.category}] ${entry.message}`);
  } else {
    console.log(`[OrcaFlutter][${entry.category}] ${entry.message}`);
  }
  if (slot.key === visibleKey) logs = slot.logs;
}

function sendRpc(slot: RunSlot, methodPayload: Record<string, unknown>) {
  if (!slot.process || slot.process.killed) return false;
  slot.process.stdin.write(`${JSON.stringify([methodPayload])}\n`);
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

function readGitBranch(root: string): Promise<string> {
  return new Promise((resolve) => {
    execFile('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, timeout: 2000 }, (err, stdout) => {
      resolve(err ? '' : stdout.trim());
    });
  });
}

async function resolveWorkspacePath(
  orca: OrcaWorkerContext,
  onContext?: (hint: { workspaceId: string; branch: string }) => void,
): Promise<{ root: string; rootSource: string; branch: string; workspaceId: string; terminalId?: string }> {
  const rawCtx = (await orca.host.call('workspace.readContext')) as
    | (OrcaWorkspaceContext & { path?: string; workspacePath?: string; rootPath?: string })
    | null;
  const terminalId = rawCtx?.terminals?.[0]?.id;
  if (!rawCtx) {
    onContext?.({ workspaceId: '', branch: '' });
    return { root: process.cwd(), rootSource: 'process.cwd', branch: '', workspaceId: '', terminalId };
  }

  const workspaceId = rawCtx.workspaceId ?? '';
  onContext?.({
    workspaceId,
    branch: pickWorkspaceBranch({ context: rawCtx.branch }),
  });

  let root = rawCtx.workspacePath || rawCtx.path || rawCtx.rootPath || process.cwd();
  let rootSource = rawCtx.workspacePath || rawCtx.path || rawCtx.rootPath ? 'workspace.readContext' : 'process.cwd';
  let listedBranch = '';

  if (rawCtx.workspaceId) {
    try {
      const listRes = (await orca.host.call('workspace.list')) as OrcaWorkspaceListResponse;
      const matched = listRes?.workspaces?.find((w) => w.id === rawCtx.workspaceId);
      if (matched?.path) {
        root = matched.path;
        rootSource = 'workspace.list';
      }
      if (matched?.branch) listedBranch = matched.branch;
    } catch {
      // Fallback to context path or cwd if workspace.list is unavailable
    }
  }

  const branch = pickWorkspaceBranch({
    git: await readGitBranch(root),
    listed: listedBranch,
    context: rawCtx.branch,
  });
  cachedRoot = root;
  return { root, rootSource, branch, workspaceId, terminalId };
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

function startWatch(slot: RunSlot, projectAbsDir: string) {
  slot.watcher?.close();
  slot.watcher = null;
  const libDir = path.join(projectAbsDir, 'lib');
  if (!fs.existsSync(libDir)) return;

  slot.watcher = fs.watch(libDir, { recursive: true }, (_eventType, filename) => {
    if (!filename || slot.status !== 'running' || !slot.appId || slot.mode !== 'debug') return;
    const fullPath = path.join(libDir, filename.toString());
    if (slot.debounce) clearTimeout(slot.debounce);
    slot.debounce = setTimeout(() => {
      let content: string | undefined;
      try {
        content = fs.readFileSync(fullPath, 'utf8');
      } catch {
        content = undefined;
      }
      const action = classifyFileChange(fullPath, content);
      if (action === 'hot-reload' && slot.appId) {
        sendRpc(slot, buildRestartCommand(rpcSeq++, slot.appId, false, 'agent-file-watch'));
      } else if (action === 'hot-restart' && slot.appId) {
        sendRpc(slot, buildRestartCommand(rpcSeq++, slot.appId, true, 'structural-change'));
      }
    }, 400);
  });
}

function readLaunchPresets(root: string): LaunchPreset[] {
  const file = path.join(root, '.vscode', 'launch.json');
  try {
    return parseLaunchConfigurations(parseJsonc(fs.readFileSync(file, 'utf8')));
  } catch {
    return [];
  }
}

function readActiveEmulator(root: string): Promise<string> {
  return new Promise((resolve) => {
    execFile('orca', ['emulator', 'list', '--json', '--worktree', 'active'], { timeout: 3000 }, (err, stdout) => {
      if (err || !stdout) {
        resolve('');
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as { result?: { sessions?: unknown } };
        const sessions = emulatorAttachments(parsed?.result?.sessions);
        const matched = attachmentForWorkspace(sessions, root) ?? sessions[0] ?? null;
        resolve(matched?.deviceUdid ?? '');
      } catch {
        resolve('');
      }
    });
  });
}

function applyFollowedDevice(choice: string, attachedUdid: string) {
  session.deviceId = choice || 'auto';
  const slot = runSlotKey(session.deviceId, attachedUdid || null);
  followedDeviceId = session.deviceId === 'auto' ? attachedUdid : '';
  lastAttachmentUdid = attachedUdid;
  if (slot.key !== visibleKey) showSlot(slot.key);
  else projectVisible();
}

function loadProjectDetails(orca: OrcaWorkerContext, root: string, gen: number) {
  // Yield so the branch snapshot can reach the panel before the filesystem walk and device query.
  setTimeout(() => {
    void (async () => {
    if (gen !== refreshGen) return;
    try {
      const selected = syncSelectedTarget(discoverFlutterTargets(root));
      if (gen !== refreshGen) return;
      launchPresets = readLaunchPresets(root);
      const attached = await readActiveEmulator(root);
      if (gen !== refreshGen) return;
      if (session.deviceId === 'auto') applyFollowedDevice('auto', attached);
      broadcastState(orca);
      const probeDir = selected ? path.resolve(root, selected.projectDir) : root;
      void listFlutterDevices(probeDir, root).then((detected) => {
        if (gen !== refreshGen) return;
        if (detected.length > 0) devices = detected;
        broadcastState(orca);
      });
    } catch {
      // Ignore scan errors; the branch is already on screen.
    }
    })();
  }, 0);
}

export default function activate(orca: OrcaWorkerContext) {
  orca.panels.handle('flutter.getState', async () => {
    const gen = ++refreshGen;
    try {
      const located = await resolveWorkspacePath(orca, (hint) => {
        if (gen !== refreshGen) return;
        if (hint.workspaceId !== focusedWorkspaceId) {
          focusedWorkspaceId = hint.workspaceId;
          targets = [];
          devices = [];
        }
        if (hint.branch) session.worktreeBranch = hint.branch;
        broadcastState(orca);
      });
      if (gen !== refreshGen) return { ok: true };
      session.worktreeBranch = located.branch;
      const snap = broadcastState(orca);
      loadProjectDetails(orca, located.root, gen);
      return snap;
    } catch {
      // Ignore context lookup errors when no workspace is focused
      return { ok: true };
    }
  });

  orca.panels.handle('flutter.selectTarget', async (payload) => {
    try {
      const { root } = await resolveWorkspacePath(orca);
      syncSelectedTarget(discoverFlutterTargets(root), payload?.targetId);
    } catch {
      // Ignore lookup errors
    }
    return takeSnapshot();
  });

  orca.panels.handle('flutter.followDevice', async (payload) => {
    const choice = typeof payload?.deviceId === 'string' && payload.deviceId ? payload.deviceId : session.deviceId;
    const attached = cachedRoot ? await readActiveEmulator(cachedRoot) : '';
    applyFollowedDevice(choice, attached);
    return broadcastState(orca);
  });

  orca.panels.handle('flutter.clearLogs', () => {
    const slot = slots.get(visibleKey);
    if (slot) slot.logs = [];
    logs = [];
    return broadcastState(orca);
  });

  orca.panels.handle('flutter.run', async (payload) => {
    const { root, rootSource, branch } = await resolveWorkspacePath(orca);
    const choice = typeof payload?.deviceId === 'string' && payload.deviceId ? payload.deviceId : session.deviceId;
    const attached = choice === 'auto' ? await readActiveEmulator(root) : lastAttachmentUdid;
    const target = runSlotKey(choice, attached || null);
    const selected = syncSelectedTarget(discoverFlutterTargets(root), payload?.targetId);
    const projectDir = selected?.projectDir || session.projectDir || '.';
    const targetFile = selected?.targetFile || session.targetFile || 'lib/main.dart';
    const projectAbsDir = path.resolve(root, projectDir);
    const mode: FlutterRunMode = payload?.mode === 'profile' || payload?.mode === 'release' ? payload.mode : 'debug';

    session.deviceId = choice;
    session.worktreeBranch = branch;
    followedDeviceId = choice === 'auto' ? attached : '';
    lastAttachmentUdid = attached;
    visibleKey = target.key;

    const previous = slots.get(target.key);
    if (previous?.process) {
      previous.stopRequested = true;
      previous.watcher?.close();
      previous.watcher = null;
      const old = previous.process;
      previous.process = null;
      old.kill('SIGTERM');
    }
    const slot = previous ?? blankSlot(target.key, target.flutterDeviceId);
    slot.deviceId = target.flutterDeviceId;
    slot.mode = mode;
    slot.branch = branch;
    slot.projectDir = projectDir;
    slot.targetFile = targetFile;
    slot.stopRequested = false;
    slot.appId = null;
    slots.set(target.key, slot);

    if (!fs.existsSync(path.join(projectAbsDir, 'pubspec.yaml'))) {
      slot.status = 'error';
      slot.appId = null;
      slot.statusMessage = `No pubspec.yaml found in ${projectAbsDir} (from ${rootSource})`;
      pushLog(
        slot,
        classifyFlutterLog(
          `Error: No pubspec.yaml found under "${projectAbsDir}" (workspace source: ${rootSource}). Open a Flutter project or choose a Run Entry.`,
          nowTime(),
          makeLogId('no-pubspec'),
          { forceError: true, defaultCategory: 'Workspace' }
        )
      );
      return { ...broadcastState(orca), ok: false };
    }

    const extra = splitArgs(typeof payload?.extraArgs === 'string' ? payload.extraArgs : '');
    const splitAt = extra.indexOf('--');
    const toolArgs = splitAt < 0 ? extra : extra.slice(0, splitAt);
    const appArgs = splitAt < 0 ? [] : extra.slice(splitAt + 1);
    const runtime = resolveFlutterRuntime(projectAbsDir, root);
    const runArgs = buildFlutterRunArgs(target.flutterDeviceId, targetFile, {
      mode,
      flavor: typeof payload?.flavor === 'string' ? payload.flavor : '',
      dartDefines: splitDartDefines(typeof payload?.dartDefines === 'string' ? payload.dartDefines : ''),
      toolArgs,
      appArgs,
    });
    slot.status = 'starting';
    slot.statusMessage = `Launching ${targetFile} (${projectDir === '.' ? 'root' : projectDir})...`;

    pushLog(
      slot,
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
    slot.process = proc;
    startWatch(slot, projectAbsDir);

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      if (slot.process !== proc) return;
      const trimmed = line.trim();
      if (!trimmed) return;

      const events = parseMachineLine(line);
      if (events.length === 0) {
        slot.lastOutputLine = trimmed;
        pushLog(slot, classifyFlutterLog(trimmed, nowTime(), makeLogId('stdout'), { defaultCategory: 'Stdout' }));
        broadcastState(orca);
        return;
      }

      let changed = false;
      for (const evt of events) {
        if (evt.event === 'app.start' && evt.params?.appId) {
          slot.appId = String(evt.params.appId);
          slot.statusMessage = `Attached appId ${slot.appId}`;
          pushLog(slot, classifyFlutterLog(`Attached session (${slot.appId})`, nowTime(), makeLogId('attach'), { defaultCategory: 'Session' }));
          changed = true;
        } else if (evt.event === 'app.progress' && typeof evt.params?.message === 'string') {
          slot.statusMessage = evt.params.message;
          slot.lastOutputLine = evt.params.message;
          pushLog(slot, classifyFlutterLog(evt.params.message, nowTime(), makeLogId('prog'), { defaultCategory: 'Progress' }));
          changed = true;
        } else if (evt.event === 'app.debugPort' && evt.params?.wsUri) {
          slot.wsUri = String(evt.params.wsUri);
          pushLog(slot, classifyFlutterLog(`VM Service ready: ${slot.wsUri}`, nowTime(), makeLogId('vm'), { defaultCategory: 'VM Service' }));
          changed = true;
        } else if (evt.event === 'app.started') {
          slot.status = 'running';
          slot.statusMessage = `Running ${targetFile}`;
          pushLog(slot, classifyFlutterLog(`App started (${targetFile})`, nowTime(), makeLogId('started'), { defaultCategory: 'Session' }));
          changed = true;
        } else if (evt.event === 'app.log' && typeof evt.params?.log === 'string') {
          slot.lastOutputLine = evt.params.log.trim();
          const isErrLog = Boolean(evt.params.error);
          pushLog(
            slot,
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
          slot.lastOutputLine = evt.params.message;
          pushLog(
            slot,
            classifyFlutterLog(evt.params.message, nowTime(), makeLogId('daemon'), {
              forceError: isErr,
              defaultCategory: 'Daemon',
            })
          );
          changed = true;
        } else if (evt.event === 'app.stop') {
          const stopErr = typeof evt.params?.error === 'string' ? evt.params.error : '';
          if (stopErr) {
            slot.lastOutputLine = stopErr;
            slot.status = 'error';
            slot.statusMessage = stopErr;
            pushLog(slot, classifyFlutterLog(`app.stop: ${stopErr}`, nowTime(), makeLogId('stop'), { forceError: true, defaultCategory: 'Session' }));
          } else if (slot.status === 'starting') {
            slot.status = 'error';
            slot.statusMessage = slot.lastOutputLine || 'Flutter stopped before app started';
            pushLog(slot, classifyFlutterLog(slot.statusMessage, nowTime(), makeLogId('stop'), { forceError: true, defaultCategory: 'Session' }));
          } else {
            slot.status = 'idle';
            slot.statusMessage = 'Session stopped';
            pushLog(slot, classifyFlutterLog('Session stopped (app.stop)', nowTime(), makeLogId('stop'), { defaultCategory: 'Session' }));
          }
          slot.appId = null;
          changed = true;
        }
      }
      if (changed) broadcastState(orca);
    });

    const errRl = readline.createInterface({ input: proc.stderr });
    errRl.on('line', (line) => {
      if (slot.process !== proc) return;
      const trimmed = line.trim();
      if (!trimmed) return;
      slot.lastOutputLine = trimmed;
      pushLog(
        slot,
        classifyFlutterLog(trimmed, nowTime(), makeLogId('err'), {
          defaultCategory: 'Stderr',
        })
      );
      broadcastState(orca);
    });

    proc.on('error', (err) => {
      if (slot.process !== proc) return;
      slot.status = 'error';
      slot.appId = null;
      slot.statusMessage = `Failed to spawn "${runtime.bin}": ${err.message}`;
      slot.process = null;
      pushLog(
        slot,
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
      if (slot.process !== proc) return;
      const wasStarting = slot.status === 'starting';
      const failed = !slot.stopRequested && (code !== 0 || wasStarting);

      if (failed) {
        slot.status = 'error';
        const reason = slot.lastOutputLine
          ? `flutter exited (code=${code ?? 'null'}): ${slot.lastOutputLine}`
          : `flutter run exited (code=${code ?? 'null'}, signal=${signal ?? 'none'}) before startup completed`;
        slot.statusMessage = reason;
        pushLog(
          slot,
          classifyFlutterLog(reason, nowTime(), makeLogId('exit'), {
            forceError: true,
            defaultCategory: 'Exit',
          })
        );
      } else if (slot.status !== 'error') {
        slot.status = 'idle';
        slot.statusMessage = slot.stopRequested ? 'Stopped by user' : 'Flutter session ended';
        pushLog(
          slot,
          classifyFlutterLog(
            `[exit] flutter exited (code=${code ?? 'null'}, signal=${signal ?? 'none'})`,
            nowTime(),
            makeLogId('exit'),
            { defaultCategory: 'Exit' }
          )
        );
      }

      slot.appId = null;
      slot.process = null;
      slot.stopRequested = false;
      slot.watcher?.close();
      slot.watcher = null;
      broadcastState(orca);
    });

    return { ...broadcastState(orca), ok: true };
  });

  orca.panels.handle('flutter.stop', () => {
    const slot = slots.get(visibleKey);
    if (!slot) return { ...broadcastState(orca), ok: true };
    slot.stopRequested = true;
    slot.watcher?.close();
    slot.watcher = null;
    if (slot.debounce) clearTimeout(slot.debounce);
    slot.debounce = null;
    const running = slot.process;
    slot.process = null;
    running?.kill('SIGTERM');
    slot.status = 'idle';
    slot.statusMessage = 'Stopped by user';
    slot.appId = null;
    pushLog(slot, classifyFlutterLog('Stopped by user', nowTime(), makeLogId('stop'), { defaultCategory: 'Session' }));
    return { ...broadcastState(orca), ok: true };
  });

  orca.panels.handle('flutter.reload', (payload) => {
    const slot = slots.get(visibleKey);
    if (!slot?.appId || slot.mode !== 'debug') {
      return { ...broadcastState(orca), ok: false, reason: 'No active debug session' };
    }
    const fullRestart = Boolean(payload?.fullRestart);
    const t0 = Date.now();
    const sent = sendRpc(slot, buildRestartCommand(rpcSeq++, slot.appId, fullRestart, 'toolbar'));
    slot.lastReloadMs = Date.now() - t0;
    return { ...broadcastState(orca), ok: sent, fullRestart };
  });

  orca.panels.handle('flutter.toggleExtension', (payload) => {
    const slot = slots.get(visibleKey);
    if (!slot?.appId || slot.mode !== 'debug') {
      return { ...broadcastState(orca), ok: false, reason: 'No active debug session' };
    }
    const ext = String(payload?.extension || '');
    const params = (payload?.params as Record<string, unknown>) || {};
    const sent = sendRpc(slot, buildServiceExtensionCommand(rpcSeq++, slot.appId, ext, params));

    if (ext === 'ext.flutter.debugPaint') slot.debugPaint = Boolean(params.enabled);
    if (ext === 'ext.flutter.inspector.show') slot.inspectMode = Boolean(params.enabled);
    if (ext === 'ext.flutter.timeDilation') slot.slowAnimations = Number(params.timeDilation) > 1;
    if (ext === 'ext.flutter.brightnessOverride') slot.darkModeOverride = params.value === 'Brightness.dark';

    return { ...broadcastState(orca), ok: sent };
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
