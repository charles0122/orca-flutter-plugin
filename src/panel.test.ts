import test from 'node:test';
import assert from 'node:assert/strict';
import { mockHost, mount } from 'orca/testing';
import * as panel from './panel';
import type { FlutterLogEntry, FlutterSessionState } from './flutterMachine';

function makeSession(overrides: Partial<FlutterSessionState> = {}): FlutterSessionState {
  return {
    status: 'idle',
    appId: null,
    deviceId: 'auto',
    targetId: '.::lib/main.dart',
    projectDir: '.',
    targetFile: 'lib/main.dart',
    statusMessage: 'Ready to launch Flutter',
    wsUri: null,
    worktreeBranch: 'main',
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
    ...overrides,
  };
}

function makeLog(overrides: Partial<FlutterLogEntry> = {}): FlutterLogEntry {
  return {
    id: 'log-1',
    timestamp: '00:14:43',
    severity: 'error',
    category: 'Layout Overflow',
    message: 'A RenderFlex overflowed by 42 pixels on the right.',
    ...overrides,
  };
}

function makeHost(session: FlutterSessionState, logs: FlutterLogEntry[] = []) {
  return mockHost({
    results: { 'workspace.readContext': null },
    requests: {
      'flutter.getState': () => ({ session, logs, devices: [], targets: [] }),
      'flutter.followDevice': (input: { deviceId?: string }) => ({
        session: makeSession({ ...session, deviceId: input?.deviceId || session.deviceId }),
        logs,
        devices: [],
        targets: [],
      }),
      'flutter.run': () => ({ ok: true, session: makeSession({ status: 'starting' }), logs, devices: [], targets: [] }),
      'flutter.stop': () => ({ ok: true, session: makeSession({ status: 'idle' }), logs, devices: [], targets: [] }),
      'flutter.clearLogs': () => ({ ok: true, session, logs: [], devices: [], targets: [] }),
      'flutter.reload': () => ({ ok: true, session, logs, devices: [], targets: [] }),
      'flutter.toggleExtension': () => ({ ok: true, session, logs, devices: [], targets: [] }),
    },
  });
}

async function mountWith(session: FlutterSessionState, logs: FlutterLogEntry[] = []) {
  return mount(panel, { host: makeHost(session, logs) });
}

function statusDot(t: { find(query: { type?: string; text?: string | RegExp }): { props: Readonly<Record<string, unknown>> } | null }) {
  return t.find({ type: 'Text', text: '●' });
}

test('a repeated workspace event does not ask the worker to rescan', async () => {
  let refreshes = 0;
  const t = await mount(panel, {
    host: mockHost({
      results: { 'workspace.readContext': null },
      requests: {
        'flutter.getState': () => {
          refreshes += 1;
          return { session: makeSession({ worktreeBranch: 'feature/login' }), logs: [], devices: [], targets: [] };
        },
      },
    }),
  });
  const context = { workspaceId: 'ws-2', branch: 'feature/login', displayName: 'login', terminals: [] as { id: string }[] };
  await t.emit('workspace.changed', { context });
  const afterSwitch = refreshes;
  await t.emit('workspace.changed', { context });
  assert.equal(refreshes, afterSwitch);
  assert.ok(t.find({ text: 'feature/login' }));
  await t.unmount();
});

test('header shows the branch and not a status name', async () => {
  const t = await mountWith(makeSession({ status: 'idle', worktreeBranch: 'feature/login', targetFile: 'lib/main.dart' }));
  assert.equal(t.find({ text: /^Idle/ }), null);
  assert.ok(t.find({ text: 'feature/login' }));
  await t.press({ type: 'IconButton', label: 'Expand run settings' });
  assert.equal(t.find({ type: 'Select', label: 'Run Entry' }), null);
  assert.ok(t.find({ text: 'main.dart' }));
  assert.ok(t.find({ type: 'Select', label: 'Target Device' }));
  await t.unmount();
});

