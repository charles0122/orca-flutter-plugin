import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRestartCommand,
  classifyFileChange,
  classifyFlutterLog,
  formatAgentFixPrompt,
  parseDevicesJson,
  parseMachineLine,
} from './flutterMachine';

test('parseMachineLine extracts valid JSON-RPC arrays and ignores noise', () => {
  assert.deepEqual(parseMachineLine('Launching lib/main.dart on iPhone 16...'), []);
  const events = parseMachineLine('[{"event":"app.started","params":{"appId":"app-1"}}]');
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'app.started');
});

test('classifyFileChange chooses hot-reload vs hot-restart vs pub-get', () => {
  assert.equal(classifyFileChange('lib/widgets/product_card.dart', 'return Container();'), 'hot-reload');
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

test('classifyFlutterLog never emits undefined keys and formatAgentFixPrompt captures location', () => {
  const plain = classifyFlutterLog('No devices found', '14:22:00', 'log-0');
  assert.equal('fileRef' in plain, false);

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
