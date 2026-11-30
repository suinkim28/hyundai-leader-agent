const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function getAppIfAvailable() {
  if (!process.versions || !process.versions.electron) {
    return null;
  }
  try {
    const electron = require('electron');
    return electron && electron.app ? electron.app : null;
  } catch {
    return null;
  }
}

function getProjectRoot() {
  return path.resolve(__dirname, '..');
}

function isPackagedApp() {
  const app = getAppIfAvailable();
  return Boolean(app && app.isPackaged);
}

function getModelsDir() {
  if (process.env.LOCAL_DIARIZER_MODELS_DIR) {
    return path.resolve(process.env.LOCAL_DIARIZER_MODELS_DIR);
  }
  if (isPackagedApp()) {
    return path.join(process.resourcesPath, 'models');
  }
  return path.join(getProjectRoot(), 'resources', 'models');
}

function getConfigDir() {
  return path.join(getProjectRoot(), 'config');
}

function getDefaultsPath() {
  return path.join(getConfigDir(), 'diarizer-defaults.json');
}

function loadDefaults() {
  const raw = fs.readFileSync(getDefaultsPath(), 'utf-8');
  return JSON.parse(raw);
}

function getManifestPath() {
  return path.join(getModelsDir(), 'manifest.json');
}

function loadManifest() {
  const p = getManifestPath();
  if (!fs.existsSync(p)) {
    return { version: '1.0.0', models: [] };
  }
  return JSON.parse(fs.readFileSync(p, 'utf-8'));
}

function resolveModelPath(relPath) {
  const cleanRel = relPath.replace(/^resources[\\/]+models[\\/]+/, '');
  return path.join(getModelsDir(), cleanRel);
}

function findBinary(name) {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const binName = name.endsWith(ext) ? name : `${name}${ext}`;
  const archDir = `${process.platform}-${process.arch}`;
  const osAlias = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : process.platform;
  const builderArchDir = `${osAlias}-${process.arch}`;
  const candidates = [];

  if (isPackagedApp()) {
    candidates.push(path.join(process.resourcesPath, 'bin', binName));
  }
  candidates.push(path.join(getProjectRoot(), 'resources', 'bin', archDir, binName));
  if (builderArchDir !== archDir) {
    candidates.push(path.join(getProjectRoot(), 'resources', 'bin', builderArchDir, binName));
  }
  candidates.push(path.join('/opt/homebrew/bin', binName));
  candidates.push(path.join('/usr/local/bin', binName));
  candidates.push(path.join('/usr/bin', binName));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const found = execFileSync(cmd, [binName], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    if (found && fs.existsSync(found)) {
      return found;
    }
  } catch {
    // Ignore lookup failure
  }

  return null;
}

function getUserDataDir(overrideDir) {
  if (overrideDir) {
    return overrideDir;
  }
  const app = getAppIfAvailable();
  if (app) {
    return app.getPath('userData');
  }
  return path.join(os.homedir(), '.local-meeting-diarizer');
}

function getDefaultStorageRoot() {
  const app = getAppIfAvailable();
  const docsDir = app ? app.getPath('documents') : path.join(os.homedir(), 'Documents');
  return path.join(docsDir, 'LocalMeetingDiarizer');
}

function getSettingsPath(overrideUserDataDir) {
  return path.join(getUserDataDir(overrideUserDataDir), 'settings.json');
}

function loadSettings(overrideUserDataDir) {
  const defaults = loadDefaults();
  const fallback = {
    storageRoot: getDefaultStorageRoot(),
    sttModel: 'large-v3-turbo-q5_0',
    clusteringMode: defaults.diarization.clustering.mode || 'auto',
    numClusters: defaults.diarization.clustering.numClusters ?? -1,
    threshold: defaults.diarization.clustering.threshold ?? 0.85,
    language: 'ko',
    threads: defaults.diarization.embedding.numThreads ?? 4,
    splitMixedTurns: true,
    splitMode: 'lightweight'
  };

  const settingsFile = getSettingsPath(overrideUserDataDir);
  if (!fs.existsSync(settingsFile)) {
    return fallback;
  }
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile, 'utf-8'));
    return { ...fallback, ...saved };
  } catch {
    return fallback;
  }
}

function saveSettings(partial, overrideUserDataDir) {
  const current = loadSettings(overrideUserDataDir);
  const next = { ...current, ...partial };
  const settingsFile = getSettingsPath(overrideUserDataDir);
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

function getEngineStatus(overrideUserDataDir) {
  const manifest = loadManifest();
  const settings = loadSettings(overrideUserDataDir);
  const models = (manifest.models || []).map((m) => {
    const absPath = resolveModelPath(m.path);
    const exists = fs.existsSync(absPath);
    const actualBytes = exists ? fs.statSync(absPath).size : 0;
    return {
      ...m,
      absPath,
      exists,
      actualBytes
    };
  });

  let sherpaAvailable = false;
  let sherpaError = null;
  try {
    require.resolve('sherpa-onnx-node');
    sherpaAvailable = true;
  } catch (err) {
    sherpaError = err instanceof Error ? err.message : String(err);
  }

  const binaries = {
    ffmpeg: findBinary('ffmpeg'),
    ffprobe: findBinary('ffprobe'),
    whisperCli: findBinary('whisper-cli') || findBinary('whisper-cpp')
  };

  return {
    offlineOnly: true,
    platform: `${process.platform}-${process.arch}`,
    modelsDir: getModelsDir(),
    storageRoot: settings.storageRoot,
    models,
    binaries,
    sherpaAvailable,
    sherpaError,
    ready:
      models.length === 5 &&
      models.every((m) => m.exists) &&
      Boolean(binaries.ffmpeg) &&
      Boolean(binaries.whisperCli) &&
      sherpaAvailable
  };
}

module.exports = {
  getProjectRoot,
  getModelsDir,
  getDefaultsPath,
  loadDefaults,
  getManifestPath,
  loadManifest,
  resolveModelPath,
  findBinary,
  getUserDataDir,
  getDefaultStorageRoot,
  getSettingsPath,
  loadSettings,
  saveSettings,
  getEngineStatus
};
