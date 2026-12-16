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

export interface MachineEvent {
  event: string;
  params?: Record<string, unknown>;
}

export interface MachineRpcRequest {
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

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

export function classifyFlutterLog(
  rawMessage: string,
  timestamp: string,
  id: string
): FlutterLogEntry {
  const overflowMatch = rawMessage.match(/RenderFlex overflowed by ([\d.]+) pixels/i);
  const fileMatch = rawMessage.match(/(lib\/[^\s:]+\.dart:\d+(?::\d+)?)/);

  if (overflowMatch) {
    return {
      id,
      timestamp,
      severity: 'warning',
      category: 'Layout Overflow',
      message: rawMessage.trim(),
      fileRef: fileMatch?.[1],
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
      fileRef: fileMatch?.[1],
    };
  }

  if (
    /Reloaded \d+ of \d+ libraries/i.test(rawMessage) ||
    /Restarted application/i.test(rawMessage)
  ) {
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
    fileRef: fileMatch?.[1],
  };
}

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
