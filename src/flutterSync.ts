import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyFileChange,
  classifyFlutterLog,
  FLUTTER_WATCH_DIRS,
  type FlutterLogEntry,
  type FlutterRunMode,
  type FlutterStatus,
} from './flutterMachine';
import { buildFlutterCommandArgv, dartCommandArgv, resolveFlutterRuntimeAsync } from './flutterRuntime';
import { readWidgetSummary } from './flutterVm';

/** Fields the file watcher mutates on a running Flutter session. */
export interface WatchedRun {
  appId: string | null;
  mode: FlutterRunMode;
  status: FlutterStatus;
  wsUri: string | null;
  needsFullRestart: boolean;
  watchers: fs.FSWatcher[];
  debounce: ReturnType<typeof setTimeout> | null;
  pendingFile: string;
  toolRunning: boolean;
  lastOverflowKey: string;
  statusMessage: string;
}

export interface SyncHooks {
  log: (slot: WatchedRun, entry: FlutterLogEntry) => void;
  broadcast: () => void;
  restart: (slot: WatchedRun, fullRestart: boolean, reason: string) => void;
  workspaceRoot: () => string;
  now: () => string;
  logId: (prefix: string) => string;
}

export function flutterStatusItem(input: {
  status: string;
  issueCount: number;
  statusMessage: string;
  sdkMismatch: string;
  needsFullRestart: boolean;
}): { text: string; tone: 'neutral' | 'warning' | 'danger' | 'success'; tooltip: string } {
  const stateLabel = input.status === 'idle' ? 'idle' : input.status;
  const text = `Flutter ${stateLabel}${input.issueCount > 0 ? ` · ${input.issueCount}` : ''}`.slice(0, 64);
  const tone = input.sdkMismatch || input.needsFullRestart ? 'warning' : input.issueCount > 0 ? 'danger' : input.status === 'running' || input.status === 'reloading' ? 'success' : 'neutral';
  const tooltip = [input.statusMessage, input.sdkMismatch, input.needsFullRestart ? 'Native changes need a full Run' : '']
    .filter(Boolean)
    .join(' · ')
    .slice(0, 256);
  return { text, tone, tooltip };
}

export function closeWatch(slot: WatchedRun) {
  for (const watcher of slot.watchers) watcher.close();
  slot.watchers = [];
  if (slot.debounce) clearTimeout(slot.debounce);
  slot.debounce = null;
  slot.pendingFile = '';
}

export function noteWidgetOverflow(slot: WatchedRun, message: string, hooks: SyncHooks) {
  if (!/RenderFlex overflowed/i.test(message) || !slot.wsUri || slot.lastOverflowKey === message) return;
  slot.lastOverflowKey = message;
  const wsUri = slot.wsUri;
  void readWidgetSummary(wsUri)
    .then((summary) => {
      if (!summary || slot.wsUri !== wsUri) return;
      hooks.log(slot, classifyFlutterLog(`Widget tree: ${summary}`, hooks.now(), hooks.logId('tree'), { defaultCategory: 'Widget Tree' }));
      hooks.broadcast();
    })
    .catch(() => undefined);
}

function runLoggedCommand(
  slot: WatchedRun,
  projectAbsDir: string,
  command: { bin: string; args: string[] },
  env: NodeJS.ProcessEnv,
  label: string,
  restartAfter: boolean,
  hooks: SyncHooks
) {
  if (slot.toolRunning) return;
  slot.toolRunning = true;
  slot.statusMessage = label;
  hooks.log(slot, classifyFlutterLog(label, hooks.now(), hooks.logId('tool'), { defaultCategory: 'Sync' }));
  hooks.broadcast();
  execFile(command.bin, command.args, { cwd: projectAbsDir, env, timeout: 120000 }, (err, stdout, stderr) => {
    slot.toolRunning = false;
    const detail = `${stdout || ''}\n${stderr || ''}`.trim().split('\n').slice(-3).join(' ');
    if (err) {
      hooks.log(
        slot,
        classifyFlutterLog(`${label} failed: ${detail || err.message}`, hooks.now(), hooks.logId('tool'), {
          forceError: true,
          defaultCategory: 'Sync',
        })
      );
    } else {
      hooks.log(slot, classifyFlutterLog(`${label} finished`, hooks.now(), hooks.logId('tool'), { defaultCategory: 'Sync' }));
      if (restartAfter && slot.appId && slot.mode === 'debug') {
        hooks.restart(slot, true, label);
      }
    }
    hooks.broadcast();
  });
}

