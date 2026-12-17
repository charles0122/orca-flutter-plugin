import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFlutterRunArgs,
  buildRestartCommand,
  classifyFileChange,
  classifyFlutterLog,
  fileRefToWorkspacePath,
  formatAgentFixPrompt,
  nextTextScale,
  getToolbarAvailability,
  attachmentForWorkspace,
  emulatorAttachments,
  formatTargetLabel,
  parseJsonc,
  buildFlutterRunRequest,
  parseLaunchConfigurations,
  pickWorkspaceBranch,
  runSlotKey,
  splitDartDefines,
  hasDartMainFunction,
  isDartEntrypointBasename,
  isFlutterPubspec,
  mergeFlutterTargetLists,
  buildFlutterTargetOption,
  parseDevicesJson,
  parseMachineLine,
  sortFlutterTargets,
} from './flutterMachine';

test('parseMachineLine extracts valid JSON-RPC arrays and ignores noise', () => {
  assert.deepEqual(parseMachineLine('Launching lib/main.dart on iPhone 16...'), []);
  const events = parseMachineLine('[{"event":"app.started","params":{"appId":"app-1"}}]');
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'app.started');
});

test('classifyFileChange chooses hot-reload vs hot-restart vs pub-get', () => {
  assert.equal(classifyFileChange('lib/widgets/product_card.dart', 'return Container();'), 'hot-reload');
  assert.equal(classifyFileChange('lib/main_dev.dart', 'final env = "dev";'), 'hot-restart');
  assert.equal(classifyFileChange('lib/pages/home_page.dart', 'void initState() {}'), 'hot-restart');
  assert.equal(classifyFileChange('pubspec.yaml'), 'pub-get');
  assert.equal(classifyFileChange('lib/models/user.dart', '@freezed class User {}'), 'build-runner');
  assert.equal(classifyFileChange('lib/models/user.g.dart'), 'ignore');
  assert.equal(classifyFileChange('/repo/assets/logo.png'), 'hot-restart');
  assert.equal(classifyFileChange('/repo/lib/l10n/app_en.arb'), 'hot-restart');
  assert.equal(classifyFileChange('/repo/android/app/src/main/kotlin/MainActivity.kt'), 'full-restart');
  assert.equal(classifyFileChange('/repo/android/app/build/MainActivity.kt'), 'ignore');
  assert.equal(nextTextScale(1), 1.5);
  assert.equal(nextTextScale(2), 1);
  assert.equal(fileRefToWorkspacePath('demo', 'lib/main.dart:10:2'), 'demo/lib/main.dart');
  assert.equal(fileRefToWorkspacePath('.', 'lib/main.dart:10'), 'lib/main.dart');
});

test('buildRestartCommand builds flutter --machine app.restart payload', () => {
  const cmd = buildRestartCommand(7, 'app-42', false);
  assert.equal(cmd.method, 'app.restart');
  assert.equal(cmd.params?.fullRestart, false);
  assert.equal(cmd.params?.appId, 'app-42');
});

test('classifyFlutterLog never emits undefined keys and classifies CLI errors & locations', () => {
  const plain = classifyFlutterLog('No devices found', '14:22:00', 'log-0');
  assert.equal('fileRef' in plain, false);
  assert.equal(plain.severity, 'info');

  const forcedErr = classifyFlutterLog('No supported devices connected.', '14:22:00', 'log-err', {
    forceError: true,
    defaultCategory: 'Flutter CLI',
  });
  assert.equal(forcedErr.severity, 'error');
  assert.equal(forcedErr.category, 'Flutter CLI');

  const exitedErr = classifyFlutterLog('flutter run exited with code 1', '14:22:00', 'log-exit');
  assert.equal(exitedErr.severity, 'error');

  for (const line of [
    'Error launching application on iPhone 17.',
    'Could not build the application for the simulator.',
    'Failed to build iOS app',
    "Target Integrity (Xcode): The iOS Simulator deployment target 'IPHONEOS_DEPLOYMENT_TARGET' is set to 13.0, but the range of supported deployment target versions is 15.0 to 27.1.x.",
  ]) {
    assert.equal(classifyFlutterLog(line, '14:22:02', 'log-build').severity, 'error', line);
  }
  assert.equal(classifyFlutterLog('warning: unused import', '14:22:02', 'log-warn').severity, 'warning');
  assert.equal(classifyFlutterLog('Running Xcode build...', '14:22:02', 'log-run').severity, 'info');
  assert.equal(classifyFlutterLog('Xcode build done.', '14:22:02', 'log-done').severity, 'info');

  const log = classifyFlutterLog(
    'A RenderFlex overflowed by 24 pixels on the right at lib/widgets/cart_bar.dart:88:12',
    '14:22:01',
    'log-1'
  );
  assert.equal(log.severity, 'warning');
  assert.equal(log.fileRef, 'lib/widgets/cart_bar.dart:88:12');
  const prompt = formatAgentFixPrompt(log);
  assert.match(prompt, /lib\/widgets\/cart_bar\.dart:88:12/);
});

