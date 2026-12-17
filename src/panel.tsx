import {
  atom,
  on,
  plugin,
  read,
  set,
  ui,
  Badge,
  Box,
  Button,
  Card,
  Collapsible,
  EmptyState,
  IconButton,
  Input,
  Row,
  Select,
  Separator,
  Spinner,
  Stack,
  Text,
  type IconName,
  type PanelContext,
  type Tone,
} from 'orca';
import {
  buildFlutterRunRequest,
  formatTargetLabel,
  getToolbarAvailability,
  launchPresetExtraArgs,
  nextTextScale,
  resolveTargetIdForProgram,
  runConfigFromLaunchPreset,
  usesLaunchPresetControls,
  type FlutterDeviceOption,
  type FlutterLogEntry,
  type FlutterRunMode,
  type FlutterSessionState,
  type FlutterTargetOption,
  type LaunchPreset,
} from './flutterMachine';

const FALLBACK_DEVICES: FlutterDeviceOption[] = [
  { id: 'ios', label: 'iOS' },
  { id: 'macos', label: 'macOS' },
  { id: 'chrome', label: 'Chrome' },
];

/** Newest entries shown per list; the worker keeps 200. */
const MAX_VISIBLE = 25;

type Section = 'logs' | 'issues';

const sessionAtom = atom<FlutterSessionState>('flutter-orca.session', {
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
  flutterSdkVersion: '',
  sdkMismatch: '',
  needsFullRestart: false,
});

const logsAtom = atom<FlutterLogEntry[]>('flutter-orca.logs', []);
const devicesAtom = atom<FlutterDeviceOption[]>('flutter-orca.devices', []);
const targetsAtom = atom<FlutterTargetOption[]>('flutter-orca.targets', []);
const presetsAtom = atom<LaunchPreset[]>('flutter-orca.presets', []);

interface RunConfig {
  mode: FlutterRunMode;
  flavor: string;
  dartDefines: string;
  extraArgs: string;
  preset: string;
}

const runConfigAtom = atom<RunConfig>(
  'flutter-orca.run-config',
  { mode: 'debug', flavor: '', dartDefines: '', extraArgs: '', preset: '' },
  { persist: 'workspace' }
);
const sectionAtom = atom<Section>('flutter-orca.section', 'logs');
const panelOpenAtom = atom<boolean>('flutter-orca.panel-open', false);
const noticeAtom = atom<string>('flutter-orca.notice', '');
const pendingAtom = atom<string | null>('flutter-orca.pending', null);

interface WorkerPayload {
  rev?: number;
  session?: FlutterSessionState;
  logs?: FlutterLogEntry[];
  devices?: FlutterDeviceOption[];
  targets?: FlutterTargetOption[];
  launchPresets?: LaunchPreset[];
  mode?: string;
  ok?: boolean;
}

let seenRev = 0;

function applyWorkerPayload(res?: WorkerPayload | null) {
  if (!res) return;
  if (typeof res.rev === 'number') {
    if (res.rev < seenRev) return;
    seenRev = res.rev;
  }
  if (res.session) set(sessionAtom, res.session);
  if (Array.isArray(res.logs)) set(logsAtom, res.logs);
  if (Array.isArray(res.devices) && res.devices.length > 0) set(devicesAtom, res.devices);
  if (Array.isArray(res.targets)) set(targetsAtom, res.targets);
  if (Array.isArray(res.launchPresets)) {
    set(presetsAtom, res.launchPresets);
    if (res.launchPresets.length > 0) {
      const config = read(runConfigAtom);
      const presetStillValid =
        config.preset && config.preset !== 'custom' && res.launchPresets.some((item) => item.name === config.preset);
      if (!presetStillValid) {
        const first = res.launchPresets[0];
        const session = read(sessionAtom);
        const targets = read(targetsAtom);
        set(runConfigAtom, {
          mode: first.mode,
          flavor: first.flavor,
          dartDefines: first.dartDefines.join(' '),
          extraArgs: launchPresetExtraArgs(first),
          preset: first.name,
        });
        if (first.deviceId) {
          set(sessionAtom, { ...session, deviceId: first.deviceId });
        }
        if (first.targetFile) {
          const targetId = resolveTargetIdForProgram(first.targetFile, targets, session.targetId);
          if (targetId !== session.targetId) {
            set(sessionAtom, { ...read(sessionAtom), targetId });
          }
        }
      }
    }
  }
}

