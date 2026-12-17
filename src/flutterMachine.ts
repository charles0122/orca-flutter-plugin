export type ReloadAction =
  | 'hot-reload'
  | 'hot-restart'
  | 'pub-get'
  | 'build-runner'
  | 'full-restart'
  | 'ignore';

/** Directories a running debug session watches, relative to the Flutter project. */
export const FLUTTER_WATCH_DIRS = [
  'lib',
  'assets',
  'l10n',
  'android/app/src',
  'ios/Runner',
  'macos/Runner',
  'linux/runner',
  'windows/runner',
] as const;

const TEXT_SCALES = [1, 1.5, 2] as const;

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

export type FlutterStatus = 'idle' | 'starting' | 'running' | 'reloading' | 'error';
export type FlutterRunMode = 'debug' | 'profile' | 'release';

/**
 * One source of truth for which debug toolbar controls can act right now.
 * `running` — the app is attached and accepts restart / service-extension calls;
 * `starting` — a flutter run is in flight; `busy` covers starting and reloading.
 * Profile and release builds cannot hot reload or take service extensions.
 */
export function getToolbarAvailability(status: FlutterStatus, mode: FlutterRunMode = 'debug') {
  const running = status === 'running';
  const busy = status === 'starting' || status === 'reloading';
  const debug = mode === 'debug';
  return {
    canRun: status === 'idle' || status === 'error',
    canStop: busy || running,
    canReload: running && debug,
    canToggleExtension: running && debug,
    canEditConfig: !busy && !running,
  };
}

export interface FlutterSessionState {
  status: FlutterStatus;
  appId: string | null;
  deviceId: string;
  targetId: string;
  projectDir: string;
  targetFile: string;
  statusMessage: string;
  wsUri: string | null;
  worktreeBranch: string;
  /** Branch launched onto the simulator currently in view. Empty when that device is idle. */
  runningBranch: string;
  /** Project directory of that launch, relative to the workspace. Empty when idle. */
  runningProject: string;
  runMode: FlutterRunMode;
  /** UDID of the simulator Orca has attached, when the device choice is Auto. */
  followedDeviceId: string;
  debugPaint: boolean;
  inspectMode: boolean;
  slowAnimations: boolean;
  perfOverlay: boolean;
  darkModeOverride: boolean;
  textScale: number;
  lastReloadMs: number | null;
  /** FVM-pinned Flutter version for the current run entry; empty when not using FVM. */
  flutterSdkVersion: string;
  /** Set when the Flutter binary used to run is not the project's FVM pin. */
  sdkMismatch: string;
  /** A native file changed; hot reload will not show it until the next Run. */
  needsFullRestart: boolean;
}

export interface MachineEvent {
  event: string;
  params?: Record<string, unknown>;
}