test('session dot follows idle, a healthy run, then warnings, with errors first', async () => {
  const idle = await mountWith(makeSession({ status: 'idle' }));
  assert.equal(idle.find({ type: 'Badge', text: 'idle' }), null);
  assert.equal(statusDot(idle)?.props.tone, 'neutral');
  assert.equal(statusDot(idle)?.props.muted, true);
  await idle.unmount();

  const starting = await mountWith(makeSession({ status: 'starting' }));
  assert.equal(statusDot(starting)?.props.tone, 'neutral');
  await starting.unmount();

  const running = await mountWith(makeSession({ status: 'running', appId: 'app-1' }));
  assert.equal(statusDot(running)?.props.tone, 'success');
  assert.equal(statusDot(running)?.props.muted, false);
  await running.unmount();

  const reloading = await mountWith(makeSession({ status: 'reloading', appId: 'app-1' }));
  assert.equal(statusDot(reloading)?.props.tone, 'success');
  await reloading.unmount();

  const warning = await mountWith(makeSession({ status: 'running', appId: 'app-1' }), [
    makeLog({ id: 'w', severity: 'warning', category: 'Layout Overflow' }),
  ]);
  assert.equal(statusDot(warning)?.props.tone, 'warning');
  await warning.unmount();

  const both = await mountWith(makeSession({ status: 'running', appId: 'app-1' }), [
    makeLog({ id: 'w', severity: 'warning' }),
    makeLog({ id: 'e', severity: 'error', message: 'Exception caught' }),
  ]);
  assert.equal(statusDot(both)?.props.tone, 'danger');
  await both.unmount();

  const failed = await mountWith(makeSession({ status: 'error' }));
  assert.equal(statusDot(failed)?.props.tone, 'danger');
  await failed.unmount();
});

test('idle toolbar: only Run is pressable, the rest are disabled', async () => {
  const t = await mountWith(makeSession());
  if (process.env.DBG) console.log(JSON.stringify(t.host.calls).slice(0, 2000), JSON.stringify(t.errors));
  assert.equal(t.errors.length, 0);

  assert.equal(t.find({ type: 'IconButton', label: 'Run' })?.disabled, false);
  for (const label of [
    'Stop',
    'Hot Restart',
    'Hot Reload',
    'Debug Paint (Layout Bounds)',
    'Widget Inspector',
    'Slow Animations (5x)',
    'Dark Brightness Override',
    'Performance Overlay',
    'Text Scale',
    'Open DevTools',
  ]) {
    assert.equal(t.find({ type: 'IconButton', label })?.disabled, true, `${label} should be disabled while idle`);
  }
  await t.unmount();
});

test('running toolbar: Stop, Hot Restart, Hot Reload and all extensions are enabled; Run is disabled', async () => {
  const t = await mountWith(makeSession({ status: 'running', appId: 'app-1' }));

  assert.equal(t.find({ type: 'IconButton', label: 'Run' })?.disabled, true);
  for (const label of [
    'Stop',
    'Hot Restart',
    'Hot Reload',
    'Debug Paint (Layout Bounds)',
    'Widget Inspector',
    'Slow Animations (5x)',
    'Dark Brightness Override',
    'Performance Overlay',
    'Text Scale',
  ]) {
    assert.equal(t.find({ type: 'IconButton', label })?.disabled, false, `${label} should be enabled while running`);
  }
  assert.equal(t.find({ type: 'IconButton', label: 'Open DevTools' })?.disabled, true);
  await t.unmount();
});

test('starting toolbar: Stop enabled, Run/Reload/extensions disabled', async () => {
  const t = await mountWith(makeSession({ status: 'starting' }));

  assert.equal(t.find({ type: 'IconButton', label: 'Run' })?.disabled, true);
  assert.equal(t.find({ type: 'IconButton', label: 'Stop' })?.disabled, false);
  for (const label of ['Hot Restart', 'Hot Reload', 'Widget Inspector']) {
    assert.equal(t.find({ type: 'IconButton', label })?.disabled, true, `${label} should be disabled while starting`);
  }
  await t.unmount();
});

test('reloading toolbar: Reload and extensions are disabled while the restart is in flight', async () => {
  const t = await mountWith(makeSession({ status: 'reloading' }));
  assert.equal(t.find({ type: 'IconButton', label: 'Stop' })?.disabled, false);
  assert.equal(t.find({ type: 'IconButton', label: 'Hot Reload' })?.disabled, true);
  assert.equal(t.find({ type: 'IconButton', label: 'Widget Inspector' })?.disabled, true);
  await t.unmount();
});

test('extensions are toggled off (not flipped again) when already on, and toggling sends the right RPC', async () => {
  const t = await mountWith(makeSession({ status: 'running', appId: 'app-1', debugPaint: true }));

  await t.press({ type: 'IconButton', label: 'Debug Paint (Layout Bounds)' });
  const calls = t.host.callsOf('plugin.request') as Array<{ name: string; input: Record<string, unknown> }>;
  const toggle = calls.find((c) => c.name === 'flutter.toggleExtension');
  assert.ok(toggle);
  assert.deepEqual(toggle.input, {
    extension: 'ext.flutter.debugPaint',
    params: { enabled: false },
  });
  await t.unmount();
});

