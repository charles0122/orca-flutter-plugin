import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverFlutterTargets } from './flutterDiscovery';

function writeFile(filePath: string, content: string) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

test('discoverFlutterTargets finds flavor mains and launch.json programs in nested lib', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-flutter-discover-'));
  writeFile(
    path.join(root, 'pubspec.yaml'),
    'name: sample\nenvironment:\n  sdk: ">=3.3.0 <4.0.0"\ndependencies:\n  flutter:\n    sdk: flutter\n'
  );
  writeFile(path.join(root, 'lib', 'main.dart'), 'void main() => runApp(const App());');
  writeFile(path.join(root, 'lib', 'flavor', 'main_overseas.dart'), 'void main() => runApp(const OverseasApp());');
  writeFile(
    path.join(root, '.vscode', 'launch.json'),
    JSON.stringify({
      configurations: [
        { name: 'Overseas', type: 'dart', request: 'launch', program: 'lib/flavor/main_overseas.dart' },
      ],
    })
  );

  const targets = discoverFlutterTargets(root);
  const ids = targets.map((t) => t.id);
  assert.ok(ids.includes('.::lib/main.dart'));
  assert.ok(ids.includes('.::lib/flavor/main_overseas.dart'));
  assert.equal(ids.length, 2);
});

test('discoverFlutterTargets does not treat arbitrary lib dart files with main as entries', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-flutter-discover-'));
  writeFile(
    path.join(root, 'pubspec.yaml'),
    'name: sample\nenvironment:\n  sdk: ">=3.0.0 <4.0.0"\ndependencies:\n  flutter:\n    sdk: flutter\n'
  );
  writeFile(path.join(root, 'lib', 'main.dart'), 'void main() => runApp(const App());');
  writeFile(path.join(root, 'lib', 'tools', 'cli_runner.dart'), 'void main() {}');

  const targets = discoverFlutterTargets(root);
  assert.equal(targets.length, 1);
  assert.equal(targets[0]?.targetFile, 'lib/main.dart');
});