export interface MachineRpcRequest {
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

export function isFlutterPubspec(pubspecContent: string): boolean {
  return /(?:sdk:\s*flutter|^\s*flutter\s*:)/m.test(pubspecContent);
}

/** Strip comments before lightweight `main` heuristics (not a full Dart lexer). */
export function stripDartCommentsForScan(dartSource: string): string {
  return dartSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

/** File names Flutter / flavor projects typically use as entrypoints. */
export function isDartEntrypointBasename(fileName: string): boolean {
  const base = fileName.toLowerCase();
  if (base === 'main.dart') return true;
  // main_dev.dart, main-prod.dart, main.cn.dart, etc.
  return /^main([._-][a-z0-9_-]+)+\.dart$/i.test(fileName);
}

export function hasDartMainFunction(dartSource: string): boolean {
  const stripped = stripDartCommentsForScan(dartSource);
  return /(?:^|\n)\s*(?:@[\w.]+(?:\([^)]*\))?\s*)*(?:Future\s*<[^>]+>\s+|(?:void|dynamic|Never)\s+)?main\s*\(/m.test(
    stripped
  );
}

export function buildFlutterTargetOption(projectDirRel: string, targetFile: string): FlutterTargetOption {
  const normalizedFile = targetFile.replace(/\\/g, '/');
  return {
    id: `${projectDirRel}::${normalizedFile}`,
    projectDir: projectDirRel,
    targetFile: normalizedFile,
    label: formatTargetLabel(projectDirRel, normalizedFile),
  };
}

/** Dedupe targets by id while preserving first occurrence order. */
export function mergeFlutterTargetLists(...groups: FlutterTargetOption[][]): FlutterTargetOption[] {
  const seen = new Set<string>();
  const merged: FlutterTargetOption[] = [];
  for (const group of groups) {
    for (const target of group) {
      if (seen.has(target.id)) continue;
      seen.add(target.id);
      merged.push(target);
    }
  }
  return merged;
}

export function formatTargetLabel(projectDir: string, targetFile: string): string {
  const normalizedDir = projectDir.replace(/\\/g, '/').replace(/\/+$/, '');
  const file = targetFile.replace(/\\/g, '/').replace(/^lib\//, '');
  if (!normalizedDir || normalizedDir === '.') return file;
  return `${normalizedDir}/${file}`;
}

/** First real branch name. Never invents `main` when the workspace did not report one. */
export function pickWorkspaceBranch(sources: {
  git?: string | null;
  listed?: string | null;
  context?: string | null;
}): string {
  for (const value of [sources.git, sources.listed, sources.context]) {
    const name = value?.trim();
    if (name && name !== 'HEAD') return name;
  }
  return '';
}

function targetPriorityScore(target: FlutterTargetOption): number {
  const isRoot = target.projectDir === '.' || target.projectDir === '';
  const base = target.targetFile.split('/').pop()?.toLowerCase() ?? '';
  let fileRank = 4;
  if (base === 'main.dart') fileRank = 0;
  else if (base === 'main_dev.dart') fileRank = 1;
  else if (base === 'main_staging.dart' || base === 'main_stage.dart') fileRank = 2;
  else if (base === 'main_prod.dart') fileRank = 3;
  else if (base.startsWith('main')) fileRank = 3;
  return (isRoot ? 0 : 10) + fileRank;
}

export function sortFlutterTargets(targets: FlutterTargetOption[]): FlutterTargetOption[] {
  return [...targets].sort((a, b) => {
    const scoreDiff = targetPriorityScore(a) - targetPriorityScore(b);
    if (scoreDiff !== 0) return scoreDiff;
    return a.label.localeCompare(b.label);
  });
}

export interface FlutterRunOptions {
  mode?: FlutterRunMode;
  flavor?: string;
  dartDefines?: readonly string[];
  toolArgs?: readonly string[];
  appArgs?: readonly string[];
}

export function buildFlutterRunArgs(deviceId: string, targetFile?: string, options?: FlutterRunOptions): string[] {
  const args = ['run', '--machine'];
  if (options?.mode === 'profile') args.push('--profile');
  if (options?.mode === 'release') args.push('--release');
  const normalizedTarget = targetFile?.trim().replace(/\\/g, '/');
  if (normalizedTarget && normalizedTarget !== 'lib/main.dart') {
    args.push('-t', normalizedTarget);
  }
  if (deviceId && deviceId !== 'auto') {
    args.push('-d', deviceId);
  }
  const flavor = options?.flavor?.trim();
  if (flavor) args.push('--flavor', flavor);
  for (const define of options?.dartDefines ?? []) {
    const pair = define.trim();
    if (pair.includes('=')) args.push(`--dart-define=${pair}`);
  }
  for (const toolArg of options?.toolArgs ?? []) {
    if (toolArg.trim()) args.push(toolArg);
  }
  const appArgs = (options?.appArgs ?? []).filter((arg) => arg.trim());
  if (appArgs.length > 0) args.push('--', ...appArgs);
  return args;
}

export function splitDartDefines(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((part) => part.trim())
    .filter((part) => part.includes('='));
}

export function splitArgs(raw: string): string[] {
  return raw
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Auto follows Orca's attached simulator. An explicit device stays pinned. */
export function runSlotKey(deviceChoice: string, attachedUdid?: string | null): { key: string; flutterDeviceId: string } {
  if (deviceChoice && deviceChoice !== 'auto') {
    return { key: deviceChoice, flutterDeviceId: deviceChoice };
  }
  if (attachedUdid) return { key: attachedUdid, flutterDeviceId: attachedUdid };
  return { key: 'default', flutterDeviceId: 'auto' };
}

export interface EmulatorAttachment {
  worktreeId: string;
  deviceUdid: string;
  backend: string;
}

export function emulatorAttachments(sessions: unknown): EmulatorAttachment[] {
  if (!Array.isArray(sessions)) return [];
  const found: EmulatorAttachment[] = [];
  for (const item of sessions) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    if (typeof row.deviceUdid !== 'string' || !row.deviceUdid.trim()) continue;
    found.push({
      worktreeId: typeof row.worktreeId === 'string' ? row.worktreeId : '',
      deviceUdid: row.deviceUdid.trim(),
      backend: typeof row.backend === 'string' ? row.backend : '',
    });
  }
  return found;
}

export function attachmentForWorkspace(sessions: EmulatorAttachment[], workspacePath: string): EmulatorAttachment | null {
  const norm = workspacePath.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!norm) return sessions[0] ?? null;
  return (
    sessions.find((session) => {
      const id = session.worktreeId.replace(/\\/g, '/');
      return id === norm || id.endsWith(`::${norm}`);
    }) ?? null
  );
}

export interface LaunchPreset {
  name: string;
  targetFile?: string;
  /** Relative project directory from launch.json `cwd`. Empty means the workspace root. */
  projectDir?: string;
  mode: FlutterRunMode;
  flavor: string;
  dartDefines: string[];
  toolArgs: string[];
  appArgs: string[];
  deviceId?: string;
}

/** launch.json `cwd` / `${workspaceFolder}` paths, relative to the workspace. `.` stays empty. */
export function normalizeLaunchProjectDir(value: string): string {
  const dir = value
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\$\{workspaceFolder\}\/?/i, '')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '');
  if (!dir || dir === '.') return '';
  return dir;
}