async function applyFileChange(slot: WatchedRun, projectAbsDir: string, fullPath: string, hooks: SyncHooks) {
  let content: string | undefined;
  try {
    content = fs.readFileSync(fullPath, 'utf8');
  } catch {
    content = undefined;
  }
  const action = classifyFileChange(fullPath, content);
  if (action === 'ignore' || !slot.appId) return;
  if (action === 'hot-reload' || action === 'hot-restart') {
    slot.needsFullRestart = false;
    hooks.restart(slot, action === 'hot-restart', 'agent-file-watch');
    hooks.broadcast();
    return;
  }
  if (action === 'full-restart') {
    slot.needsFullRestart = true;
    const relative = path.relative(projectAbsDir, fullPath) || fullPath;
    hooks.log(
      slot,
      classifyFlutterLog(
        `warning: Native file changed (${relative}). Stop and Run again to rebuild.`,
        hooks.now(),
        hooks.logId('native'),
        { defaultCategory: 'Native' }
      )
    );
    hooks.broadcast();
    return;
  }
  if (slot.toolRunning) return;
  const runtime = await resolveFlutterRuntimeAsync(projectAbsDir, hooks.workspaceRoot() || projectAbsDir);
  if (action === 'pub-get') {
    runLoggedCommand(
      slot,
      projectAbsDir,
      buildFlutterCommandArgv(runtime, ['pub', 'get']),
      runtime.env,
      'flutter pub get',
      true,
      hooks
    );
    return;
  }
  runLoggedCommand(
    slot,
    projectAbsDir,
    dartCommandArgv(runtime, ['run', 'build_runner', 'build', '--delete-conflicting-outputs']),
    runtime.env,
    'build_runner',
    true,
    hooks
  );
}

function queueFileChange(slot: WatchedRun, projectAbsDir: string, fullPath: string, hooks: SyncHooks) {
  if (!fullPath || slot.status !== 'running' || !slot.appId || slot.mode !== 'debug') return;
  slot.pendingFile = fullPath;
  if (slot.debounce) clearTimeout(slot.debounce);
  slot.debounce = setTimeout(() => {
    const file = slot.pendingFile;
    slot.pendingFile = '';
    if (file) void applyFileChange(slot, projectAbsDir, file, hooks);
  }, 400);
}

export function startWatch(slot: WatchedRun, projectAbsDir: string, hooks: SyncHooks) {
  closeWatch(slot);
  const targets = FLUTTER_WATCH_DIRS.map((relative) => path.join(projectAbsDir, relative)).filter((abs) => fs.existsSync(abs));
  const pubspec = path.join(projectAbsDir, 'pubspec.yaml');
  if (fs.existsSync(pubspec)) targets.push(pubspec);

  for (const target of targets) {
    let isFile = false;
    try {
      isFile = fs.statSync(target).isFile();
    } catch {
      continue;
    }
    try {
      const watcher = fs.watch(target, { recursive: !isFile }, (_eventType, filename) => {
        const fullPath = isFile ? target : path.join(target, String(filename || ''));
        if (!isFile && !filename) return;
        queueFileChange(slot, projectAbsDir, fullPath, hooks);
      });
      slot.watchers.push(watcher);
    } catch {
      // A directory can disappear between the exists check and the watch.
    }
  }
}
