import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileRefToWorkspacePath, formatAgentFixPrompt, type FlutterLogEntry } from './flutterMachine';
import { dartCommandArgv, resolveFlutterRuntimeAsync } from './flutterRuntime';
import { devtoolsAppUrl } from './flutterVm';

export interface OrcaWorkerContext {
  host: HostCaller;
  panels: {
    handle: (action: string, handler: (payload?: Record<string, unknown>) => Promise<unknown> | unknown) => void;
    post?: (event: string, payload?: unknown) => void;
  };
}

export interface OrcaWorkspaceContext {
  workspaceId?: string;
  branch?: string;
  displayName?: string;
  terminals?: Array<{ id: string; title?: string }>;
}

export interface OrcaWorkspaceListResponse {
  workspaces?: Array<{
    id: string;
    path: string;
    branch: string | null;
  }>;
}

interface HostCaller {
  call: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

export interface AgentHandoff {
  workspaceId: string;
  terminalId?: string;
  projectDir: string;
  workspaceRoot: string;
}

export function launchDevTools(wsUri: string, projectDir: string, workspaceRoot: string): Promise<boolean> {
  const appUrl = devtoolsAppUrl(wsUri);
  if (!appUrl) return Promise.resolve(false);
  const projectAbsDir = path.resolve(workspaceRoot || process.cwd(), projectDir || '.');
  return resolveFlutterRuntimeAsync(projectAbsDir, workspaceRoot || projectAbsDir).then((runtime) => {
    const dart = dartCommandArgv(runtime, ['devtools', '--app-url', appUrl]);
    const child = spawn(dart.bin, dart.args, {
      cwd: projectAbsDir,
      env: runtime.env,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    return true;
  });
}

export async function deliverDiagnostic(
  host: HostCaller,
  entry: FlutterLogEntry,
  handoff: AgentHandoff
): Promise<{ ok: boolean; mode: 'agent' | 'terminal' | 'clipboard' | 'none'; prompt?: string }> {
  const prompt = formatAgentFixPrompt(entry);
  const filePath = entry.fileRef ? fileRefToWorkspacePath(handoff.projectDir, entry.fileRef) : '';
  if (filePath && handoff.workspaceId) {
    await host.call('editor.open', { workspaceId: handoff.workspaceId, path: filePath }).catch(() => undefined);
  }
  let agentTerminal = '';
  try {
    const listed = (await host.call('agents.list', handoff.workspaceId ? { workspaceId: handoff.workspaceId } : {})) as {
      agents?: Array<{ terminalId?: string | null; state?: string }>;
    };
    const agents = listed.agents ?? [];
    const active =
      agents.find((agent) => agent.terminalId && (agent.state === 'working' || agent.state === 'waiting' || agent.state === 'blocked')) ??
      agents.find((agent) => agent.terminalId);
    agentTerminal = active?.terminalId ?? '';
  } catch {
    agentTerminal = '';
  }
  if (agentTerminal) {
    await host.call('terminal.sendText', { terminalId: agentTerminal, text: prompt, enter: true });
    return { ok: true, mode: 'agent', prompt };
  }
  if (handoff.terminalId) {
    await host.call('terminal.sendText', { terminalId: handoff.terminalId, text: prompt, enter: false });
    return { ok: true, mode: 'terminal', prompt };
  }
  await host.call('notifications.show', {
    title: 'OrcaFlutter',
    body: '未检测到 agent 会话，已生成修复上下文供复制到对话。',
  });
  return { ok: true, mode: 'clipboard', prompt };
}