export function parseJsonc(text: string): unknown {
  const stripped = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    .replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(stripped);
}

export function parseLaunchConfigurations(raw: unknown): LaunchPreset[] {
  if (!raw || typeof raw !== 'object') return [];
  const configs = (raw as { configurations?: unknown }).configurations;
  if (!Array.isArray(configs)) return [];
  const presets: LaunchPreset[] = [];
  for (const item of configs) {
    if (!item || typeof item !== 'object') continue;
    const config = item as Record<string, unknown>;
    if (config.request && config.request !== 'launch') continue;
    if (config.type && config.type !== 'dart') continue;
    if (typeof config.name !== 'string' || !config.name.trim()) continue;
    const mode: FlutterRunMode =
      config.flutterMode === 'profile' || config.flutterMode === 'release' ? config.flutterMode : 'debug';
    const defines: string[] = [];
    if (config.dartDefine && typeof config.dartDefine === 'object' && !Array.isArray(config.dartDefine)) {
      for (const [key, value] of Object.entries(config.dartDefine as Record<string, unknown>)) {
        defines.push(`${key}=${String(value)}`);
      }
    }
    const strings = (value: unknown) =>
      Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '') : [];
    const projectDir = typeof config.cwd === 'string' ? normalizeLaunchProjectDir(config.cwd) : '';
    presets.push({
      name: config.name.trim(),
      ...(typeof config.program === 'string' ? { targetFile: config.program.replace(/\\/g, '/') } : {}),
      ...(projectDir ? { projectDir } : {}),
      mode,
      flavor: typeof config.flavor === 'string' ? config.flavor.trim() : '',
      dartDefines: defines,
      toolArgs: strings(config.toolArgs),
      appArgs: strings(config.args),
      ...(typeof config.deviceId === 'string' && config.deviceId.trim() ? { deviceId: config.deviceId.trim() } : {}),
    });
  }
  return presets;
}

