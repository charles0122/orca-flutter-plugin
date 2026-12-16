import {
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
import type { FlutterLogEntry, FlutterSessionState } from './flutterMachine';

const sessionAtom = atom<FlutterSessionState>('flutter-orca.session', {
  status: 'idle',
  appId: null,
  deviceId: 'ios-sim',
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

const logsAtom = atom<FlutterLogEntry[]>('flutter-orca.logs', []);
const activeTabAtom = atom<string>('flutter-orca.tab', 'toolbar');
const noticeAtom = atom<string>('flutter-orca.notice', '');

async function callWorker(action: string, params: Record<string, unknown> = {}) {
  const res = (await plugin.request(action, params, { timeoutMs: 15000 })) as {
    session?: FlutterSessionState;
    logs?: FlutterLogEntry[];
    mode?: string;
  };
  if (res?.session) set(sessionAtom, res.session);
  if (Array.isArray(res?.logs)) set(logsAtom, res.logs);
  return res;
}

export function setup(ctx: PanelContext) {
  void callWorker('flutter.getState');
  ctx.subscriptions.push(
    on('workspace.changed', () => {
      void callWorker('flutter.getState');
    })
  );
}

export default function OrcaFlutterPanel() {
  const state = read(sessionAtom);
  const logs = read(logsAtom);
  const tab = read(activeTabAtom);
  const notice = read(noticeAtom);
  const isRunning = state.status === 'running' || state.status === 'reloading';
  const issues = logs.filter((item) => item.severity === 'error' || item.severity === 'warning');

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
          label="Debug Paint (Layout Bounds)"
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
          label="Slow Animations (5x)"
          checked={state.slowAnimations}
          disabled={!isRunning}
          onChange={(enabled: boolean) =>
            callWorker('flutter.toggleExtension', {
              extension: 'ext.flutter.timeDilation',
              params: { timeDilation: enabled ? 5.0 : 1.0 },
            })
          }
        />
        <Switch
          label="Dark Brightness Override"
          checked={state.darkModeOverride}
          disabled={!isRunning}
          onChange={(enabled: boolean) =>
            callWorker('flutter.toggleExtension', {
              extension: 'ext.flutter.brightnessOverride',
              params: { value: enabled ? 'Brightness.dark' : 'Brightness.light' },
            })
          }
        />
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
                <Badge tone={entry.severity === 'error' ? 'danger' : 'warning'}>
                  {entry.category}
                </Badge>
                <Text size="xs" muted>{entry.timestamp}</Text>
              </Row>
              <Text size="sm">{entry.message}</Text>
              <Button
                variant="outline"
                tone="accent"
                onPress={async () => {
                  const res = await callWorker('flutter.askAgent', { entry });
                  if (res?.mode === 'terminal') {
                    set(noticeAtom, '已注入当前 Orca 终端输入框');
                  } else {
                    set(noticeAtom, '未检测到终端会话，请查看通知或手动粘贴');
                  }
                }}
              >
                发送到 Orca 终端对话
              </Button>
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
        h('Tab', { value: 'issues', label: `Diagnostics (${issues.length})` }, diagnosticsContent)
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
            variant={tab === 'issues' ? 'solid' : 'outline'}
            tone={tab === 'issues' ? 'accent' : 'neutral'}
            onPress={() => set(activeTabAtom, 'issues')}
          >
            {`Diagnostics (${issues.length})`}
          </Button>
        </Row>
        {tab === 'toolbar' ? togglesCard : diagnosticsContent}
      </Stack>
    );

  return (
    <Stack gap="md">
      <Card title={`OrcaFlutter · ${state.worktreeBranch}`} description="Flutter Debug Companion">
        <Stack gap="sm">
          <Row justify="between" align="center">
            <Text weight="medium">Session</Text>
            <Badge tone={isRunning ? 'success' : 'neutral'}>{state.status}</Badge>
          </Row>

          <Row gap="xs" align="center">
            <Select
              label="Target Device"
              labelHidden
              value={state.deviceId}
              options={[
                { label: 'iOS Simulator', value: 'ios-sim' },
                { label: 'Android Emulator', value: 'android-emu' },
                { label: 'macOS Desktop', value: 'macos' },
              ]}
              onChange={(deviceId: string) => set(sessionAtom, { ...state, deviceId })}
            />
            {!isRunning ? (
              <Button
                variant="solid"
                tone="accent"
                onPress={() => callWorker('flutter.run', { deviceId: state.deviceId })}
              >
                Run
              </Button>
            ) : (
              <Button
                variant="outline"
                tone="danger"
                onPress={() => callWorker('flutter.stop')}
              >
                Stop
              </Button>
            )}
          </Row>

          <Row gap="xs">
            <Button
              variant="solid"
              tone="accent"
              disabled={!isRunning}
              onPress={() => callWorker('flutter.reload', { fullRestart: false })}
            >
              Hot Reload
            </Button>
            <Button
              variant="outline"
              tone="neutral"
              disabled={!isRunning}
              onPress={() => callWorker('flutter.reload', { fullRestart: true })}
            >
              Hot Restart
            </Button>
            <Button
              variant="ghost"
              tone="neutral"
              onPress={() => callWorker('flutter.getState')}
            >
              Refresh
            </Button>
          </Row>
        </Stack>
      </Card>

      {sectionTabs}
    </Stack>
  );
}
