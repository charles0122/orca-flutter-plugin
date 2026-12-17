import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRestartCommand,
  classifyFileChange,
  classifyFlutterLog,
  parseMachineLine,
} from './flutterMachine';
import { generateOrcaPluginFiles, toPluginSlug } from './pluginTemplates';
import { buildZipBytes, crc32 } from './zipBuilder';

test('toPluginSlug normalizes camelCase and spaces and avoids reserved orca- prefix', () => {
  assert.equal(toPluginSlug('FlutterPilot'), 'flutter-pilot');
  assert.equal(toPluginSlug('DartPulse'), 'dart-pulse');
  assert.equal(toPluginSlug('OrcaFlutter'), 'flutter-orca');
  assert.equal(toPluginSlug('Orca Flutter Studio'), 'flutter-studio-orca');
});

test('classifyFileChange handles hot reload vs restart vs pub get', () => {
  assert.equal(classifyFileChange('lib/cards/item_card.dart', 'BorderRadius.circular(16)'), 'hot-reload');
  assert.equal(classifyFileChange('lib/pages/home.dart', '@override void initState() {}'), 'hot-restart');
  assert.equal(classifyFileChange('pubspec.yaml'), 'pub-get');
  assert.equal(classifyFileChange('lib/models/order.dart', '@freezed class Order {}'), 'build-runner');
});

test('parseMachineLine and buildRestartCommand behave deterministically', () => {
  const events = parseMachineLine('[{"event":"app.debugPort","params":{"wsUri":"ws://127.0.0.1:8181"}}]');
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'app.debugPort');

  const cmd = buildRestartCommand(3, 'app-9', true);
  assert.equal(cmd.method, 'app.restart');
  assert.equal(cmd.params?.fullRestart, true);
});

test('classifyFlutterLog extracts RenderFlex overflow metadata', () => {
  const log = classifyFlutterLog(
    'A RenderFlex overflowed by 32 pixels on the right at lib/widgets/cart_bar.dart:64:9',
    '10:15:02',
    'id-1'
  );
  assert.equal(log.severity, 'warning');
  assert.equal(log.fileRef, 'lib/widgets/cart_bar.dart:64:9');
});

test('generateOrcaPluginFiles and buildZipBytes create valid archive with PK signature', () => {
  const files = generateOrcaPluginFiles({
    name: 'HotFin',
    slug: 'hot-fin',
    enableAutoReload: true,
    enableDartMcp: true,
    enableWidgetInspectPrompt: true,
    enableEnvOverrides: true,
  });
  const manifestFile = files.find((f) => f.path === 'orca-plugin.json');
  assert.ok(manifestFile);
  const parsedManifest = JSON.parse(manifestFile.content) as {
    id: string;
    version: string;
    engines: { orca: string };
    capabilities: Array<{ kind: string }>;
    contributes: {
      mcpServers: Array<{ name: string; command: string; args: string[] }>;
    };
  };
  assert.equal(parsedManifest.id, 'hot-fin');
  assert.equal(parsedManifest.version, '0.3.1');
  assert.equal(parsedManifest.engines.orca, '>=1.4.276');
  assert.deepEqual(parsedManifest.contributes.mcpServers, [
    {
      name: 'dart',
      command: 'dart',
      args: ['mcp-server', '--force-roots-fallback'],
    },
  ]);
  assert.deepEqual(parsedManifest.capabilities[0], { kind: 'workspace:read' });
  const readmeFile = files.find((f) => f.path === 'README.md');
  assert.ok(readmeFile);
  assert.match(readmeFile.content, /From plugins/);

  const panelFile = files.find((f) => f.path === 'src/panel.tsx');
  assert.ok(panelFile);
  assert.match(panelFile.content, /plugin\.request\(/);
  assert.match(panelFile.content, /label="Run Entry"/);
  assert.match(panelFile.content, /label="Target Device"/);
  assert.match(panelFile.content, /ui\.has\('Tabs'\)/);
  assert.match(panelFile.content, /<Badge tone=\{isRunning \? 'success' : 'neutral'\}>\{state\.status\}<\/Badge>/);

  const zipBytes = buildZipBytes(files.map((f) => ({ path: f.path, content: f.content })));
  assert.equal(zipBytes[0], 0x50); // 'P'
  assert.equal(zipBytes[1], 0x4b); // 'K'
  const zipAscii = new TextDecoder().decode(zipBytes);
  assert.match(zipAscii, /orca-plugin\.json/);
  assert.ok(crc32(new TextEncoder().encode('hello')) > 0);
});
