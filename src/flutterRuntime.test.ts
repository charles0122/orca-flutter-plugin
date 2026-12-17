import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFlutterCommandArgv,
  findFvmProjectRoot,
  hasFvmMarker,
  formatFlutterSdkLabel,
  parseFvmApiProjectInfo,
  parseFvmApiProjectJson,
  describeSdkMismatch,
  readSdkVersionBesideFlutterBin,
  resolveFlutterRuntime,
} from './flutterRuntime';

function writeFile(filePath: string, content: string) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

test('parseFvmApiProjectJson reads pinnedVersion from fvm api project', () => {
  const json = JSON.stringify({
    project: {
      hasConfig: true,
      pinnedVersion: { name: '3.35.7', type: 'release' },
      dartToolGeneratorVersion: '3.10.0',
    },
  });
  assert.equal(parseFvmApiProjectJson(json), '3.35.7');
  assert.equal(parseFvmApiProjectJson(JSON.stringify({ project: { hasConfig: false } })), null);
  const info = parseFvmApiProjectInfo(json);
  assert.equal(formatFlutterSdkLabel(info), '3.35.7 · Dart 3.10.0');
});

test('describeSdkMismatch warns only when a pin is run with a different SDK', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-flutter-sdk-'));
  writeFile(path.join(root, 'bin', 'flutter'), '#!/bin/sh\n');
  writeFile(path.join(root, 'version'), '3.32.0\n');
  const flutterBin = path.join(root, 'bin', 'flutter');
  assert.equal(readSdkVersionBesideFlutterBin(flutterBin), '3.32.0');
  assert.equal(
    describeSdkMismatch('3.35.7', { bin: flutterBin, argsPrefix: [], env: {}, source: 'path' }),
    'Pinned Flutter 3.35.7, running 3.32.0'
  );
  assert.equal(
    describeSdkMismatch('3.35.7', { bin: flutterBin, argsPrefix: [], env: {}, source: 'fvm:cache' }),
    ''
  );
  assert.equal(describeSdkMismatch(null, { bin: flutterBin, argsPrefix: [], env: {}, source: 'path' }), '');
});

test('findFvmProjectRoot walks up from nested package directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-fvm-root-'));
  writeFile(path.join(root, '.fvm', 'fvm_config.json'), JSON.stringify({ flutterSdkVersion: '3.35.7' }));
  const nested = path.join(root, 'apps', 'mobile');
  writeFile(path.join(nested, 'pubspec.yaml'), 'name: mobile\n');

  assert.equal(hasFvmMarker(root), true);
  assert.equal(findFvmProjectRoot(nested, nested), null);
  assert.equal(findFvmProjectRoot(nested, root), root);
});

test('resolveFlutterRuntime prefers .fvm/flutter_sdk over global flutter', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-fvm-sdk-'));
  const fakeSdk = path.join(root, '.fvm', 'flutter_sdk');
  writeFile(path.join(fakeSdk, 'bin', 'flutter'), '#!/bin/sh\necho fake\n');
  fs.chmodSync(path.join(fakeSdk, 'bin', 'flutter'), 0o755);
  writeFile(path.join(fakeSdk, 'packages', 'flutter_tools', '.sentinel'), '');

  const runtime = resolveFlutterRuntime(root, root);
  assert.equal(runtime.source, 'fvm:flutter_sdk');
  assert.ok(runtime.bin.replace(/\\/g, '/').endsWith('.fvm/flutter_sdk/bin/flutter'));
  assert.equal(runtime.argsPrefix.length, 0);
  assert.ok(runtime.env.FLUTTER_ROOT);
  const cmd = buildFlutterCommandArgv(runtime, ['devices', '--machine']);
  assert.deepEqual(cmd.args, ['devices', '--machine']);
});

test('resolveFlutterRuntime uses fvm cache when only fvm_config.json is present', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-fvm-cache-'));
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-fvm-versions-'));
  const version = '9.9.9-test';
  writeFile(path.join(root, '.fvm', 'fvm_config.json'), JSON.stringify({ flutterSdkVersion: version }));
  writeFile(path.join(cacheRoot, version, 'bin', 'flutter'), '#!/bin/sh\necho cached\n');
  fs.chmodSync(path.join(cacheRoot, version, 'bin', 'flutter'), 0o755);
  writeFile(path.join(cacheRoot, version, 'packages', 'flutter_tools', '.sentinel'), '');

  const prev = process.env.FVM_CACHE_PATH;
  process.env.FVM_CACHE_PATH = cacheRoot;
  try {
    const runtime = resolveFlutterRuntime(root, root);
    assert.equal(runtime.source, 'fvm:cache');
    assert.equal(runtime.bin, path.join(cacheRoot, version, 'bin', 'flutter'));
  } finally {
    if (prev === undefined) delete process.env.FVM_CACHE_PATH;
    else process.env.FVM_CACHE_PATH = prev;
  }
});