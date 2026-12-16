export type ReloadAction =
  | 'hot-reload'
  | 'hot-restart'
  | 'pub-get'
  | 'build-runner'
  | 'ignore';

export type LogSeverity = 'info' | 'reload' | 'warning' | 'error';

export interface FlutterLogEntry {
  id: string;
  timestamp: string;
  severity: LogSeverity;
  category: string;
  message: string;
  fileRef?: string;
}

export interface FlutterSessionState {
  status: 'idle' | 'starting' | 'running' | 'reloading' | 'error';
  appId: string | null;
  deviceId: string;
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

export interface MachineEvent {
  event: string;
  params?: Record<string, unknown>;
}

export interface MachineRpcRequest {
  id: number;
  method: string;
  params?: Record<string, unknown>;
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
      normalized.endsWith('/main.dart') ||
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
        const platform = typeof item.targetPlatform === 'string' ? ` (${item.targetPlatform})` : '';
        options.push({ id: item.id, label: `${item.name}${platform}` });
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
  id: string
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

  if (
    /EXCEPTION CAUGHT BY/i.test(rawMessage) ||
    /Error:/i.test(rawMessage) ||
    /Unhandled Exception/i.test(rawMessage)
  ) {
    return {
      id,
      timestamp,
      severity: 'error',
      category: 'Runtime Exception',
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
    category: 'Flutter',
    message: rawMessage.trim(),
    ...fileRefProp,
  };
}

/**
 * Formats a concise, actionable prompt so the user can send a Flutter
 * diagnostic or selected Widget straight into the Orca Agent conversation.
 */
export function formatAgentFixPrompt(entry: FlutterLogEntry): string {
  const locationHint = entry.fileRef ? `\nLocation: ${entry.fileRef}` : '';
  return [
    `Please fix this Flutter ${entry.category.toLowerCase()} in the current worktree and trigger a hot reload after editing:${locationHint}`,
    '',
    '```text',
    entry.message,
    '```',
  ].join('\n');
}
