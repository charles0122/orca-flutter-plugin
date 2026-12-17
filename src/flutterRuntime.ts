import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type FlutterRuntimeSource =
  | 'fvm:flutter_sdk'
  | 'fvm:versions'
  | 'fvm:cache'
  | 'fvm:cli'
  | 'flutter_root'
  | 'path'
  | 'fallback';

export interface FlutterRuntime {
  bin: string;
  /** Extra argv before flutter subcommand, e.g. `['flutter']` when bin is `fvm`. */
  argsPrefix: string[];
  env: NodeJS.ProcessEnv;
  source: FlutterRuntimeSource;
  /** Directory that owns `.fvm` when resolved through FVM. */
  fvmRoot?: string;
}

function pathExists(target: string): boolean {
  if (!target) return false;
  try {
    return fs.existsSync(target);
  } catch {
    return false;
  }
}

function readFvmSdkVersion(fvmRoot: string): string | null {
  const configPath = path.join(fvmRoot, '.fvm', 'fvm_config.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { flutterSdkVersion?: unknown };
    if (typeof parsed.flutterSdkVersion === 'string' && parsed.flutterSdkVersion.trim()) {
      return parsed.flutterSdkVersion.trim();
    }
  } catch {
    // ignore
  }

  const fvmrcPath = path.join(fvmRoot, '.fvmrc');
  try {
    const parsed = JSON.parse(fs.readFileSync(fvmrcPath, 'utf8')) as { flutter?: unknown };
    if (typeof parsed.flutter === 'string' && parsed.flutter.trim()) {
      return parsed.flutter.trim();
    }
  } catch {
    // ignore
  }

  try {
    const version = fs.readFileSync(path.join(fvmRoot, '.fvm', 'version'), 'utf8').trim();
    if (version) return version;
  } catch {
    // ignore
  }

  return null;
}

export interface FvmApiProjectInfo {
  hasConfig: boolean;
  pinnedVersion: string | null;
  projectPath: string | null;
  /** Dart SDK bundled with the pinned Flutter (from `fvm api project`). */
  dartSdkVersion: string | null;
}

export function parseFvmApiProjectInfo(stdout: string): FvmApiProjectInfo | null {
  try {
    const parsed = JSON.parse(stdout) as {
      project?: { path?: unknown; hasConfig?: unknown; pinnedVersion?: { name?: unknown } };
    };
    const project = parsed.project;
    if (!project) return null;
    const hasConfig = project.hasConfig === true;
    const name = project.pinnedVersion?.name;
    const pinnedVersion = typeof name === 'string' && name.trim() ? name.trim() : null;
    const projectPath = typeof project.path === 'string' && project.path.trim() ? project.path.trim() : null;
    const dartRaw = (project as { dartToolGeneratorVersion?: unknown }).dartToolGeneratorVersion;
    const dartSdkVersion = typeof dartRaw === 'string' && dartRaw.trim() ? dartRaw.trim() : null;
    return { hasConfig, pinnedVersion, projectPath, dartSdkVersion };
  } catch {
    return null;
  }
}

export function parseFvmApiProjectJson(stdout: string): string | null {
  const info = parseFvmApiProjectInfo(stdout);
  if (!info?.hasConfig) return null;
  return info.pinnedVersion;
}

function fvmCliOnPath(pathEnv: string): string | null {
  return findFvmCliOnPath(pathEnv);
}

function runtimeFromFvmCli(fvmCli: string, baseEnv: NodeJS.ProcessEnv, fvmRoot?: string): FlutterRuntime {
  return {
    bin: fvmCli,
    argsPrefix: ['flutter'],
    env: mergePathEnv([path.dirname(fvmCli)], baseEnv),
    source: 'fvm:cli',
    ...(fvmRoot ? { fvmRoot } : {}),
  };
}

/** FVM project metadata from `fvm api project` (FVM resolves the owning project from cwd). */
export function queryFvmApiProject(
  projectAbsDir: string,
  baseEnv: NodeJS.ProcessEnv = process.env
): Promise<FvmApiProjectInfo | null> {
  const fvmCli = fvmCliOnPath(baseEnv.PATH || '');
  if (!fvmCli) return Promise.resolve(null);

  return new Promise((resolve) => {
    execFile(fvmCli, ['api', 'project'], { cwd: projectAbsDir, env: baseEnv, timeout: 5000 }, (err, stdout) => {
      if (err || !stdout) {
        resolve(null);
        return;
      }
      resolve(parseFvmApiProjectInfo(stdout));
    });
  });
}

/** Pinned Flutter version via `fvm api project`. */
export function queryFvmFlutterVersion(
  projectAbsDir: string,
  baseEnv: NodeJS.ProcessEnv = process.env
): Promise<string | null> {
  return queryFvmApiProject(projectAbsDir, baseEnv).then((info) =>
    info?.hasConfig ? info.pinnedVersion : null
  );
}