test('parseDevicesJson parses flutter devices --machine JSON safely', () => {
  const devices = parseDevicesJson(
    '[{"id":"00008130-ABCD","name":"iPhone 17 Pro","targetPlatform":"ios"},{"id":"macos","name":"macOS","targetPlatform":"darwin"}]'
  );
  assert.equal(devices.length, 2);
  assert.equal(devices[0].id, '00008130-ABCD');
  assert.match(devices[0].label, /iPhone 17 Pro/);
  assert.deepEqual(parseDevicesJson('not-json'), []);
});

test('nested Flutter pubspec & flavor entrypoint helpers behave cleanly', () => {
  assert.equal(isFlutterPubspec('dependencies:\n  flutter:\n    sdk: flutter'), true);
  assert.equal(isFlutterPubspec('dependencies:\n  shelf: ^1.4.0'), false);
  assert.equal(hasDartMainFunction('void main() => runApp(App());'), true);
  assert.equal(hasDartMainFunction('Future<void> main(List<String> args) async {}'), true);
  assert.equal(hasDartMainFunction('class HomeWidget extends StatelessWidget {}'), false);
  assert.equal(
    hasDartMainFunction("@pragma('vm:entry-point')\nFuture<void> main() async { runApp(App()); }"),
    true
  );
  assert.equal(isDartEntrypointBasename('main.dart'), true);
  assert.equal(isDartEntrypointBasename('main_dev.dart'), true);
  assert.equal(isDartEntrypointBasename('main.cn.dart'), true);
  assert.equal(isDartEntrypointBasename('home_page.dart'), false);
  assert.equal(
    mergeFlutterTargetLists(
      [buildFlutterTargetOption('.', 'lib/main.dart')],
      [buildFlutterTargetOption('.', 'lib/main_dev.dart')]
    ).length,
    2
  );

  assert.equal(formatTargetLabel('.', 'lib/main_dev.dart'), 'main_dev.dart');
  assert.equal(formatTargetLabel('apps/mobile', 'lib/main_prod.dart'), 'apps/mobile/main_prod.dart');
  assert.equal(pickWorkspaceBranch({ git: 'feature/login', context: 'main' }), 'feature/login');
  assert.equal(pickWorkspaceBranch({ git: '', listed: '  ', context: 'main' }), 'main');
  assert.equal(pickWorkspaceBranch({ git: 'HEAD', listed: null, context: '' }), '');

  const sorted = sortFlutterTargets([
    { id: 'apps/mobile::lib/main_prod.dart', projectDir: 'apps/mobile', targetFile: 'lib/main_prod.dart', label: 'apps/mobile · lib/main_prod.dart' },
    { id: 'apps/mobile::lib/main_dev.dart', projectDir: 'apps/mobile', targetFile: 'lib/main_dev.dart', label: 'apps/mobile · lib/main_dev.dart' },
    { id: '.::lib/main.dart', projectDir: '.', targetFile: 'lib/main.dart', label: 'lib/main.dart' },
  ]);
  assert.equal(sorted[0].id, '.::lib/main.dart');
  assert.equal(sorted[1].id, 'apps/mobile::lib/main_dev.dart');

  assert.deepEqual(buildFlutterRunArgs('auto', 'lib/main.dart'), ['run', '--machine']);
  assert.deepEqual(buildFlutterRunArgs('auto', 'lib/main_dev.dart'), ['run', '--machine', '-t', 'lib/main_dev.dart']);
  assert.deepEqual(buildFlutterRunArgs('00008130-ABCD', 'lib/main_prod.dart'), [
    'run',
    '--machine',
    '-t',
    'lib/main_prod.dart',
    '-d',
    '00008130-ABCD',
  ]);
  assert.deepEqual(
    buildFlutterRunArgs('auto', 'lib/main.dart', {
      mode: 'profile',
      flavor: 'dev',
      dartDefines: ['API=https://example.test'],
      toolArgs: ['--verbose'],
      appArgs: ['--demo'],
    }),
    ['run', '--machine', '--profile', '--flavor', 'dev', '--dart-define=API=https://example.test', '--verbose', '--', '--demo']
  );
  assert.deepEqual(splitDartDefines('A=1, B=2'), ['A=1', 'B=2']);
  assert.deepEqual(runSlotKey('auto', 'UDID-1'), { key: 'UDID-1', flutterDeviceId: 'UDID-1' });
  assert.deepEqual(runSlotKey('chrome', 'UDID-1'), { key: 'chrome', flutterDeviceId: 'chrome' });
  assert.deepEqual(runSlotKey('auto', null), { key: 'default', flutterDeviceId: 'auto' });
  const attached = emulatorAttachments([
    { worktreeId: 'repo::/work/feature-a', deviceUdid: 'SIM-A', backend: 'ios' },
    { worktreeId: 'repo::/work/feature-b', deviceUdid: 'SIM-B', backend: 'ios' },
  ]);
  assert.equal(attachmentForWorkspace(attached, '/work/feature-b')?.deviceUdid, 'SIM-B');
  const launch = parseLaunchConfigurations(
    parseJsonc(`{
      "configurations": [
        {
          "name": "Dev",
          "type": "dart",
          "request": "launch",
          "program": "lib/main_dev.dart",
          "flutterMode": "profile",
          "flavor": "dev",
          "dartDefine": { "API": "https://example.test" },
          "toolArgs": ["--verbose"],
          // comment
        },
      ],
    }`)
  );
  assert.equal(launch[0]?.name, 'Dev');
  assert.equal(launch[0]?.mode, 'profile');
  assert.deepEqual(launch[0]?.dartDefines, ['API=https://example.test']);

  const runFromPreset = buildFlutterRunRequest({
    presets: launch,
    config: {
      preset: 'Dev',
      mode: 'debug',
      flavor: '',
      dartDefines: '',
      extraArgs: '',
    },
    session: { deviceId: 'auto', targetId: '.::lib/main.dart' },
    targets: [{ id: '.::lib/main_dev.dart', projectDir: '.', targetFile: 'lib/main_dev.dart', label: 'main_dev.dart' }],
  });
  assert.equal(runFromPreset.mode, 'profile');
  assert.equal(runFromPreset.flavor, 'dev');
  assert.equal(runFromPreset.targetFile, 'lib/main_dev.dart');

  const withCwd = parseLaunchConfigurations({
    configurations: [
      {
        name: 'foldable_adapt_demo',
        request: 'launch',
        type: 'dart',
        cwd: 'examples/foldable_adapt_demo',
      },
    ],
  });
  assert.equal(withCwd[0]?.projectDir, 'examples/foldable_adapt_demo');
  const runExample = buildFlutterRunRequest({
    presets: withCwd,
    config: { preset: 'foldable_adapt_demo', mode: 'debug', flavor: '', dartDefines: '', extraArgs: '' },
    session: { deviceId: 'auto', targetId: '.::lib/main.dart' },
    targets: [
      { id: '.::lib/main.dart', projectDir: '.', targetFile: 'lib/main.dart', label: 'main.dart' },
      {
        id: 'examples/foldable_adapt_demo::lib/main.dart',
        projectDir: 'examples/foldable_adapt_demo',
        targetFile: 'lib/main.dart',
        label: 'examples/foldable_adapt_demo/main.dart',
      },
    ],
  });
  assert.equal(runExample.projectDir, 'examples/foldable_adapt_demo');
  assert.equal(runExample.targetFile, 'lib/main.dart');
  assert.equal(runExample.targetId, 'examples/foldable_adapt_demo::lib/main.dart');
});