async function callWorker(action: string, params: Record<string, unknown> = {}) {
  const res = (await plugin.request(action, params, { timeoutMs: 15000 })) as WorkerPayload;
  applyWorkerPayload(res);
  return res;
}

/** Runs a worker action with the status glyph shown while it is in flight. */
async function runAction(kind: string, action: string, params: Record<string, unknown> = {}) {
  set(pendingAtom, kind);
  try {
    return await callWorker(action, params);
  } finally {
    set(pendingAtom, null);
  }
}

let focusedWorkspaceKey = '';

export function setup(ctx: PanelContext) {
  void callWorker('flutter.getState');
  ctx.subscriptions.push(
    on('workspace.changed', (event) => {
      const nextId = event.context?.workspaceId ?? '';
      const branch = event.context?.branch?.trim() ?? '';
      const current = read(sessionAtom);
      if (!event.context) {
        set(sessionAtom, { ...current, worktreeBranch: '' });
      } else if (branch && branch !== 'HEAD' && current.worktreeBranch !== branch) {
        set(sessionAtom, { ...current, worktreeBranch: branch });
      }
      const key = `${nextId}:${branch}`;
      if (key === focusedWorkspaceKey) return;
      focusedWorkspaceKey = key;
      void callWorker('flutter.getState');
    }),
    plugin.on('flutter.state', (payload) => {
      applyWorkerPayload(payload as WorkerPayload);
    })
  );
}

function severityTone(severity: FlutterLogEntry['severity']): Tone {
  if (severity === 'error') return 'danger';
  if (severity === 'warning') return 'warning';
  if (severity === 'reload') return 'success';
  return 'neutral';
}

/** Errors outrank warnings. A clean live session is success; idle and launching stay neutral. */
function sessionDotTone(status: FlutterSessionState['status'], logs: FlutterLogEntry[]): Tone {
  if (status === 'error' || logs.some((item) => item.severity === 'error')) return 'danger';
  if (logs.some((item) => item.severity === 'warning')) return 'warning';
  if (status === 'running' || status === 'reloading') return 'success';
  return 'neutral';
}

