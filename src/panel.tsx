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
import type {
  FlutterDeviceOption,
  FlutterLogEntry,
  FlutterSessionState,
  FlutterTargetOption,
} from './flutterMachine';

const FALLBACK_DEVICES: FlutterDeviceOption[] = [
  { id: 'auto', label: 'Auto (Booted Simulator)' },
  { id: 'ios', label: 'iOS Simulator' },
  { id: 'macos', label: 'macOS Desktop' },
  { id: 'chrome', label: 'Chrome (Web)' },
];

const sessionAtom = atom<FlutterSessionState>('flutter-orca.session', {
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

const logsAtom = atom<FlutterLogEntry[]>('flutter-orca.logs', []);
const devicesAtom = atom<FlutterDeviceOption[]>('flutter-orca.devices', []);
const targetsAtom = atom<FlutterTargetOption[]>('flutter-orca.targets', []);
const activeTabAtom = atom<string>('flutter-orca.tab', 'toolbar');
const noticeAtom = atom<string>('flutter-orca.notice', '');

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

export default function OrcaFlutterPanel() {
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

  const logsContent = (
    <Stack gap="sm">
      <Row justify="between" align="center">
        <Text size="xs" muted>{`Showing latest ${Math.min(logs.length, 25)} of ${logs.length} lines`}</Text>
        <Button
          variant="ghost"
          size="sm"
          disabled={logs.length === 0}
          onPress={() => callWorker('flutter.clearLogs')}
        >
          Clear
        </Button>
      </Row>
      {logs.length === 0 ? (
        <Card>
          <Text muted>No Flutter CLI output yet. Click Run to inspect startup and runtime logs.</Text>
        </Card>
      ) : (
        logs.slice(0, 25).map((entry) => {
          const entryTone =
            entry.severity === 'error'
              ? 'danger'
              : entry.severity === 'warning'
              ? 'warning'
              : entry.severity === 'reload'
              ? 'success'
              : 'neutral';
          return (
            <Card key={entry.id}>
              <Stack gap="xs">
                <Row justify="between" align="center">
                  <Badge tone={entryTone}>{entry.category}</Badge>
                  <Text size="xs" muted>{entry.timestamp}</Text>
                </Row>
                <Text size="xs">{entry.message}</Text>
              </Stack>
            </Card>
          );
        })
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
        h('Tab', { value: 'logs', label: `Logs (${logs.length})` }, logsContent),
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
            variant={tab === 'logs' ? 'solid' : 'outline'}
            tone={tab === 'logs' ? 'accent' : 'neutral'}
            onPress={() => set(activeTabAtom, 'logs')}
          >
            {`Logs (${logs.length})`}
          </Button>
          <Button
            variant={tab === 'issues' ? 'solid' : 'outline'}
            tone={tab === 'issues' ? 'accent' : 'neutral'}
            onPress={() => set(activeTabAtom, 'issues')}
          >
            {`Diagnostics (${issues.length})`}
          </Button>
        </Row>
        {tab === 'toolbar' ? togglesCard : tab === 'logs' ? logsContent : diagnosticsContent}
      </Stack>
    );

  const badgeTone =
    state.status === 'running'
      ? 'success'
      : state.status === 'error'
      ? 'danger'
      : state.status === 'starting' || state.status === 'reloading'
      ? 'warning'
      : 'neutral';

  return (
    <Stack gap="md">
      <Card title={`OrcaFlutter · ${state.worktreeBranch}`} description="v0.3.1 · Flutter Debug Companion for Orca Simulator">
        <Stack gap="sm">
          <Row justify="between" align="center">
            <Text weight="medium">Session</Text>
            <Badge tone={badgeTone}>{state.status}</Badge>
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
              <Button
                variant="solid"
                tone="accent"
                onPress={() =>
                  callWorker('flutter.run', {
                    deviceId: state.deviceId,
                    targetId: state.targetId,
                  })
                }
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