export interface FlutterRunRequest {
  deviceId: string;
  targetId: string;
  targetFile?: string;
  /** Flutter project directory relative to the workspace. Set when a launch preset uses `cwd`. */
  projectDir?: string;
  mode: FlutterRunMode;
  flavor: string;
  dartDefines: string;
  extraArgs: string;
}

export function resolveTargetIdForProgram(
  program: string | undefined,
  targets: FlutterTargetOption[],
  fallbackTargetId: string
): string {
  if (!program?.trim()) return fallbackTargetId;
  const normalized = program.trim().replace(/^\.\//, '').replace(/\\/g, '/');
  const match = targets.find(
    (target) => target.targetFile === normalized || target.id.endsWith(`::${normalized}`)
  );
  return match?.id ?? fallbackTargetId;
}

export function launchPresetExtraArgs(preset: LaunchPreset): string {
  const parts = [...preset.toolArgs];
  if (preset.appArgs.length > 0) parts.push('--', ...preset.appArgs);
  return parts.join(' ');
}

export function runConfigFromLaunchPreset(
  preset: LaunchPreset,
  targets: FlutterTargetOption[],
  fallback: { deviceId: string; targetId: string }
): FlutterRunRequest {
  const projectDir = preset.projectDir ? normalizeLaunchProjectDir(preset.projectDir) : '';
  let targetFile = preset.targetFile?.replace(/^\.\//, '').replace(/\\/g, '/');
  if (projectDir && targetFile?.startsWith(`${projectDir}/`)) {
    targetFile = targetFile.slice(projectDir.length + 1);
  }
  if (projectDir && !targetFile) targetFile = 'lib/main.dart';

  const matched = projectDir
    ? targets.find((target) => target.projectDir === projectDir && target.targetFile === (targetFile || 'lib/main.dart'))
    : undefined;
  const targetId = projectDir
    ? matched?.id ?? `${projectDir}::${targetFile || 'lib/main.dart'}`
    : resolveTargetIdForProgram(preset.targetFile, targets, fallback.targetId);

  return {
    deviceId: fallback.deviceId,
    targetId,
    ...(targetFile ? { targetFile } : {}),
    ...(projectDir ? { projectDir } : {}),
    mode: preset.mode,
    flavor: preset.flavor,
    dartDefines: preset.dartDefines.join(' '),
    extraArgs: launchPresetExtraArgs(preset),
  };
}

/** When VS Code launch.json presets exist, manual entry/mode rows stay hidden unless preset is `custom`. */
export function usesLaunchPresetControls(presets: LaunchPreset[], presetName: string): boolean {
  return presets.length > 0 && presetName !== 'custom';
}

export function buildFlutterRunRequest(input: {
  presets: LaunchPreset[];
  config: { mode: FlutterRunMode; flavor: string; dartDefines: string; extraArgs: string; preset: string };
  session: { deviceId: string; targetId: string };
  targets: FlutterTargetOption[];
}): FlutterRunRequest {
  const manual: FlutterRunRequest = {
    deviceId: input.session.deviceId,
    targetId: input.session.targetId,
    mode: input.config.mode,
    flavor: input.config.flavor,
    dartDefines: input.config.dartDefines,
    extraArgs: input.config.extraArgs,
  };
  if (!usesLaunchPresetControls(input.presets, input.config.preset)) return manual;
  const preset = input.presets.find((item) => item.name === input.config.preset);
  if (!preset) return manual;
  return runConfigFromLaunchPreset(preset, input.targets, input.session);
}

/**
 * Parses a raw line from `flutter run --machine` stdout.
 * Flutter emits JSON arrays like `[{"event":"app.start","params":{...}}]`.
 */
export function parseMachineLine(line: string): MachineEvent[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('[')) {
    return [];
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is MachineEvent =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as MachineEvent).event === 'string'
    );
  } catch {
    return [];
  }
}

/**
 * Classifies a changed file path and optional diff content into the safest,
 * fastest Flutter synchronization action for conversational Agent edits.
 */
