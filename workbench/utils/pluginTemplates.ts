export interface PluginNameCandidate {
  name: string;
  slug: string;
  tagline: string;
  positioning: string;
  reason: string;
}

export interface PluginConfig {
  name: string;
  slug: string;
  enableAutoReload: boolean;
  enableDartMcp: boolean;
  enableWidgetInspectPrompt: boolean;
  enableEnvOverrides: boolean;
}

export interface GeneratedPluginFile {
  path: string;
  language: 'json' | 'typescript' | 'markdown';
  summary: string;
  content: string;
}

export const RECOMMENDED_PLUGIN_NAMES: PluginNameCandidate[] = [
  {
    name: 'FlutterPilot',
    slug: 'flutter-pilot',
    tagline: 'Agentic Debug Toolbar & Live Sync for Flutter in Orca',
    positioning: '默认推荐 · 工具与副驾驶感兼具',
    reason:
      '一眼看懂是给 Flutter 做领航/副驾驶的，既涵盖 Debug Toolbar 人工操控，又贴合 Orca 多 Agent 协同的语境，社区辨识度最高。',
  },
  {
    name: 'DartPulse',
    slug: 'dart-pulse',
    tagline: 'Instant Hot Reload, VM Service & DTD Bridge for Orca',
    positioning: '极客向 · 强调“实时脉搏/热重载速度”',
    reason:
      'Pulse 呼应 Hot Reload 的毫秒级心跳与实时运行时反馈，简短好记，适合扩展到纯 Dart 后端或命令行项目。',
  },
  {
    name: 'HotFin',
    slug: 'hot-fin',
    tagline: 'Hot Reload & Simulator Toolbar for Orca ADE',
    positioning: '品牌联想 · Orca（虎鲸鳍）+ Hot Reload',
    reason:
      '巧妙把 Orca（虎鲸背鳍 Fin）和 Flutter 的 Hot Reload 融成一个双关词，在 ModYourOrca 插件市场里非常有记忆点。',
  },
  {
    name: 'FlutterWing',
    slug: 'flutter-wing',
    tagline: 'VS Code-Grade Debug Toolbar & Agent Auto-Reload',
    positioning: '轻量工具 · 直观补全模拟器缺失能力',
    reason:
      'Wing 既有 Flutter 翅膀的意象，也有“僚机（Wingman）”含义，适合定位成模拟器旁边的轻量悬浮工具栏。',
  },
  {
    name: 'OrcaFlutter',
    slug: 'flutter-orca',
    tagline: 'Official-Style Flutter & Dart Toolkit for Orca Worktrees',
    positioning: '直白搜索友好 · 社区检索第一名',
    reason:
      '用户在市场搜 Flutter 时命中率 100%，零理解成本，id 使用 flutter-orca 避开官方保留前缀限制。',
  },
];

export function toPluginSlug(name: string): string {
  let cleaned = name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (cleaned.startsWith('orca-')) {
    cleaned = `${cleaned.slice(5)}-orca`;
  }
  return cleaned || 'flutter-pilot';
}