test('getToolbarAvailability keeps VS Code debug toolbar actions in lockstep with status', () => {
  assert.deepEqual(getToolbarAvailability('idle'), {
    canRun: true,
    canStop: false,
    canReload: false,
    canToggleExtension: false,
    canEditConfig: true,
  });
  assert.deepEqual(getToolbarAvailability('error'), {
    canRun: true,
    canStop: false,
    canReload: false,
    canToggleExtension: false,
    canEditConfig: true,
  });
  const starting = getToolbarAvailability('starting');
  assert.equal(starting.canRun, false);
  assert.equal(starting.canStop, true);
  assert.equal(starting.canReload, false);
  assert.equal(starting.canEditConfig, false);
  const reloading = getToolbarAvailability('reloading');
  assert.equal(reloading.canStop, true);
  assert.equal(reloading.canReload, false);
  assert.equal(reloading.canEditConfig, false);
  assert.deepEqual(getToolbarAvailability('running'), {
    canRun: false,
    canStop: true,
    canReload: true,
    canToggleExtension: true,
    canEditConfig: false,
  });
  const profile = getToolbarAvailability('running', 'profile');
  assert.equal(profile.canStop, true);
  assert.equal(profile.canReload, false);
  assert.equal(profile.canToggleExtension, false);
});
