import fs from 'node:fs';
import path from 'node:path';
import {
  buildFlutterTargetOption,
  hasDartMainFunction,
  isDartEntrypointBasename,
  isFlutterPubspec,
  mergeFlutterTargetLists,
  parseJsonc,
  parseLaunchConfigurations,
  sortFlutterTargets,
  type FlutterTargetOption,
  type LaunchPreset,
} from './flutterMachine';

const IGNORED_WORKSPACE_DIRS = new Set([
  'node_modules',
  '.git',
  '.dart_tool',
  'build',
  'ios',
  'android',
  'macos',
  'linux',
  'windows',
  'web',
  '.symlinks',
  '.fvm',
  '.orca',
  'dist',
]);

const GENERATED_DART_SUFFIXES = ['.g.dart', '.freezed.dart', '.gr.dart', '.mocks.dart'];

function isGeneratedDartFile(name: string): boolean {
  return GENERATED_DART_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

function normalizePosix(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

function readLaunchPrograms(workspaceRoot: string): string[] {
  const file = path.join(workspaceRoot, '.vscode', 'launch.json');
  try {
    const presets = parseLaunchConfigurations(parseJsonc(fs.readFileSync(file, 'utf8')));
    return presets
      .map((preset) => preset.targetFile?.trim())
      .filter((program): program is string => Boolean(program))
      .map(normalizePosix);
  } catch {
    return [];
  }
}

function findFlutterProjectForFile(
  workspaceRoot: string,
  flutterDirs: string[],
  programPath: string
): { projectAbsDir: string; targetFile: string } | null {
  const normalized = normalizePosix(programPath);
  const absFile = path.isAbsolute(normalized) ? normalized : path.resolve(workspaceRoot, normalized);
  if (!fs.existsSync(absFile)) return null;

  const flutterSet = new Set(flutterDirs.map((d) => path.resolve(d)));
  let dir = path.dirname(absFile);
  const rootResolved = path.resolve(workspaceRoot);
  while (dir.length >= rootResolved.length) {
    if (flutterSet.has(dir)) {
      return {
        projectAbsDir: dir,
        targetFile: normalizePosix(path.relative(dir, absFile)),
      };
    }
    if (dir === rootResolved) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function targetsFromLaunchPrograms(
  workspaceRoot: string,
  flutterDirs: string[],
  programs: string[]
): FlutterTargetOption[] {
  const found: FlutterTargetOption[] = [];
  for (const program of programs) {
    const located = findFlutterProjectForFile(workspaceRoot, flutterDirs, program);
    if (!located) continue;
    const relDir = normalizePosix(path.relative(workspaceRoot, located.projectAbsDir)) || '.';
    found.push(buildFlutterTargetOption(relDir, located.targetFile));
  }
  return found;
}

function shouldTreatAsEntryCandidate(
  fileName: string,
  relFromLib: string,
  explicitPrograms: Set<string>
): boolean {
  if (isDartEntrypointBasename(fileName)) return true;
  const posix = normalizePosix(relFromLib);
  for (const program of explicitPrograms) {
    if (program === posix || program.endsWith(`/${posix}`)) return true;
  }
  return false;
}

function collectDartEntrypoints(
  projectAbsDir: string,
  projectDirRel: string,
  explicitPrograms: Set<string>
): FlutterTargetOption[] {
  const libDir = path.join(projectAbsDir, 'lib');
  if (!fs.existsSync(libDir)) return [];

  const found: FlutterTargetOption[] = [];
  const walkLib = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkLib(fullPath);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith('.dart') || isGeneratedDartFile(entry.name)) continue;

      const relFromLib = normalizePosix(path.relative(libDir, fullPath));
      if (!shouldTreatAsEntryCandidate(entry.name, relFromLib, explicitPrograms)) continue;

      let isEntry = isDartEntrypointBasename(entry.name);
      if (!isEntry) {
        try {
          isEntry = hasDartMainFunction(fs.readFileSync(fullPath, 'utf8'));
        } catch {
          isEntry = false;
        }
      }
      if (!isEntry) continue;

      const targetFile = normalizePosix(path.relative(projectAbsDir, fullPath));
      found.push(buildFlutterTargetOption(projectDirRel, targetFile));
    }
  };

  walkLib(libDir);
  return found;
}

function listFlutterProjectDirs(workspaceRoot: string): string[] {
  const flutterDirs: string[] = [];

  const walkWorkspace = (dir: string, depth: number) => {
    if (depth > 6) return;
    const pubspecPath = path.join(dir, 'pubspec.yaml');
    if (fs.existsSync(pubspecPath)) {
      try {
        const pubspecContent = fs.readFileSync(pubspecPath, 'utf8');
        if (isFlutterPubspec(pubspecContent)) flutterDirs.push(dir);
      } catch {
        // Ignore unreadable pubspec.yaml
      }
    }

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') || IGNORED_WORKSPACE_DIRS.has(entry.name)) continue;
      walkWorkspace(path.join(dir, entry.name), depth + 1);
    }
  };

  walkWorkspace(workspaceRoot, 0);
  return flutterDirs;
}

// Discovers Flutter run targets (no official flutter list-entrypoints command).
export function discoverFlutterTargets(workspaceRoot: string, launchPresets?: LaunchPreset[]): FlutterTargetOption[] {
  const programs = launchPresets
    ? launchPresets
        .map((preset) => preset.targetFile?.trim())
        .filter((program): program is string => Boolean(program))
        .map(normalizePosix)
    : readLaunchPrograms(workspaceRoot);
  const explicitPrograms = new Set(programs);

  const flutterDirs = listFlutterProjectDirs(workspaceRoot);
  const fromLaunch = targetsFromLaunchPrograms(workspaceRoot, flutterDirs, programs);

  const fromLib: FlutterTargetOption[] = [];
  for (const projectAbsDir of flutterDirs) {
    const relDir = normalizePosix(path.relative(workspaceRoot, projectAbsDir)) || '.';
    fromLib.push(...collectDartEntrypoints(projectAbsDir, relDir, explicitPrograms));
  }

  const merged = mergeFlutterTargetLists(fromLaunch, fromLib);
  if (merged.length > 0) return sortFlutterTargets(merged);

  if (flutterDirs.length === 0) return [];

  const fallbackProject = flutterDirs[0];
  const relDir = normalizePosix(path.relative(workspaceRoot, fallbackProject)) || '.';
  return sortFlutterTargets([buildFlutterTargetOption(relDir, 'lib/main.dart')]);
}