export function hasFvmMarker(dir: string): boolean {
  return (
    pathExists(path.join(dir, '.fvm', 'fvm_config.json')) ||
    pathExists(path.join(dir, '.fvm', 'flutter_sdk')) ||
    pathExists(path.join(dir, '.fvmrc'))
  );
}

/** Walk upward from startDir until stopDir (inclusive) or filesystem root. */
export function findFvmProjectRoot(startDir: string, stopDir?: string): string | null {
  let dir = path.resolve(startDir);
  const stop = stopDir ? path.resolve(stopDir) : null;

  while (true) {
    if (hasFvmMarker(dir)) return dir;
    if (stop && dir === stop) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return null;
}

function fvmVersionsCacheDir(): string {
  if (process.env.FVM_CACHE_PATH?.trim()) {
    return process.env.FVM_CACHE_PATH.trim();
  }
  return path.join(os.homedir(), 'fvm', 'versions');
}

function resolveFlutterBinFromSdkRoot(sdkRoot: string): string | null {
  const bin = path.join(sdkRoot, 'bin', 'flutter');
  return pathExists(bin) ? bin : null;
}

function runtimeFromFlutterBin(
  flutterBin: string,
  source: FlutterRuntimeSource,
  baseEnv: NodeJS.ProcessEnv,
  fvmRoot?: string
): FlutterRuntime {
  let sdkRoot = path.dirname(path.dirname(flutterBin));
  try {
    if (pathExists(flutterBin) && fs.lstatSync(flutterBin).isSymbolicLink()) {
      sdkRoot = path.dirname(path.dirname(fs.realpathSync(flutterBin)));
    }
  } catch {
    // keep computed sdkRoot
  }

  return {
    bin: flutterBin,
    argsPrefix: [],
    env: { ...baseEnv, FLUTTER_ROOT: sdkRoot },
    source,
    ...(fvmRoot ? { fvmRoot } : {}),
  };
}

function findFvmCliOnPath(pathEnv: string): string | null {
  const home = os.homedir();
  const name = process.platform === 'win32' ? 'fvm.bat' : 'fvm';
  const candidates = [
    ...pathEnv.split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, name)),
    path.join(home, '.pub-cache', 'bin', name),
    '/opt/homebrew/bin/fvm',
    '/usr/local/bin/fvm',
  ];
  for (const candidate of candidates) {
    if (pathExists(candidate)) return candidate;
  }
  return null;
}

function mergePathEnv(extraDirs: string[], baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const currentPath = baseEnv.PATH || '';
  const mergedPath = [...new Set([...extraDirs, ...currentPath.split(path.delimiter).filter(Boolean)])].join(
    path.delimiter
  );
  return { ...baseEnv, PATH: mergedPath };
}

/**
 * Resolves which Flutter executable to invoke.
 * When `.fvm` / `.fvmrc` is present, prefers that SDK over global `flutter` on PATH.
 */