export default function OrcaFlutterPanel() {
  const state = read(sessionAtom);
  const logs = read(logsAtom);
  const detectedDevices = read(devicesAtom);
  const detectedTargets = read(targetsAtom);
  const presets = read(presetsAtom);
  const config = read(runConfigAtom);
  const section = read(sectionAtom);
  const panelOpen = read(panelOpenAtom);
  const notice = read(noticeAtom);
  const pending = read(pendingAtom);

  const live = state.status === 'starting' || state.status === 'running' || state.status === 'reloading';
  const avail = getToolbarAvailability(state.status, live ? state.runMode : config.mode);
  const issues = logs.filter((item) => item.severity === 'error' || item.severity === 'warning');

  const followed = detectedDevices.find((device) => device.id === state.followedDeviceId);
  const autoLabel = state.deviceId === 'auto' && followed ? `Auto · ${followed.label}` : 'Auto';
  const deviceOptions = [
    { label: autoLabel, value: 'auto' },
    ...(detectedDevices.length > 0
      ? detectedDevices.map((d) => ({ label: d.label, value: d.id }))
      : FALLBACK_DEVICES.map((d) => ({ label: d.label, value: d.id }))),
  ];

  const targetOptions =
    detectedTargets.length > 0
      ? detectedTargets.map((t) => ({ label: t.label, value: t.id }))
      : [{
          label: formatTargetLabel(state.projectDir, state.targetFile || 'lib/main.dart'),
          value: state.targetId || '.::lib/main.dart',
        }];

  const statusTone = sessionDotTone(state.status, logs);

  // ── VS Code-style debug toolbar ────────────────────────────────────────────
  // Icon-only controls; colour only marks actions that can be pressed right now
  // (Play accent, Stop danger, extensions success when on), the rest are disabled.
  const iconTooltip = ui.has('Button', 'tooltip');
  const button = (
    icon: IconName,
    label: string,
    options: {
      variant?: 'solid' | 'outline' | 'ghost';
      tone?: Tone;
      disabled: boolean;
      pendingKind?: string;
      onPress: () => unknown;
    }
  ) => {
    // An in-flight action swaps its button for a spinner so repeated presses can't double-fire.
    if (options.pendingKind && pending === options.pendingKind) {
      return <Spinner label={label} labelHidden={!iconTooltip} />;
    }
    // Disabled controls drop their colour entirely, like VS Code's debug toolbar: a faded
    // accent/danger tint would still read as "this does something".
    return (
      <IconButton
        icon={icon}
        label={label}
        variant={options.variant}
        tone={options.disabled ? 'neutral' : options.tone}
        disabled={options.disabled}
        onPress={options.onPress}
      />
    );
  };

  const extension = (icon: IconName, label: string, kind: string, checked: boolean, onPress: () => unknown) =>
    button(icon, label, {
      variant: checked ? 'solid' : 'ghost',
      tone: checked ? 'success' : 'accent',
      disabled: !avail.canToggleExtension,
      pendingKind: kind,
      onPress,
    });

  const toolbarItems = [
    button('play', 'Run', {
      variant: 'solid',
      tone: 'accent',
      disabled: !avail.canRun,
      pendingKind: 'run',
      onPress: () => {
        const runPayload = buildFlutterRunRequest({
          presets,
          config,
          session: { deviceId: state.deviceId, targetId: state.targetId },
          targets: detectedTargets,
        });
        return runAction('run', 'flutter.run', runPayload);
      },
    }),
    button('stop', 'Stop', {
      variant: 'solid',
      tone: 'danger',
      disabled: !avail.canStop,
      onPress: () => runAction('stop', 'flutter.stop'),
    }),
    button('refresh', 'Hot Restart', {
      variant: 'ghost',
      tone: 'accent',
      disabled: !avail.canReload,
      pendingKind: 'restart',
      onPress: () => runAction('restart', 'flutter.reload', { fullRestart: true }),
    }),
    button('zap', 'Hot Reload', {
      variant: 'ghost',
      tone: 'accent',
      disabled: !avail.canReload,
      pendingKind: 'reload',
      onPress: () => runAction('reload', 'flutter.reload', { fullRestart: false }),
    }),
    extension('edit', 'Debug Paint (Layout Bounds)', 'debugPaint', state.debugPaint, () =>
      runAction('debugPaint', 'flutter.toggleExtension', {
        extension: 'ext.flutter.debugPaint',
        params: { enabled: !state.debugPaint },
      })
    ),
    extension('info', 'Widget Inspector', 'inspector', state.inspectMode, () =>
      runAction('inspector', 'flutter.toggleExtension', {
        extension: 'ext.flutter.inspector.show',
        params: { enabled: !state.inspectMode },
      })
    ),
    extension('gauge', 'Slow Animations (5x)', 'slowAnimations', state.slowAnimations, () =>
      runAction('slowAnimations', 'flutter.toggleExtension', {
        extension: 'ext.flutter.timeDilation',
        params: { timeDilation: state.slowAnimations ? 1.0 : 5.0 },
      })
    ),
    extension('star', 'Dark Brightness Override', 'darkMode', state.darkModeOverride, () =>
      runAction('darkMode', 'flutter.toggleExtension', {
        extension: 'ext.flutter.brightnessOverride',
        params: { value: state.darkModeOverride ? 'Brightness.light' : 'Brightness.dark' },
      })
    ),
    extension('bar-chart-3', 'Performance Overlay', 'perfOverlay', state.perfOverlay, () =>
      runAction('perfOverlay', 'flutter.toggleExtension', {
        extension: 'ext.flutter.showPerformanceOverlay',
        params: { enabled: !state.perfOverlay },
      })
    ),
    extension('layers', 'Text Scale', 'textScale', state.textScale !== 1, () => {
      const value = nextTextScale(state.textScale);
      return runAction('textScale', 'flutter.toggleExtension', {
        extension: 'ext.flutter.textScaleFactor',
        params: { value: String(value) },
      });
    }),
    button('open-external', 'Open DevTools', {
      variant: 'ghost',
      tone: 'accent',
      disabled: !state.wsUri || (state.status !== 'running' && state.status !== 'reloading'),
      pendingKind: 'devtools',
      onPress: () => runAction('devtools', 'flutter.openDevTools'),
    }),
  ];

  const toolbar = (
    <Row gap="xs" align="center" wrap>
      {toolbarItems}
    </Row>
  );

  const runningProject = state.runningProject && state.runningProject !== '.' ? state.runningProject : '';
  const branchLabel = state.runningBranch
    ? runningProject
      ? `${state.runningBranch} · ${runningProject}`
      : state.runningBranch
    : state.worktreeBranch.trim();

  const sessionHeader = (
    <Row justify="between" align="center" gap="xs">
      <Row gap="xs" align="center">
        <Text size="xs" tone={statusTone} muted={statusTone === 'neutral'} weight="semibold">
          ●
        </Text>
        {branchLabel ? (
          <Text size="xs" muted truncate>
            {branchLabel}
          </Text>
        ) : null}
        {state.flutterSdkVersion ? (
          <Badge tone={state.sdkMismatch ? 'warning' : 'neutral'}>
            {state.sdkMismatch || `Flutter ${state.flutterSdkVersion}`}
          </Badge>
        ) : null}
        {state.needsFullRestart ? <Badge tone="warning">Full restart</Badge> : null}
        {state.runningBranch && state.worktreeBranch && state.runningBranch !== state.worktreeBranch ? (
          <Badge tone="warning">{`Device on ${state.runningBranch}`}</Badge>
        ) : null}
      </Row>
      <Row gap="xs" align="center">
        <IconButton
          icon={panelOpen ? 'collapse' : 'expand'}
          label={panelOpen ? 'Collapse settings' : 'Expand run settings'}
          variant="ghost"
          tone="neutral"
          onPress={() => set(panelOpenAtom, !panelOpen)}
        />
      </Row>
    </Row>
  );

  // ── Output lists ───────────────────────────────────────────────────────────
  const actionRow = (entry: FlutterLogEntry) => (
    <IconButton
      icon="agent"
      label="Send to Orca Agent"
      variant="ghost"
      tone="accent"
      onPress={async () => {
        const res = await callWorker('flutter.askAgent', { entry });
        const sent =
          res?.mode === 'agent'
            ? 'Sent to the Orca agent'
            : res?.mode === 'terminal'
              ? 'Pasted into the terminal'
              : 'No agent session found';
        set(noticeAtom, sent);
      }}
    />
  );

  const entryHeader = (entry: FlutterLogEntry) => (
    <Row justify="between" align="center" gap="xs">
      <Row gap="xs" align="center">
        <Badge tone={severityTone(entry.severity)}>{entry.category}</Badge>
        <Text size="xs" muted truncate>{entry.timestamp}</Text>
      </Row>
      {actionRow(entry)}
    </Row>
  );

  // ── Output panel ───────────────────────────────────────────────────────────
  const outputPanel = (() => {
    if (section === 'issues') {
      if (issues.length === 0) {
        return (
          <EmptyState icon="check" title="No diagnostics" description="No runtime exceptions or RenderFlex overflows." />
        );
      }
      return (
        <Stack gap="xs">
          {issues.slice(0, MAX_VISIBLE).map((entry) => (
            <Card key={entry.id}>
              <Stack gap="xs">
                {entryHeader(entry)}
                <Text size="sm" tone={severityTone(entry.severity)}>
                  {entry.message}
                </Text>
              </Stack>
            </Card>
          ))}
        </Stack>
      );
    }

    if (logs.length === 0) {
      return <EmptyState icon="terminal" title="No output yet" description="Press Run to start the Flutter app." />;
    }

    const visible = logs.slice(0, MAX_VISIBLE);
    const lines = (
      <Stack gap="xs">
        {visible.map((entry) => (
          <Text
            key={entry.id}
            size="xs"
            tone={severityTone(entry.severity)}
            muted={entry.severity === 'info'}
          >
            {entry.message}
          </Text>
        ))}
      </Stack>
    );
    if (ui.has('Box')) {
      return (
        <Box scroll="y" maxHeight={280} padding="xs" radius="md" background="muted" border>
          {lines}
        </Box>
      );
    }
    return lines;
  })();

  const outputHeader = (
    <Row justify="between" align="center" gap="xs">
      <Row gap="xs" align="center">
        <IconButton
          icon="refresh"
          label="Refresh Flutter state"
          variant="ghost"
          tone="neutral"
          size="sm"
          onPress={() => callWorker('flutter.getState')}
        />
        <Text size="xs" muted truncate>
          {section === 'issues'
            ? `${issues.length} diagnostic${issues.length === 1 ? '' : 's'}`
            : `${logs.length} line${logs.length === 1 ? '' : 's'}`}
        </Text>
      </Row>
      <Row gap="xs" align="center">
        <Button
          size="sm"
          variant={section === 'issues' ? 'solid' : 'ghost'}
          tone={section === 'issues' ? (issues.length > 0 ? 'danger' : 'neutral') : 'neutral'}
          icon="warning"
          tooltip={issues.length > 0 ? 'Diagnostics' : undefined}
          onPress={() => set(sectionAtom, 'issues')}
        >
          {`${issues.length}`}
        </Button>
        <Button
          size="sm"
          variant={section === 'logs' ? 'solid' : 'ghost'}
          tone={section === 'logs' ? 'accent' : 'neutral'}
          icon="terminal"
          tooltip="Output"
          onPress={() => set(sectionAtom, 'logs')}
        >
          {`${logs.length}`}
        </Button>
        <IconButton
          icon="delete"
          label="Clear logs"
          variant="ghost"
          tone="neutral"
          size="sm"
          disabled={logs.length === 0}
          onPress={() => callWorker('flutter.clearLogs')}
        />
      </Row>
    </Row>
  );

  // ── Run settings (collapsed by default; locked while a session is active) ──
  const targetSelect = (
    <Select
      label="Run Entry"
      labelHidden
      value={state.targetId}
      options={targetOptions}
      disabled={!avail.canEditConfig}
      onChange={(targetId: string) => void callWorker('flutter.selectTarget', { targetId })}
    />
  );
  const deviceSelect = (
    <Select
      label="Target Device"
      labelHidden
      value={state.deviceId}
      options={deviceOptions}
      disabled={!avail.canEditConfig}
      onChange={(deviceId: string) => {
        set(sessionAtom, { ...state, deviceId });
        void callWorker('flutter.followDevice', { deviceId });
      }}
    />
  );
  const modeSelect = (
    <Select
      label="Mode"
      labelHidden
      value={config.mode}
      options={[
        { label: 'Debug', value: 'debug' },
        { label: 'Profile', value: 'profile' },
        { label: 'Release', value: 'release' },
      ]}
      disabled={!avail.canEditConfig}
      onChange={(mode: string) =>
        set(runConfigAtom, { ...config, mode: mode === 'profile' || mode === 'release' ? mode : 'debug', preset: '' })
      }
    />
  );
  const launchDriven = usesLaunchPresetControls(presets, config.preset);
  const presetSelect =
    presets.length > 0 ? (
      <Select
        label="Launch"
        labelHidden
        value={config.preset || presets[0]?.name || 'custom'}
        options={[
          ...presets.map((preset) => ({ label: preset.name, value: preset.name })),
          { label: 'Custom', value: 'custom' },
        ]}
        disabled={!avail.canEditConfig}
        onChange={(name: string) => {
          if (name === 'custom') {
            set(runConfigAtom, { ...config, preset: 'custom' });
            return;
          }
          const preset = presets.find((item) => item.name === name);
          if (!preset) return;
          const next = runConfigFromLaunchPreset(preset, detectedTargets, {
            deviceId: state.deviceId,
            targetId: state.targetId,
          });
          set(runConfigAtom, {
            mode: preset.mode,
            flavor: preset.flavor,
            dartDefines: preset.dartDefines.join(' '),
            extraArgs: launchPresetExtraArgs(preset),
            preset: preset.name,
          });
          set(sessionAtom, {
            ...state,
            deviceId: next.deviceId,
            targetId: next.targetId,
            ...(next.projectDir ? { projectDir: next.projectDir } : {}),
            ...(next.targetFile ? { targetFile: next.targetFile } : {}),
          });
          if (preset.deviceId) void callWorker('flutter.followDevice', { deviceId: preset.deviceId });
          if (next.targetId !== state.targetId) void callWorker('flutter.selectTarget', { targetId: next.targetId });
        }}
      />
    ) : null;
  const clearPreset = { preset: '' };
  const runOptions = (
    <Stack gap="xs">
      <Row gap="xs" wrap>
        <Input
          label="Flavor"
          labelHidden
          value={config.flavor}
          placeholder="Flavor"
          disabled={!avail.canEditConfig}
          onChange={(flavor: string) => set(runConfigAtom, { ...config, flavor, ...clearPreset })}
        />
        <Input
          label="Dart defines"
          labelHidden
          value={config.dartDefines}
          placeholder="KEY=VALUE"
          disabled={!avail.canEditConfig}
          onChange={(dartDefines: string) => set(runConfigAtom, { ...config, dartDefines, ...clearPreset })}
        />
      </Row>
      <Input
        label="Extra args"
        labelHidden
        value={config.extraArgs}
        placeholder="Extra args"
        disabled={!avail.canEditConfig}
        onChange={(extraArgs: string) => set(runConfigAtom, { ...config, extraArgs, ...clearPreset })}
      />
    </Stack>
  );
  const settingsPanel = (
    <Stack gap="xs">
      <Row gap="xs" align="center" wrap>
        {launchDriven ? (
          <>
            {presetSelect}
            {deviceSelect}
          </>
        ) : (
          <>
            {targetOptions.length > 1 ? (
              targetSelect
            ) : (
              <Text size="xs" muted truncate>
                {targetOptions[0]?.label || state.targetFile}
              </Text>
            )}
            {deviceSelect}
            {modeSelect}
            {presetSelect}
          </>
        )}
      </Row>
      {!launchDriven &&
        (ui.has('Collapsible') ? (
          <Collapsible title="Run options" defaultOpen={false}>
            {runOptions}
          </Collapsible>
        ) : (
          runOptions
        ))}
    </Stack>
  );

  // ── Footer notice ──────────────────────────────────────────────────────────
  const footer = notice ? (
    <Text size="xs" tone="accent" truncate>
      {notice}
    </Text>
  ) : null;

  return (
    <Stack gap="sm">
      <Stack gap="xs">
        {sessionHeader}
        {toolbar}
      </Stack>

      <Separator />

      {panelOpen ? (
        <>
          {settingsPanel}
          <Separator />
        </>
      ) : null}

      <Stack gap="xs">
        {outputHeader}
        {outputPanel}
      </Stack>

      {footer}
    </Stack>
  );
}