export function generateOrcaPluginFiles(config: PluginConfig): GeneratedPluginFile[] {
  const slug = toPluginSlug(config.slug || config.name);
  const displayName = config.name.trim() || 'FlutterPilot';

  const manifest = {
    $schema:
      'https://raw.githubusercontent.com/stablyai/orca/main/docs/schemas/plugins/orca-plugin.v2.schema.json',
    manifestVersion: 2,
    id: slug,
    name: displayName,
    version: '0.3.1',
    description:
      'VS Code-grade Debug Toolbar, Agentic Hot Reload, and Widget Inspector bridge for Flutter in Orca ADE.',
    engines: {
      orca: config.enableDartMcp ? '>=1.4.276' : '>=1.4.274',
    },
    execution: 'trusted-worker',
    pluginApi: 1,
    main: 'src/worker.ts',
    capabilities: [
      { kind: 'workspace:read' },
      { kind: 'terminal:send' },
      { kind: 'storage:own' },
      { kind: 'notifications:show' },
    ],
    contributes: {
      ...(config.enableDartMcp
        ? {
            mcpServers: [
              {
                name: 'dart',
                command: 'dart',
                args: ['mcp-server', '--force-roots-fallback'],
              },
            ],
          }
        : {}),
      panels: [
        {
          id: `${slug}-toolbar`,
          title: displayName,
          icon: {
            path: 'M20.077 11.231L14.692 16.615L20.077 22L13.923 22L11.616 19.692L8.538 16.615L13.923 11.23ZM13.923 2L3.923 12L7 15.078L20.077 2Z',
            viewBox: '0 0 24 24',
            mode: 'fill',
          },
          entry: 'src/panel.tsx',
          ui: 'components',
        },
      ],
    },
  };

  const pkgJson = {
    name: slug,
    version: '0.3.1',
    private: true,
    type: 'module',
    scripts: {
      dev: 'orca plugin dev watch .',
      typecheck: 'tsc -p .',
      check: 'orca plugin check .',
      test: 'orca plugin test .',
      'build:panel':
        "esbuild src/panel.tsx --bundle --format=esm --jsx=automatic --jsx-import-source=orca --external:orca --external:'orca/*' --outfile=dist/panel.js",
      'build:worker':
        "esbuild src/worker.ts --bundle --platform=node --format=esm --external:orca --external:'orca/*' --outfile=dist/worker.js",
      build: 'npm run typecheck && npm run build:panel && npm run build:worker',
    },
    devDependencies: {
      esbuild: '^0.25.0',
      typescript: '^5.8.0',
    },
  };

  const tsconfig = {
    extends: './.orca/types/tsconfig.json',
    compilerOptions: {
      target: 'ES2022',
      module: 'ESNext',
      moduleResolution: 'bundler',
      jsx: 'react-jsx',
      jsxImportSource: 'orca',
      strict: true,
      noEmit: true,
    },
    include: ['src'],
  };

  const workerTs = `import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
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
  workspaces?: Array<{ id: string; path: string; branch: string | null }>;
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

const nowTime = () => new Date().toLocaleTimeString('en-US', { hour12: false });
const makeLogId = (p: string) => \`\${p}-\${Date.now()}-\${Math.random().toString(36).slice(2, 6)}\`;

function pushLog(entry: FlutterLogEntry) {
  logs = [entry, ...logs].slice(0, 200);
  if (entry.severity === 'error') console.error(\`[OrcaFlutter][\${entry.category}] \${entry.message}\`);
  else console.log(\`[OrcaFlutter][\${entry.category}] \${entry.message}\`);
}

function toJsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function broadcastState(orca: OrcaWorkerContext) {
  try {
    orca.panels.post?.('flutter.state', toJsonSafe({ session, logs, devices, targets }));
  } catch {
    // ignore
  }
}

function sendRpc(payload: Record<string, unknown>) {
  if (!activeProcess || activeProcess.killed) return false;
  activeProcess.stdin.write(\`\${JSON.stringify([payload])}\\n\`);
  return true;
}

function resolveFlutterRuntime(projectAbsDir: string, workspaceRoot: string) {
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
  const foundBin = candidates.find((c) => fs.existsSync(c));
  const extraDirs = [foundBin ? path.dirname(foundBin) : '', path.join(home, '.pub-cache', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean);
  const mergedPath = [...new Set([...extraDirs, ...(process.env.PATH || '').split(path.delimiter).filter(Boolean)])].join(path.delimiter);
  return { bin: foundBin || 'flutter', env: { ...process.env, PATH: mergedPath } };
}

async function resolveWorkspacePath(orca: OrcaWorkerContext) {
  const ctx = (await orca.host.call('workspace.readContext')) as (OrcaWorkspaceContext & { path?: string; workspacePath?: string; rootPath?: string }) | null;
  const branch = ctx?.branch || 'main';
  const terminalId = ctx?.terminals?.[0]?.id;
  let root = ctx?.workspacePath || ctx?.path || ctx?.rootPath || process.cwd();
  let rootSource = ctx?.workspacePath || ctx?.path || ctx?.rootPath ? 'workspace.readContext' : 'process.cwd';
  if (ctx?.workspaceId) {
    try {
      const listRes = (await orca.host.call('workspace.list')) as OrcaWorkspaceListResponse;
      const matched = listRes?.workspaces?.find((w) => w.id === ctx.workspaceId);
      if (matched?.path) {
        root = matched.path;
        rootSource = 'workspace.list';
      }
    } catch {
      // ignore
    }
  }
  return { root, rootSource, branch, terminalId };
}

const IGNORED_DIRS = new Set(['node_modules', '.git', '.dart_tool', 'build', 'ios', 'android', 'macos', 'linux', 'windows', 'web', '.symlinks', '.fvm', '.orca', 'dist']);

function collectDartEntrypoints(projectAbsDir: string, projectDirRel: string): FlutterTargetOption[] {
  const libDir = path.join(projectAbsDir, 'lib');
  if (!fs.existsSync(libDir)) return [];
  const found: FlutterTargetOption[] = [];
  const walkLib = (dir: string, depth: number) => {
    if (depth > 3) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkLib(fullPath, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith('.dart') && !entry.name.endsWith('.g.dart') && !entry.name.endsWith('.freezed.dart')) {
        let isEntry = entry.name === 'main.dart' || /^main_[a-z0-9_]+\\.dart$/i.test(entry.name);
        if (!isEntry) {
          try { isEntry = hasDartMainFunction(fs.readFileSync(fullPath, 'utf8')); } catch { isEntry = false; }
        }
        if (isEntry) {
          const targetFile = path.relative(projectAbsDir, fullPath).replace(/\\\\/g, '/');
          found.push({ id: \`\${projectDirRel}::\${targetFile}\`, projectDir: projectDirRel, targetFile, label: formatTargetLabel(projectDirRel, targetFile) });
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
        if (isFlutterPubspec(fs.readFileSync(pubspecPath, 'utf8'))) flutterDirs.push(dir);
      } catch { /* ignore */ }
    }
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;
      walkWorkspace(path.join(dir, entry.name), depth + 1);
    }
  };
  walkWorkspace(workspaceRoot, 0);

  const discovered: FlutterTargetOption[] = [];
  for (const projectAbsDir of flutterDirs) {
    const relDir = path.relative(workspaceRoot, projectAbsDir).replace(/\\\\/g, '/') || '.';
    const entries = collectDartEntrypoints(projectAbsDir, relDir);
    if (entries.length > 0) discovered.push(...entries);
    else discovered.push({ id: \`\${relDir}::lib/main.dart\`, projectDir: relDir, targetFile: 'lib/main.dart', label: formatTargetLabel(relDir, 'lib/main.dart') });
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

${
  config.enableAutoReload
    ? `function startAutoReloadWatch(worktreeRoot: string) {
  fsWatcher?.close();
  const libDir = path.join(worktreeRoot, 'lib');
  if (!fs.existsSync(libDir)) return;

  fsWatcher = fs.watch(libDir, { recursive: true }, (_event, filename) => {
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
        sendRpc(buildRestartCommand(rpcSeq++, session.appId, false, 'agent-auto-reload'));
      } else if (action === 'hot-restart' && session.appId) {
        sendRpc(buildRestartCommand(rpcSeq++, session.appId, true, 'structural-change'));
      }
    }, 400);
  });
}`
    : `// Auto-reload file watch disabled by configuration`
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
      // ignore
    }
    return toJsonSafe({ session, logs, devices, targets });
  });

  orca.panels.handle('flutter.selectTarget', async (payload) => {
    try {
      const { root } = await resolveWorkspacePath(orca);
      syncSelectedTarget(discoverFlutterTargets(root), payload?.targetId);
    } catch {
      // ignore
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
    const selected = syncSelectedTarget(discoverFlutterTargets(root), payload?.targetId);
    const projectDir = selected?.projectDir || session.projectDir || '.';
    const targetFile = selected?.targetFile || session.targetFile || 'lib/main.dart';
    const projectAbsDir = path.resolve(root, projectDir);

    session.worktreeBranch = branch;
    session.deviceId = typeof payload?.deviceId === 'string' && payload.deviceId ? payload.deviceId : session.deviceId;
    session.appId = null;
    stopRequested = false;

    if (!fs.existsSync(path.join(projectAbsDir, 'pubspec.yaml'))) {
      session.status = 'error';
      session.statusMessage = \`No pubspec.yaml found in \${projectAbsDir}\`;
      pushLog(classifyFlutterLog(\`Error: No pubspec.yaml found under "\${projectAbsDir}" (\${rootSource}).\`, nowTime(), makeLogId('err'), { forceError: true, defaultCategory: 'Workspace' }));
      broadcastState(orca);
      return toJsonSafe({ ok: false, branch: session.worktreeBranch, session, logs, devices, targets });
    }

    const runtime = resolveFlutterRuntime(projectAbsDir, root);
    const runArgs = buildFlutterRunArgs(session.deviceId, targetFile);
    session.status = 'starting';
    session.statusMessage = \`Launching \${targetFile}...\`;
    pushLog(classifyFlutterLog(\`[start] cwd=\${projectAbsDir} (\${rootSource}) | cmd=\${runtime.bin} \${runArgs.join(' ')}\`, nowTime(), makeLogId('start'), { defaultCategory: 'Launch' }));

    const proc = spawn(runtime.bin, runArgs, {
      cwd: projectAbsDir,
      env: runtime.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    activeProcess = proc;
${config.enableAutoReload ? '    startAutoReloadWatch(projectAbsDir);' : ''}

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
          session.statusMessage = \`Attached appId \${session.appId}\`;
          changed = true;
        } else if (evt.event === 'app.progress' && typeof evt.params?.message === 'string') {
          session.statusMessage = evt.params.message;
          lastOutputLine = evt.params.message;
          pushLog(classifyFlutterLog(evt.params.message, nowTime(), makeLogId('prog'), { defaultCategory: 'Progress' }));
          changed = true;
        } else if (evt.event === 'app.debugPort' && evt.params?.wsUri) {
          session.wsUri = String(evt.params.wsUri);
          changed = true;
        } else if (evt.event === 'app.started') {
          session.status = 'running';
          session.statusMessage = \`Running \${targetFile}\`;
          pushLog(classifyFlutterLog(\`App started (\${targetFile})\`, nowTime(), makeLogId('started'), { defaultCategory: 'Session' }));
          changed = true;
        } else if (evt.event === 'app.log' && typeof evt.params?.log === 'string') {
          lastOutputLine = evt.params.log.trim();
          pushLog(classifyFlutterLog(evt.params.log, nowTime(), makeLogId('log'), evt.params.error ? { forceError: true, defaultCategory: 'Flutter Error' } : undefined));
          changed = true;
        } else if (evt.event === 'app.stop') {
          const stopErr = typeof evt.params?.error === 'string' ? evt.params.error : '';
          if (stopErr || session.status === 'starting') {
            session.status = 'error';
            session.statusMessage = stopErr || lastOutputLine || 'Flutter stopped before app started';
            pushLog(classifyFlutterLog(session.statusMessage, nowTime(), makeLogId('stop'), { forceError: true, defaultCategory: 'Session' }));
          } else {
            session.status = 'idle';
            session.statusMessage = 'Session stopped';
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
      pushLog(classifyFlutterLog(trimmed, nowTime(), makeLogId('err'), { defaultCategory: 'Stderr' }));
      broadcastState(orca);
    });

    proc.on('error', (err) => {
      if (activeProcess !== proc) return;
      session.status = 'error';
      session.appId = null;
      session.statusMessage = \`Failed to spawn "\${runtime.bin}": \${err.message}\`;
      activeProcess = null;
      pushLog(classifyFlutterLog(\`Error: \${err.message}\`, nowTime(), makeLogId('err'), { forceError: true, defaultCategory: 'Flutter CLI' }));
      broadcastState(orca);
    });

    proc.on('exit', (code, signal) => {
      if (activeProcess !== proc) return;
      const failed = !stopRequested && (code !== 0 || session.status === 'starting');
      if (failed) {
        session.status = 'error';
        const reason = lastOutputLine ? \`flutter exited (code=\${code ?? 'null'}): \${lastOutputLine}\` : \`flutter run exited (code=\${code ?? 'null'}, signal=\${signal ?? 'none'})\`;
        session.statusMessage = reason;
        pushLog(classifyFlutterLog(reason, nowTime(), makeLogId('exit'), { forceError: true, defaultCategory: 'Exit' }));
      } else if (session.status !== 'error') {
        session.status = 'idle';
        session.statusMessage = stopRequested ? 'Stopped by user' : 'Flutter session ended';
      }
      session.appId = null;
      activeProcess = null;
      stopRequested = false;
      broadcastState(orca);
    });

    return toJsonSafe({ ok: true, branch: session.worktreeBranch, session, logs, devices, targets });
  });

  orca.panels.handle('flutter.stop', () => {
    stopRequested = true;
    fsWatcher?.close();
    activeProcess?.kill('SIGTERM');
    activeProcess = null;
    session.status = 'idle';
    session.statusMessage = 'Stopped by user';
    session.appId = null;
    return toJsonSafe({ ok: true, session, logs, devices, targets });
  });

  orca.panels.handle('flutter.reload', (payload) => {
    if (!session.appId) return toJsonSafe({ ok: false, session, logs, devices, targets });
    const fullRestart = Boolean(payload?.fullRestart);
    return toJsonSafe({ ok: sendRpc(buildRestartCommand(rpcSeq++, session.appId, fullRestart, 'toolbar')), session, logs, devices, targets });
  });

  orca.panels.handle('flutter.toggleExtension', (payload) => {
    if (!session.appId) return toJsonSafe({ ok: false, session, logs, devices, targets });
    const ext = String(payload?.extension || '');
    const params = (payload?.params as Record<string, unknown>) || {};
    const ok = sendRpc(buildServiceExtensionCommand(rpcSeq++, session.appId, ext, params));
    if (ext === 'ext.flutter.debugPaint') session.debugPaint = Boolean(params.enabled);
    if (ext === 'ext.flutter.inspector.show') session.inspectMode = Boolean(params.enabled);
    if (ext === 'ext.flutter.timeDilation') session.slowAnimations = Number(params.timeDilation) > 1;
    if (ext === 'ext.flutter.brightnessOverride') session.darkModeOverride = params.value === 'Brightness.dark';
    return toJsonSafe({ ok, session, logs, devices, targets });
  });
${
  config.enableWidgetInspectPrompt
    ? `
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
      title: '${displayName}',
      body: '未检测到终端会话，已生成修复上下文供复制到原生对话。',
    });
    return toJsonSafe({ ok: true, mode: 'clipboard', prompt });
  });`
    : ''
}
}
`;

  const panelTsx = `import {
  atom,
  h,
  on,
  plugin,
  read,
  set,
  ui,
  Badge,
  Button,
  Card,
  Row,
  Select,
  Stack,
  Switch,
  Text,
  type PanelContext,
} from 'orca';
import type { FlutterDeviceOption, FlutterLogEntry, FlutterSessionState, FlutterTargetOption } from './flutterMachine';

const FALLBACK_DEVICES: FlutterDeviceOption[] = [
  { id: 'auto', label: 'Auto (Booted Simulator)' },
  { id: 'ios', label: 'iOS Simulator' },
  { id: 'macos', label: 'macOS Desktop' },
  { id: 'chrome', label: 'Chrome (Web)' },
];

const sessionAtom = atom<FlutterSessionState>('${slug}.session', {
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
});

const logsAtom = atom<FlutterLogEntry[]>('${slug}.logs', []);
const devicesAtom = atom<FlutterDeviceOption[]>('${slug}.devices', []);
const targetsAtom = atom<FlutterTargetOption[]>('${slug}.targets', []);
const activeTabAtom = atom<string>('${slug}.tab', 'toolbar');
const noticeAtom = atom<string>('${slug}.notice', '');

interface WorkerPayload {
  session?: FlutterSessionState;
  logs?: FlutterLogEntry[];
  devices?: FlutterDeviceOption[];
  targets?: FlutterTargetOption[];
  mode?: string;
}

function applyWorkerPayload(res?: WorkerPayload | null) {
  if (res?.session) set(sessionAtom, res.session);
  if (Array.isArray(res?.logs)) set(logsAtom, res.logs);
  if (Array.isArray(res?.devices) && res.devices.length > 0) set(devicesAtom, res.devices);
  if (Array.isArray(res?.targets)) set(targetsAtom, res.targets);
}

async function callWorker(action: string, params: Record<string, unknown> = {}) {
  const res = (await plugin.request(action, params, { timeoutMs: 15000 })) as WorkerPayload;
  applyWorkerPayload(res);
  return res;
}

export function setup(ctx: PanelContext) {
  void callWorker('flutter.getState');
  ctx.subscriptions.push(
    on('workspace.changed', () => {
      void callWorker('flutter.getState');
    }),
    plugin.on('flutter.state', (payload) => {
      applyWorkerPayload(payload as WorkerPayload);
    })
  );
}

export default function ${displayName.replace(/[^A-Za-z0-9]/g, '') || 'OrcaFlutter'}Panel() {
  const state = read(sessionAtom);
  const logs = read(logsAtom);
  const detectedDevices = read(devicesAtom);
  const detectedTargets = read(targetsAtom);
  const tab = read(activeTabAtom);
  const notice = read(noticeAtom);
  const isRunning = state.status === 'running' || state.status === 'reloading';
  const issues = logs.filter((item) => item.severity === 'error' || item.severity === 'warning');
  const deviceOptions = [
    { label: 'Auto (Booted Simulator)', value: 'auto' },
    ...(detectedDevices.length > 0
      ? detectedDevices.map((d) => ({ label: d.label, value: d.id }))
      : FALLBACK_DEVICES.filter((d) => d.id !== 'auto').map((d) => ({ label: d.label, value: d.id }))),
  ];
  const targetOptions =
    detectedTargets.length > 0
      ? detectedTargets.map((t) => ({ label: t.label, value: t.id }))
      : [{ label: state.targetFile || 'lib/main.dart', value: state.targetId || '.::lib/main.dart' }];

  const togglesCard = (
    <Card>
      <Stack gap="sm">
        <Switch
          label="Widget Inspector"
          checked={state.inspectMode}
          disabled={!isRunning}
          onChange={(enabled: boolean) =>
            callWorker('flutter.toggleExtension', {
              extension: 'ext.flutter.inspector.show',
              params: { enabled },
            })
          }
        />
        <Switch
          label="Debug Paint"
          checked={state.debugPaint}
          disabled={!isRunning}
          onChange={(enabled: boolean) =>
            callWorker('flutter.toggleExtension', {
              extension: 'ext.flutter.debugPaint',
              params: { enabled },
            })
          }
        />
        <Switch
          label="Slow Animations"
          checked={state.slowAnimations}
          disabled={!isRunning}
          onChange={(enabled: boolean) =>
            callWorker('flutter.toggleExtension', {
              extension: 'ext.flutter.timeDilation',
              params: { timeDilation: enabled ? 5.0 : 1.0 },
            })
          }
        />
${
  config.enableEnvOverrides
    ? `        <Switch
          label="Dark Brightness"
          checked={state.darkModeOverride}
          disabled={!isRunning}
          onChange={(enabled: boolean) =>
            callWorker('flutter.toggleExtension', {
              extension: 'ext.flutter.brightnessOverride',
              params: { value: enabled ? 'Brightness.dark' : 'Brightness.light' },
            })
          }
        />`
    : ''
}
      </Stack>
    </Card>
  );

  const diagnosticsContent = (
    <Stack gap="sm">
      {notice ? <Text size="xs" tone="accent">{notice}</Text> : null}
      {issues.length === 0 ? (
        <Card>
          <Text muted>No runtime exceptions or RenderFlex overflows detected.</Text>
        </Card>
      ) : (
        issues.slice(0, 6).map((entry) => (
          <Card key={entry.id}>
            <Stack gap="xs">
              <Row justify="between" align="center">
                <Badge tone={entry.severity === 'error' ? 'danger' : 'warning'}>{entry.category}</Badge>
                <Text size="xs" muted>{entry.timestamp}</Text>
              </Row>
              <Text size="sm">{entry.message}</Text>
${
  config.enableWidgetInspectPrompt
    ? `              <Button
                variant="outline"
                tone="accent"
                onPress={async () => {
                  const res = await callWorker('flutter.askAgent', { entry });
                  set(noticeAtom, res?.mode === 'terminal' ? '已注入当前 Orca 终端输入框' : '未检测到终端会话，请查看通知');
                }}
              >
                发送到 Orca 终端对话
              </Button>`
    : ''
}
            </Stack>
          </Card>
        ))
      )}
    </Stack>
  );

  const logsContent = (
    <Stack gap="sm">
      <Row justify="between" align="center">
        <Text size="xs" muted>{\`Showing latest \${Math.min(logs.length, 25)} of \${logs.length} lines\`}</Text>
        <Button variant="ghost" size="sm" disabled={logs.length === 0} onPress={() => callWorker('flutter.clearLogs')}>
          Clear
        </Button>
      </Row>
      {logs.length === 0 ? (
        <Card>
          <Text muted>No Flutter CLI output yet. Click Run to inspect startup and runtime logs.</Text>
        </Card>
      ) : (
        logs.slice(0, 25).map((entry) => (
          <Card key={entry.id}>
            <Stack gap="xs">
              <Row justify="between" align="center">
                <Badge tone={entry.severity === 'error' ? 'danger' : entry.severity === 'warning' ? 'warning' : 'neutral'}>{entry.category}</Badge>
                <Text size="xs" muted>{entry.timestamp}</Text>
              </Row>
              <Text size="xs">{entry.message}</Text>
            </Stack>
          </Card>
        ))
      )}
    </Stack>
  );

  const sectionTabs =
    ui.has('Tabs') && ui.has('Tab') ? (
      h(
        'Tabs',
        {
          label: 'Flutter Panel Sections',
          value: tab,
          onChange: (next: string) => set(activeTabAtom, next),
        },
        h('Tab', { value: 'toolbar', label: 'Debug Toggles' }, togglesCard),
        h('Tab', { value: 'logs', label: \`Logs (\${logs.length})\` }, logsContent),
        h('Tab', { value: 'issues', label: \`Diagnostics (\${issues.length})\` }, diagnosticsContent)
      )
    ) : (
      <Stack gap="sm">
        <Row gap="xs">
          <Button
            variant={tab === 'toolbar' ? 'solid' : 'outline'}
            tone={tab === 'toolbar' ? 'accent' : 'neutral'}
            onPress={() => set(activeTabAtom, 'toolbar')}
          >
            Debug Toggles
          </Button>
          <Button
            variant={tab === 'logs' ? 'solid' : 'outline'}
            tone={tab === 'logs' ? 'accent' : 'neutral'}
            onPress={() => set(activeTabAtom, 'logs')}
          >
            {\`Logs (\${logs.length})\`}
          </Button>
          <Button
            variant={tab === 'issues' ? 'solid' : 'outline'}
            tone={tab === 'issues' ? 'accent' : 'neutral'}
            onPress={() => set(activeTabAtom, 'issues')}
          >
            {\`Diagnostics (\${issues.length})\`}
          </Button>
        </Row>
        {tab === 'toolbar' ? togglesCard : tab === 'logs' ? logsContent : diagnosticsContent}
      </Stack>
    );

  return (
    <Stack gap="md">
      <Card title={\`${displayName} · \${state.worktreeBranch}\`} description="v0.3.1 · Flutter Debug Companion">
        <Stack gap="sm">
          <Row justify="between" align="center">
            <Text weight="medium">Session</Text>
            <Badge tone={isRunning ? 'success' : 'neutral'}>{state.status}</Badge>
          </Row>
          {state.statusMessage ? (
            <Text size="xs" tone={state.status === 'error' ? 'danger' : undefined} muted={state.status !== 'error'}>
              {state.statusMessage}
            </Text>
          ) : null}

          <Select
            label="Run Entry"
            value={state.targetId}
            options={targetOptions}
            disabled={isRunning}
            onChange={(targetId: string) => void callWorker('flutter.selectTarget', { targetId })}
          />

          <Row gap="xs" align="center">
            <Select
              label="Target Device"
              labelHidden
              value={state.deviceId}
              options={deviceOptions}
              onChange={(deviceId: string) => set(sessionAtom, { ...state, deviceId })}
            />
            {!isRunning ? (
              <Button variant="solid" tone="accent" onPress={() => callWorker('flutter.run', { deviceId: state.deviceId, targetId: state.targetId })}>
                Run
              </Button>
            ) : (
              <Button variant="outline" tone="danger" onPress={() => callWorker('flutter.stop')}>
                Stop
              </Button>
            )}
          </Row>

          <Row gap="xs">
            <Button variant="solid" tone="accent" disabled={!isRunning} onPress={() => callWorker('flutter.reload', { fullRestart: false })}>
              Hot Reload
            </Button>
            <Button variant="outline" tone="neutral" disabled={!isRunning} onPress={() => callWorker('flutter.reload', { fullRestart: true })}>
              Hot Restart
            </Button>
            <Button variant="ghost" tone="neutral" onPress={() => callWorker('flutter.getState')}>
              Refresh
            </Button>
          </Row>
        </Stack>
      </Card>

      {sectionTabs}
    </Stack>
  );
}
`;

  const flutterMachineCode = `export type ReloadAction = 'hot-reload' | 'hot-restart' | 'pub-get' | 'build-runner' | 'ignore';
export type LogSeverity = 'info' | 'reload' | 'warning' | 'error';

export interface FlutterLogEntry {
  id: string;
  timestamp: string;
  severity: LogSeverity;
  category: string;
  message: string;
  fileRef?: string;
}

export interface FlutterTargetOption {
  id: string;
  projectDir: string;
  targetFile: string;
  label: string;
}

export interface FlutterSessionState {
  status: 'idle' | 'starting' | 'running' | 'reloading' | 'error';
  appId: string | null;
  deviceId: string;
  targetId: string;
  projectDir: string;
  targetFile: string;
  statusMessage: string;
  wsUri: string | null;
  worktreeBranch: string;
  debugPaint: boolean;
  inspectMode: boolean;
  slowAnimations: boolean;
  perfOverlay: boolean;
  darkModeOverride: boolean;
  textScale: number;
  lastReloadMs: number | null;
}

export function isFlutterPubspec(pubspecContent: string): boolean {
  return /(?:sdk:\\s*flutter|^\\s*flutter\\s*:)/m.test(pubspecContent);
}

export function hasDartMainFunction(dartSource: string): boolean {
  return /^(?:(?:Future\\s*<\\s*void\\s*>|void|dynamic)\\s+)?main\\s*\\(/m.test(dartSource);
}

export function formatTargetLabel(projectDir: string, targetFile: string): string {
  const normalizedDir = projectDir.replace(/\\\\/g, '/').replace(/\\/+$/, '');
  return !normalizedDir || normalizedDir === '.' ? targetFile : \`\${normalizedDir} · \${targetFile}\`;
}

export function sortFlutterTargets(targets: FlutterTargetOption[]): FlutterTargetOption[] {
  const rank = (t: FlutterTargetOption) => {
    const base = t.targetFile.split('/').pop()?.toLowerCase() ?? '';
    const fileRank = base === 'main.dart' ? 0 : base === 'main_dev.dart' ? 1 : base.startsWith('main_stag') ? 2 : base.startsWith('main') ? 3 : 4;
    return (t.projectDir === '.' || !t.projectDir ? 0 : 10) + fileRank;
  };
  return [...targets].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
}

export function buildFlutterRunArgs(deviceId: string, targetFile?: string): string[] {
  const args = ['run', '--machine'];
  const normalized = targetFile?.trim().replace(/\\\\/g, '/');
  if (normalized && normalized !== 'lib/main.dart') args.push('-t', normalized);
  if (deviceId && deviceId !== 'auto') args.push('-d', deviceId);
  return args;
}

export function parseMachineLine(line: string) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('[')) return [];
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x.event === 'string') : [];
  } catch {
    return [];
  }
}

export function classifyFileChange(filePath: string, changedContent?: string): ReloadAction {
  const normalized = filePath.replace(/\\\\/g, '/').toLowerCase();
  if (normalized.includes('/.dart_tool/') || normalized.includes('/build/') || normalized.endsWith('.log')) return 'ignore';
  if (normalized.endsWith('pubspec.yaml') || normalized.endsWith('pubspec.lock')) return 'pub-get';
  if (normalized.endsWith('.g.dart') || normalized.endsWith('.freezed.dart')) return 'ignore';
  if (changedContent && (changedContent.includes('@freezed') || changedContent.includes('@JsonSerializable') || changedContent.includes('@riverpod'))) {
    return 'build-runner';
  }
  if (normalized.endsWith('.dart')) {
    if (/\\/main(?:_[a-z0-9_]+)?\\.dart$/.test(normalized) || (changedContent && (/\\bvoid\\s+main\\s*\\(/.test(changedContent) || /\\binitState\\s*\\(/.test(changedContent)))) {
      return 'hot-restart';
    }
    return 'hot-reload';
  }
  if (normalized.includes('/assets/') || normalized.endsWith('.arb') || normalized.endsWith('.json')) return 'hot-restart';
  return 'ignore';
}

export function buildRestartCommand(requestId: number, appId: string, fullRestart: boolean, reason = 'agent-auto-sync') {
  return { id: requestId, method: 'app.restart', params: { appId, fullRestart, pause: false, reason } };
}

export function buildServiceExtensionCommand(requestId: number, appId: string, extensionMethod: string, params: Record<string, unknown>) {
  return { id: requestId, method: 'app.callServiceExtension', params: { appId, methodName: extensionMethod, params } };
}

export interface FlutterDeviceOption {
  id: string;
  label: string;
}

export function parseDevicesJson(rawOutput: string): FlutterDeviceOption[] {
  try {
    const parsed = JSON.parse(rawOutput);
    if (!Array.isArray(parsed)) return [];
    const options: FlutterDeviceOption[] = [];
    for (const item of parsed) {
      if (item && typeof item.id === 'string' && typeof item.name === 'string') {
        const platform = typeof item.targetPlatform === 'string' ? \` (\${item.targetPlatform})\` : '';
        options.push({ id: item.id, label: \`\${item.name}\${platform}\` });
      }
    }
    return options;
  } catch {
    return [];
  }
}

export function classifyFlutterLog(
  rawMessage: string,
  timestamp: string,
  id: string,
  options?: { forceError?: boolean; defaultCategory?: string }
): FlutterLogEntry {
  const fileMatch = rawMessage.match(/(lib\\/[^\\s:]+\\.dart:\\d+(?::\\d+)?)/);
  const fileRefProp = fileMatch?.[1] ? { fileRef: fileMatch[1] } : {};
  if (/RenderFlex overflowed by ([\\d.]+) pixels/i.test(rawMessage)) {
    return { id, timestamp, severity: 'warning', category: 'Layout Overflow', message: rawMessage.trim(), ...fileRefProp };
  }
  if (
    options?.forceError ||
    /EXCEPTION CAUGHT BY|Error:|Unhandled Exception|FAILURE:|Version solving failed|Target file .* not found|No supported devices|No pubspec\\.yaml found|Could not find|exited with code [1-9]/i.test(rawMessage)
  ) {
    return { id, timestamp, severity: 'error', category: options?.defaultCategory || 'Runtime Exception', message: rawMessage.trim(), ...fileRefProp };
  }
  if (/Reloaded \\d+ of \\d+ libraries|Restarted application/i.test(rawMessage)) {
    return { id, timestamp, severity: 'reload', category: 'Hot Sync', message: rawMessage.trim() };
  }
  return { id, timestamp, severity: 'info', category: options?.defaultCategory || 'Flutter', message: rawMessage.trim(), ...fileRefProp };
}

export function formatAgentFixPrompt(entry: FlutterLogEntry): string {
  const locationHint = entry.fileRef ? \`\\nLocation: \${entry.fileRef}\` : '';
  return [\`Please fix this Flutter \${entry.category.toLowerCase()} and trigger a hot reload:\${locationHint}\`, '', '\`\`\`text', entry.message, '\`\`\`'].join('\\n');
}
`;

  const mcpSnippet = config.enableDartMcp
    ? `
## Dart MCP Server
Installing and approving this plugin registers the official Dart MCP server under **Settings → MCP servers → From plugins** (\`dart mcp-server --force-roots-fallback\`). Requires Orca >= 1.4.276 and Dart SDK 3.9+. After install, enable it for the agents and workspaces that should call \`hot_reload\` and \`hot_restart\`. Disabling or uninstalling the plugin removes it.
`
    : '';

  const readme = `# ${displayName}

Orca ADE plugin (\`${slug}\`) providing a VS Code-style Flutter Debug Toolbar, Worktree-scoped file-watch Auto Hot Reload, and structured diagnostics.

## Quick Verification & Live Dev Watch
\`\`\`bash
orca plugin dev watch .   # Live reload & stream worker/panel logs into Orca without pushing to GitHub
orca plugin types
npm run typecheck
orca plugin check .
orca plugin test .
\`\`\`
${mcpSnippet}`;

  return [
    {
      path: 'orca-plugin.json',
      language: 'json',
      summary: 'Orca 插件清单（trusted-worker + Component Catalog 声明）',
      content: JSON.stringify(manifest, null, 2),
    },
    {
      path: 'src/panel.tsx',
      language: 'typescript',
      summary: 'Orca Component Catalog 面板（Debug Toolbar + 异常诊断）',
      content: panelTsx,
    },
    {
      path: 'src/worker.ts',
      language: 'typescript',
      summary: 'Orca Trusted Worker（托管 flutter run --machine 与防抖热重载）',
      content: workerTs,
    },
    {
      path: 'src/flutterMachine.ts',
      language: 'typescript',
      summary: '纯逻辑模块（JSON-RPC 协议解析、变更分类、VM Service 指令构造）',
      content: flutterMachineCode,
    },
    {
      path: 'package.json',
      language: 'json',
      summary: '插件构建、类型校验与 Orca 测试脚本',
      content: JSON.stringify(pkgJson, null, 2),
    },
    {
      path: 'tsconfig.json',
      language: 'json',
      summary: '继承 .orca/types/tsconfig.json 与 jsxImportSource=orca',
      content: JSON.stringify(tsconfig, null, 2),
    },
    {
      path: 'README.md',
      language: 'markdown',
      summary: '本地开发验证与 Dart MCP 联动说明',
      content: readme,
    },
  ];
}