test('a pressed Run swaps to a spinner while the launch request is in flight', async () => {
  const pending = new Promise<Record<string, unknown>>(() => {});
  const mounted = await mount(panel, {
    host: mockHost({
      results: { 'workspace.readContext': null },
      requests: {
        'flutter.getState': () => ({ session: makeSession(), logs: [], devices: [], targets: [] }),
        'flutter.run': () => pending,
      },
    }),
  });

  // Fire the press without awaiting it: press() waits for the host to go idle, which it cannot
  // while the launch request is still open.
  void mounted.press({ type: 'IconButton', label: 'Run' });
  for (let i = 0; i < 20 && mounted.find({ type: 'IconButton', label: 'Run' }) !== null; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(mounted.find({ type: 'IconButton', label: 'Run' }), null);
  assert.ok(mounted.find({ type: 'Spinner' }));
  await mounted.unmount();
});

test('diagnostics and output sections switch with their count buttons', async () => {
  const logs = [
    makeLog({ id: 'err', severity: 'error', category: 'Workspace', message: 'No pubspec.yaml found' }),
    makeLog({ id: 'info', severity: 'info', category: 'Stdout', message: 'Launching lib/main.dart' }),
  ];
  const t = await mountWith(makeSession({ status: 'error' }), logs);

  // The error is the visible diagnostic.
  assert.ok(t.find({ text: /No pubspec\.yaml found/ }));

  // The counts: 2 logs, 1 diagnostic, on the two section buttons.
  const outputButton = t.findAll({ type: 'Button' }).find((b) => b.text === '2');
  const diagnosticsButton = t.findAll({ type: 'Button' }).find((b) => b.text === '1');
  assert.ok(outputButton, 'output count button');
  assert.ok(diagnosticsButton, 'diagnostics count button');

  // Switch to the Output list and back.
  await t.press(outputButton);
  assert.ok(t.find({ text: /Launching lib\/main\.dart/ }));
  await t.press(diagnosticsButton);
  assert.ok(t.find({ text: /No pubspec\.yaml found/ }));
  // Diagnostics only lists error/warning entries; plain output lines stay out of it.
  assert.equal(t.find({ text: /Launching lib\/main\.dart/ }), null);
  await t.unmount();
});

test('output colors errors and warnings and leaves progress neutral', async () => {
  const t = await mountWith(makeSession({ status: 'error' }), [
    makeLog({ id: 'e', severity: 'error', message: 'Failed to build iOS app' }),
    makeLog({ id: 'w', severity: 'warning', message: 'warning: unused import' }),
    makeLog({ id: 'i', severity: 'info', category: 'Stdout', message: 'Running Xcode build...' }),
  ]);
  assert.equal(t.find({ type: 'Text', text: 'Failed to build iOS app' })?.props.tone, 'danger');
  assert.equal(t.find({ type: 'Text', text: 'warning: unused import' })?.props.tone, 'warning');
  assert.equal(t.find({ type: 'Text', text: 'Running Xcode build...' })?.props.tone, 'neutral');
  await t.unmount();
});

test('run settings keep one row and a valid launch preset value', async () => {
  const t = await mount(panel, {
    host: mockHost({
      results: { 'workspace.readContext': null },
      requests: {
        'flutter.getState': () => ({
          session: makeSession(),
          logs: [],
          devices: [{ id: 'ios', label: 'iPhone 17' }],
          targets: [
            { id: 'frontend::lib/main.dart', projectDir: 'frontend', targetFile: 'lib/main.dart', label: 'frontend/main.dart' },
          ],
          launchPresets: [
            { name: 'Dev', mode: 'debug', flavor: 'dev', dartDefines: ['API=https://example.test'], toolArgs: ['--verbose'], appArgs: ['--demo'] },
          ],
        }),
        'flutter.followDevice': () => ({ session: makeSession(), logs: [], devices: [], targets: [] }),
      },
    }),
  });
  await t.press({ type: 'IconButton', label: 'Expand run settings' });
  assert.equal(t.find({ type: 'Select', label: 'Mode' }), null);
  assert.equal(t.find({ type: 'Select', label: 'Run Entry' }), null);
  assert.equal(t.find({ type: 'Select', label: 'Target Device' })?.props.labelHidden, true);
  const launch = t.find({ type: 'Select', label: 'Launch' });
  const options = launch?.props.options as Array<{ label: string; value: string }>;
  assert.ok(options.every((option) => option.value.length > 0));
  assert.equal(launch?.props.value, 'Dev');
  assert.equal(t.find({ type: 'Collapsible', title: 'Run options' }), null);
  await t.unmount();
});

test('Clear is disabled with no logs and enabled once logs exist', async () => {
  const empty = await mountWith(makeSession(), []);
  assert.equal(empty.find({ type: 'IconButton', label: 'Clear logs' })?.disabled, true);
  await empty.unmount();

  const withLogs = await mountWith(makeSession(), [makeLog()]);
  assert.equal(withLogs.find({ type: 'IconButton', label: 'Clear logs' })?.disabled, false);
  await withLogs.unmount();
});

test('header prefers the branch running on the visible simulator', async () => {
  const t = await mountWith(
    makeSession({
      status: 'running',
      appId: 'app-1',
      worktreeBranch: 'main',
      runningBranch: 'feature/checkout',
      runningProject: 'apps/mobile',
    })
  );
  assert.ok(t.find({ text: 'feature/checkout · apps/mobile' }));
  await t.unmount();
});

test('a profile session keeps Stop and disables hot reload', async () => {
  const t = await mountWith(makeSession({ status: 'running', appId: 'app-1', runMode: 'profile' }));
  assert.equal(t.find({ type: 'IconButton', label: 'Stop' })?.disabled, false);
  assert.equal(t.find({ type: 'IconButton', label: 'Hot Reload' })?.disabled, true);
  assert.equal(t.find({ type: 'IconButton', label: 'Widget Inspector' })?.disabled, true);
  await t.unmount();
});

test('Auto names the simulator Orca has attached', async () => {
  const session = makeSession({ deviceId: 'auto', followedDeviceId: 'UDID-1' });
  const devices = [{ id: 'UDID-1', label: 'iPhone 16' }];
  const t = await mount(panel, {
    host: mockHost({
      results: { 'workspace.readContext': null },
      requests: {
        'flutter.getState': () => ({ session, logs: [], devices, targets: [] }),
        'flutter.followDevice': () => ({ session, logs: [], devices, targets: [] }),
      },
    }),
  });
  await t.press({ type: 'IconButton', label: 'Expand run settings' });
  const select = t.find({ type: 'Select', label: 'Target Device' });
  const options = select?.props.options as Array<{ label: string; value: string }>;
  assert.equal(options[0]?.label, 'Auto · iPhone 16');
  assert.equal(options[0]?.value, 'auto');
  await t.unmount();
});

test('Run with launch.json uses the active preset instead of manual controls', async () => {
  const t = await mount(panel, {
    host: mockHost({
      results: { 'workspace.readContext': null },
      requests: {
        'flutter.getState': () => ({
          session: makeSession(),
          logs: [],
          devices: [{ id: 'ios', label: 'iPhone 17' }],
          targets: [{ id: '.::lib/main_dev.dart', projectDir: '.', targetFile: 'lib/main_dev.dart', label: 'main_dev.dart' }],
          launchPresets: [
            {
              name: 'Dev',
              targetFile: 'lib/main_dev.dart',
              mode: 'profile',
              flavor: 'dev',
              dartDefines: ['API=https://example.test'],
              toolArgs: ['--verbose'],
              appArgs: ['--demo'],
              deviceId: 'ios',
            },
          ],
        }),
        'flutter.run': () => ({ ok: true, session: makeSession({ status: 'starting' }), logs: [], devices: [], targets: [] }),
      },
    }),
  });
  await t.press({ type: 'IconButton', label: 'Run' });
  const launched = (t.host.callsOf('plugin.request') as Array<{ name: string; input: Record<string, unknown> }>).find(
    (call) => call.name === 'flutter.run'
  );
  assert.equal(launched?.input.mode, 'profile');
  assert.equal(launched?.input.flavor, 'dev');
  assert.equal(launched?.input.deviceId, 'ios');
  assert.equal(launched?.input.targetFile, 'lib/main_dev.dart');
  await t.unmount();
});

test('Run sends the mode and the extra run fields', async () => {
  const t = await mountWith(makeSession());
  await t.press({ type: 'IconButton', label: 'Run' });
  const calls = t.host.callsOf('plugin.request') as Array<{ name: string; input: Record<string, unknown> }>;
  const launched = calls.find((call) => call.name === 'flutter.run');
  assert.deepEqual(launched?.input, {
    deviceId: 'auto',
    targetId: '.::lib/main.dart',
    mode: 'debug',
    flavor: '',
    dartDefines: '',
    extraArgs: '',
  });
  await t.unmount();
});
