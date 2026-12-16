import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFlutterRunArgs,
  buildRestartCommand,
  classifyFileChange,
  classifyFlutterLog,
  formatAgentFixPrompt,
  formatTargetLabel,
  hasDartMainFunction,
  isFlutterPubspec,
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

  assert.equal(formatTargetLabel('.', 'lib/main_dev.dart'), 'lib/main_dev.dart');
  assert.equal(formatTargetLabel('apps/mobile', 'lib/main_prod.dart'), 'apps/mobile · lib/main_prod.dart');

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
});
