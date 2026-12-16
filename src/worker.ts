import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  buildRestartCommand,
  buildServiceExtensionCommand,
  classifyFileChange,
  classifyFlutterLog,
  formatAgentFixPrompt,
  parseDevicesJson,
  parseMachineLine,
  type FlutterDeviceOption,
  type FlutterLogEntry,
  type FlutterSessionState,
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

function toJsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function broadcastState(orca: OrcaWorkerContext) {
  try {
    orca.panels.post?.('flutter.state', toJsonSafe({ session, logs, devices }));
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
      const detected = await listFlutterDevices(root);
      if (detected.length > 0) devices = detected;
    } catch {
      // Ignore context lookup errors when no workspace is focused
    }
    return toJsonSafe({ session, logs, devices });
  });

  orca.panels.handle('flutter.run', async (payload) => {
    if (activeProcess) {
      activeProcess.kill('SIGTERM');
      activeProcess = null;
    }

    const { root, branch } = await resolveWorkspacePath(orca);
    const deviceId = typeof payload?.deviceId === 'string' && payload.deviceId ? payload.deviceId : session.deviceId;
    session.deviceId = deviceId;
    session.worktreeBranch = branch;
    session.status = 'starting';
    session.appId = null;

    const runArgs = deviceId === 'auto' ? ['run', '--machine'] : ['run', '--machine', '-d', deviceId];
    const proc = spawn('flutter', runArgs, {
      cwd: root,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    activeProcess = proc;
    startWatch(root);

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

    return toJsonSafe({ ok: true, branch, deviceId, session, logs, devices });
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
    return toJsonSafe({ ok: true, session, logs, devices });
  });

  orca.panels.handle('flutter.reload', (payload) => {
    if (!session.appId) return toJsonSafe({ ok: false, reason: 'No active Flutter session', session, logs, devices });
    const fullRestart = Boolean(payload?.fullRestart);
    const t0 = Date.now();
    const sent = sendRpc(buildRestartCommand(rpcSeq++, session.appId, fullRestart, 'toolbar'));
    session.lastReloadMs = Date.now() - t0;
    return toJsonSafe({ ok: sent, fullRestart, session, logs, devices });
  });

  orca.panels.handle('flutter.toggleExtension', (payload) => {
    if (!session.appId) return toJsonSafe({ ok: false, reason: 'No active Flutter session', session, logs, devices });
    const ext = String(payload?.extension || '');
    const params = (payload?.params as Record<string, unknown>) || {};
    const sent = sendRpc(buildServiceExtensionCommand(rpcSeq++, session.appId, ext, params));

    if (ext === 'ext.flutter.debugPaint') session.debugPaint = Boolean(params.enabled);
    if (ext === 'ext.flutter.inspector.show') session.inspectMode = Boolean(params.enabled);
    if (ext === 'ext.flutter.timeDilation') session.slowAnimations = Number(params.timeDilation) > 1;
    if (ext === 'ext.flutter.brightnessOverride') session.darkModeOverride = params.value === 'Brightness.dark';

    return toJsonSafe({ ok: sent, session, logs, devices });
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