export function classifyFileChange(
  filePath: string,
  changedContent?: string
): ReloadAction {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();

  if (
    normalized.includes('/.dart_tool/') ||
    normalized.includes('/build/') ||
    normalized.endsWith('.log')
  ) {
    return 'ignore';
  }

  if (normalized.endsWith('pubspec.yaml') || normalized.endsWith('pubspec.lock')) {
    return 'pub-get';
  }

  if (normalized.endsWith('.g.dart') || normalized.endsWith('.freezed.dart')) {
    return 'ignore';
  }

  if (isNativeSourcePath(normalized)) {
    return 'full-restart';
  }

  if (
    changedContent &&
    (changedContent.includes('@freezed') ||
      changedContent.includes('@JsonSerializable') ||
      changedContent.includes('@riverpod'))
  ) {
    return 'build-runner';
  }

  if (normalized.endsWith('.dart')) {
    if (
      /\/main(?:_[a-z0-9_]+)?\.dart$/.test(normalized) ||
      (changedContent &&
        (/\bvoid\s+main\s*\(/.test(changedContent) ||
          /\binitState\s*\(/.test(changedContent) ||
          /\benum\s+\w+/.test(changedContent)))
    ) {
      return 'hot-restart';
    }
    return 'hot-reload';
  }

  if (
    normalized.includes('/assets/') ||
    normalized.endsWith('.arb') ||
    normalized.endsWith('.json')
  ) {
    return 'hot-restart';
  }

  return 'ignore';
}

/**
 * Builds an `app.restart` JSON-RPC command for `flutter run --machine` stdin.
 */
export function buildRestartCommand(
  requestId: number,
  appId: string,
  fullRestart: boolean,
  reason = 'agent-auto-sync'
): MachineRpcRequest {
  return {
    id: requestId,
    method: 'app.restart',
    params: {
      appId,
      fullRestart,
      pause: false,
      reason,
    },
  };
}

/**
 * Builds a `app.callServiceExtension` JSON-RPC command for Flutter debug toggles.
 */
export function buildServiceExtensionCommand(
  requestId: number,
  appId: string,
  extensionMethod: string,
  params: Record<string, unknown>
): MachineRpcRequest {
  return {
    id: requestId,
    method: 'app.callServiceExtension',
    params: {
      appId,
      methodName: extensionMethod,
      params,
    },
  };
}

export interface FlutterDeviceOption {
  id: string;
  label: string;
}

/**
 * Parses `flutter devices --machine` JSON output into Select options.
 */
export function parseDevicesJson(rawOutput: string): FlutterDeviceOption[] {
  try {
    const parsed = JSON.parse(rawOutput);
    if (!Array.isArray(parsed)) return [];
    const options: FlutterDeviceOption[] = [];
    for (const item of parsed) {
      if (item && typeof item.id === 'string' && typeof item.name === 'string') {
        options.push({ id: item.id, label: item.name });
      }
    }
    return options;
  } catch {
    return [];
  }
}

/**
 * Detects Flutter runtime errors, RenderFlex overflows, or compilation issues
 * from `app.log` messages and classifies their severity.
 */
export function classifyFlutterLog(
  rawMessage: string,
  timestamp: string,
  id: string,
  options?: { forceError?: boolean; defaultCategory?: string }
): FlutterLogEntry {
  const overflowMatch = rawMessage.match(/RenderFlex overflowed by ([\d.]+) pixels/i);
  const fileMatch = rawMessage.match(/(lib\/[^\s:]+\.dart:\d+(?::\d+)?)/);
  const fileRefProp = fileMatch?.[1] ? { fileRef: fileMatch[1] } : {};

  if (overflowMatch) {
    return {
      id,
      timestamp,
      severity: 'warning',
      category: 'Layout Overflow',
      message: rawMessage.trim(),
      ...fileRefProp,
    };
  }

  const buildFailure =
    /^error\b/i.test(rawMessage) ||
    /(?:^|\s)error:/i.test(rawMessage) ||
    /could not build\b/i.test(rawMessage) ||
    /failed to build\b/i.test(rawMessage) ||
    /\bbuild failed\b/i.test(rawMessage) ||
    /target integrity\b/i.test(rawMessage);
  const streamCategory = options?.defaultCategory;
  const genericStream = !streamCategory || streamCategory === 'Stdout' || streamCategory === 'Stderr' || streamCategory === 'Flutter';

  if (
    options?.forceError ||
    buildFailure ||
    /EXCEPTION CAUGHT BY/i.test(rawMessage) ||
    /Error:/i.test(rawMessage) ||
    /Unhandled Exception/i.test(rawMessage) ||
    /FAILURE:/i.test(rawMessage) ||
    /Version solving failed/i.test(rawMessage) ||
    /Target file .* not found/i.test(rawMessage) ||
    /No supported devices/i.test(rawMessage) ||
    /No pubspec\.yaml found/i.test(rawMessage) ||
    /Could not find/i.test(rawMessage) ||
    /exited with code [1-9]/i.test(rawMessage)
  ) {
    return {
      id,
      timestamp,
      severity: 'error',
      category: buildFailure && genericStream ? 'Build' : streamCategory || 'Runtime Exception',
      message: rawMessage.trim(),
      ...fileRefProp,
    };
  }

  if (/^(?:warning|warn)\b/i.test(rawMessage.trim()) || /(?:^|\s)warning:/i.test(rawMessage)) {
    return {
      id,
      timestamp,
      severity: 'warning',
      category: genericStream ? 'Warning' : streamCategory || 'Warning',
      message: rawMessage.trim(),
      ...fileRefProp,
    };
  }

  if (/Reloaded \d+ of \d+ libraries/i.test(rawMessage) || /Restarted application/i.test(rawMessage)) {
    return {
      id,
      timestamp,
      severity: 'reload',
      category: 'Hot Sync',
      message: rawMessage.trim(),
    };
  }

  return {
    id,
    timestamp,
    severity: 'info',
    category: options?.defaultCategory || 'Flutter',
    message: rawMessage.trim(),
    ...fileRefProp,
  };
}

function isNativeSourcePath(normalized: string): boolean {
  if (
    normalized.includes('/build/') ||
    normalized.includes('/.gradle/') ||
    normalized.includes('/pods/') ||
    normalized.includes('/ephemeral/') ||
    normalized.includes('/.symlinks/')
  ) {
    return false;
  }
  const roots = ['android/', 'ios/', 'macos/', 'linux/', 'windows/', 'ohos/'];
  const inNativeTree = roots.some((root) => normalized.startsWith(root) || normalized.includes(`/${root}`));
  if (!inNativeTree) return false;
  return /\.(kt|kts|java|swift|m|mm|h|cc|cpp|gradle|plist|storyboard|xib|xml|cmake)$/.test(normalized);
}

/** Cycles 1 → 1.5 → 2 → 1 for the debug text-scale extension. */
export function nextTextScale(current: number): number {
  const index = TEXT_SCALES.findIndex((value) => Math.abs(value - current) < 0.01);
  const next = TEXT_SCALES[(index < 0 ? 0 : index + 1) % TEXT_SCALES.length];
  return next ?? 1;
}

/** Workspace-relative path for a diagnostic `lib/foo.dart:12:3` file ref. */
export function fileRefToWorkspacePath(projectDir: string, fileRef: string): string {
  const file = fileRef.split(':')[0]?.replace(/\\/g, '/').replace(/^\.\//, '') ?? '';
  if (!file) return '';
  const project = projectDir.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!project || project === '.') return file;
  return `${project}/${file}`;
}

/**
 * Formats a concise, actionable prompt so the user can send a Flutter
 * diagnostic or selected Widget straight into the Orca Agent conversation.
 */
export function formatAgentFixPrompt(entry: FlutterLogEntry): string {
  const locationHint = entry.fileRef ? `\nLocation: ${entry.fileRef}` : '';
  const followUp =
    entry.category === 'Native'
      ? 'This is a native change. Stop the app and run it again after editing.'
      : 'Trigger a hot reload after editing.';
  return [
    `Please fix this Flutter ${entry.category.toLowerCase()} in the current worktree. ${followUp}${locationHint}`,
    '',
    '```text',
    entry.message,
    '```',
  ].join('\n');
}