export function resolveFlutterRuntime(projectAbsDir: string, workspaceRoot: string): FlutterRuntime {
  const home = os.homedir();
  const baseEnv = { ...process.env };
  const fvmRoot =
    findFvmProjectRoot(projectAbsDir, workspaceRoot) ?? findFvmProjectRoot(projectAbsDir) ?? undefined;
  const pinnedFvmVersion = fvmRoot ? readFvmSdkVersion(fvmRoot) : null;

  if (fvmRoot) {
    const sdkLink = path.join(fvmRoot, '.fvm', 'flutter_sdk');
    if (pathExists(sdkLink)) {
      let sdkRoot = sdkLink;
      try {
        sdkRoot = fs.realpathSync(sdkLink);
      } catch {
        // use link path
      }
      const flutterBin = resolveFlutterBinFromSdkRoot(sdkRoot);
      if (flutterBin) {
        return runtimeFromFlutterBin(flutterBin, 'fvm:flutter_sdk', baseEnv, fvmRoot);
      }
    }

    const version = readFvmSdkVersion(fvmRoot);
    if (version) {
      const localVersionBin = resolveFlutterBinFromSdkRoot(path.join(fvmRoot, '.fvm', 'versions', version));
      if (localVersionBin) {
        return runtimeFromFlutterBin(localVersionBin, 'fvm:versions', baseEnv, fvmRoot);
      }

      const cacheBin = resolveFlutterBinFromSdkRoot(path.join(fvmVersionsCacheDir(), version));
      if (cacheBin) {
        return runtimeFromFlutterBin(cacheBin, 'fvm:cache', baseEnv, fvmRoot);
      }
    }

    const fvmCli = fvmCliOnPath(baseEnv.PATH || '');
    if (fvmCli) {
      return runtimeFromFvmCli(fvmCli, baseEnv, fvmRoot);
    }
  }

  const skipFvmGlobalDefault = Boolean(fvmRoot && pinnedFvmVersion);
  const globalCandidates = [
    process.env.FLUTTER_ROOT && !skipFvmGlobalDefault
      ? path.join(process.env.FLUTTER_ROOT, 'bin', 'flutter')
      : '',
    skipFvmGlobalDefault ? '' : path.join(home, 'fvm', 'default', 'bin', 'flutter'),
    path.join(home, 'flutter', 'bin', 'flutter'),
    path.join(home, 'development', 'flutter', 'bin', 'flutter'),
    '/opt/homebrew/bin/flutter',
    '/usr/local/bin/flutter',
  ].filter(Boolean);

  const foundBin = globalCandidates.find((candidate) => pathExists(candidate));
  const extraDirs = [
    foundBin ? path.dirname(foundBin) : '',
    path.join(home, '.pub-cache', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ].filter(Boolean);

  if (foundBin) {
    return runtimeFromFlutterBin(foundBin, process.env.FLUTTER_ROOT ? 'flutter_root' : 'path', mergePathEnv(extraDirs, baseEnv));
  }

  return {
    bin: 'flutter',
    argsPrefix: [],
    env: mergePathEnv(extraDirs, baseEnv),
    source: 'fallback',
  };
}

export function buildFlutterCommandArgv(runtime: FlutterRuntime, flutterArgs: string[]): { bin: string; args: string[] } {
  return { bin: runtime.bin, args: [...runtime.argsPrefix, ...flutterArgs] };
}

/** `dart` next to the resolved Flutter, or `fvm dart` when the runtime is the FVM CLI. */
export function dartCommandArgv(runtime: FlutterRuntime, dartArgs: string[]): { bin: string; args: string[] } {
  const base = path.basename(runtime.bin);
  if (runtime.source === 'fvm:cli' || base === 'fvm' || base === 'fvm.bat') {
    return { bin: runtime.bin, args: ['dart', ...dartArgs] };
  }
  const dartName = process.platform === 'win32' ? 'dart.bat' : 'dart';
  const sibling = path.join(path.dirname(runtime.bin), dartName);
  if (pathExists(sibling)) return { bin: sibling, args: dartArgs };
  return { bin: dartName, args: dartArgs };
}

export function readPinnedFlutterVersion(projectAbsDir: string, workspaceRoot: string): string | null {
  const fvmRoot = findFvmProjectRoot(projectAbsDir, workspaceRoot) ?? findFvmProjectRoot(projectAbsDir);
  return fvmRoot ? readFvmSdkVersion(fvmRoot) : null;
}

/** Flutter SDK `version` file beside `bin/flutter`. Empty when the binary is a bare PATH name. */
export function readSdkVersionBesideFlutterBin(flutterBin: string): string | null {
  if (!flutterBin || !flutterBin.includes(path.sep)) return null;
  const sdkRoot = path.dirname(path.dirname(flutterBin));
  try {
    const version = fs.readFileSync(path.join(sdkRoot, 'version'), 'utf8').trim().split('\n')[0]?.trim();
    return version || null;
  } catch {
    return null;
  }
}

/**
 * Empty when there is no pin, or the run already goes through that FVM pin.
 * Otherwise a short warning naming both versions.
 */
export function describeSdkMismatch(pinned: string | null, runtime: FlutterRuntime): string {
  if (!pinned) return '';
  if (runtime.source.startsWith('fvm:')) return '';
  const running = readSdkVersionBesideFlutterBin(runtime.bin);
  if (running && (running === pinned || running.startsWith(`${pinned}+`) || running.startsWith(`${pinned}-`))) {
    return '';
  }
  if (running) return `Pinned Flutter ${pinned}, running ${running}`;
  return `Pinned Flutter ${pinned}, running ${runtime.source}`;
}

export function formatFlutterCommand(runtime: FlutterRuntime, flutterArgs: string[]): string {
  const { bin, args } = buildFlutterCommandArgv(runtime, flutterArgs);
  return [bin, ...args].join(' ');
}

/**
 * Resolves Flutter executable for a run entry. Prefers `fvm flutter` when FVM reports a configured project.
 */
export async function resolveFlutterRuntimeAsync(
  projectAbsDir: string,
  workspaceRoot: string
): Promise<FlutterRuntime> {
  const baseEnv = { ...process.env };
  const direct = resolveFlutterRuntime(projectAbsDir, workspaceRoot);
  if (direct.source !== 'fallback') return direct;

  const fvmCli = fvmCliOnPath(baseEnv.PATH || '');
  if (!fvmCli) return direct;

  const api = await queryFvmApiProject(projectAbsDir, baseEnv);
  if (api?.hasConfig && api.projectPath) {
    const fromFvmRoot = resolveFlutterRuntime(projectAbsDir, api.projectPath);
    if (fromFvmRoot.source !== 'fallback') return fromFvmRoot;
  }
  if (api?.hasConfig) {
    return runtimeFromFvmCli(fvmCli, baseEnv, api.projectPath ?? undefined);
  }
  return direct;
}

/** Label for toolbar badge: Flutter pin plus bundled Dart when known. */
export function formatFlutterSdkLabel(info: FvmApiProjectInfo | null): string {
  if (!info?.pinnedVersion) return '';
  if (info.dartSdkVersion) return `${info.pinnedVersion} · Dart ${info.dartSdkVersion}`;
  return info.pinnedVersion;
}