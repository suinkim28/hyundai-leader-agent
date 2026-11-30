#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const defaultModelsDir = process.env.LOCAL_DIARIZER_MODELS_DIR
  ? path.resolve(process.env.LOCAL_DIARIZER_MODELS_DIR)
  : path.join(projectRoot, 'resources', 'models');
const manifestPath = path.join(projectRoot, 'resources', 'models', 'manifest.json');

function printHelp() {
  console.log(`사용법: node scripts/download-models.mjs [옵션]

옵션:
  --check                 모델 5종의 존재 여부, 크기, SHA-256 무결성만 검증합니다.
  --from-bundle <zip경로>  오프라인 번들 ZIP 파일(예: local-diarizer-bundle-v1.zip)에서 모델을 추출합니다.
  --only <id1,id2>        지정한 모델 ID만 내려받거나 검증합니다.
  --force                 이미 존재하는 모델도 다시 내려받습니다.
  --models-dir <경로>      모델 저장 경로를 지정합니다 (기본: resources/models).
  --help                  이 도움말을 출력합니다.
`);
}

function parseArgs(argv) {
  const opts = {
    check: false,
    force: false,
    fromBundle: null,
    only: null,
    modelsDir: defaultModelsDir,
    help: false
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check') opts.check = true;
    else if (arg === '--force') opts.force = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--from-bundle') opts.fromBundle = argv[++i];
    else if (arg === '--only') {
      const raw = argv[++i] || '';
      opts.only = new Set(raw.split(',').map((s) => s.trim()).filter(Boolean));
    } else if (arg === '--models-dir') opts.modelsDir = path.resolve(argv[++i]);
    else throw new Error(`알 수 없는 옵션입니다: ${arg}`);
  }
  return opts;
}

function resolveTargetPath(modelsDir, relManifestPath) {
  const cleanRel = relManifestPath.replace(/^resources[\\/]+models[\\/]+/, '');
  return path.join(modelsDir, cleanRel);
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function verifyModel(model, targetPath) {
  if (!fs.existsSync(targetPath)) {
    return { ok: false, reason: 'missing', actualBytes: 0, actualSha256: null };
  }
  const actualBytes = fs.statSync(targetPath).size;
  if (model.bytes && actualBytes !== model.bytes) {
    return { ok: false, reason: `size mismatch (expected ${model.bytes}, got ${actualBytes})`, actualBytes, actualSha256: null };
  }
  const actualSha256 = await sha256File(targetPath);
  if (model.sha256 && actualSha256 !== model.sha256) {
    return { ok: false, reason: `sha256 mismatch (expected ${model.sha256}, got ${actualSha256})`, actualBytes, actualSha256 };
  }
  return { ok: true, reason: 'ok', actualBytes, actualSha256 };
}

async function downloadToFile(url, destPath, label) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const partPath = `${destPath}.part`;
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`다운로드 실패 (${res.status} ${res.statusText}): ${url}`);
  }

  const totalBytes = Number(res.headers.get('content-length') || 0);
  const out = fs.createWriteStream(partPath);
  let downloaded = 0;
  let lastLoggedPct = -10;

  const reader = res.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      downloaded += value.byteLength;
      if (!out.write(value)) {
        await new Promise((resolve) => out.once('drain', resolve));
      }
      if (totalBytes > 0) {
        const pct = Math.floor((downloaded / totalBytes) * 100);
        if (pct - lastLoggedPct >= 20 || pct === 100) {
          lastLoggedPct = pct;
          console.log(`  [${label}] ${pct}% (${(downloaded / (1024 * 1024)).toFixed(1)} MB)`);
        }
      }
    }
    await new Promise((resolve, reject) => {
      out.end(resolve);
      out.on('error', reject);
    });
    fs.renameSync(partPath, destPath);
  } catch (err) {
    out.destroy();
    if (fs.existsSync(partPath)) fs.rmSync(partPath, { force: true });
    throw err;
  }
}

function findFileRecursive(dir, filename) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFileRecursive(full, filename);
      if (hit) return hit;
    } else if (entry.name === filename) {
      return full;
    }
  }
  return null;
}

async function installFromUrl(model, targetPath) {
  if (model.sourceUrl.endsWith('.tar.bz2')) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmd-model-'));
    const archivePath = path.join(tmpDir, 'archive.tar.bz2');
    const extractDir = path.join(tmpDir, 'extracted');
    try {
      await downloadToFile(model.sourceUrl, archivePath, model.id);
      fs.mkdirSync(extractDir, { recursive: true });
      execFileSync('tar', ['-xjf', archivePath, '-C', extractDir], { stdio: 'inherit' });
      const targetName = path.basename(targetPath);
      const found = findFileRecursive(extractDir, targetName);
      if (!found) {
        throw new Error(`압축 해제 결과에서 ${targetName} 파일을 찾지 못했습니다.`);
      }
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.copyFileSync(found, targetPath);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    return;
  }
  await downloadToFile(model.sourceUrl, targetPath, model.id);
}

async function extractFromBundle(zipPath, models, modelsDir) {
  if (!fs.existsSync(zipPath)) {
    throw new Error(`번들 ZIP 파일을 찾을 수 없습니다: ${zipPath}`);
  }
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const AdmZip = require('adm-zip');
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();

  for (const model of models) {
    const cleanRel = model.path.replace(/^resources[\\/]+models[\\/]+/, '').replace(/\\/g, '/');
    const targetPath = resolveTargetPath(modelsDir, model.path);
    const match = entries.find((e) => {
      if (e.isDirectory) return false;
      const norm = e.entryName.replace(/\\/g, '/');
      return norm === cleanRel || norm.endsWith(`/${cleanRel}`) || norm === model.path.replace(/\\/g, '/');
    });
    if (!match) {
      console.warn(`[경고] 번들에서 모델을 찾지 못했습니다: ${cleanRel}`);
      continue;
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, match.getData());
    console.log(`[추출] ${model.id} -> ${targetPath}`);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  const targetModels = (manifest.models || []).filter((m) => !opts.only || opts.only.has(m.id));
  if (targetModels.length === 0) {
    throw new Error('대상 모델이 없습니다. manifest.json 또는 --only 값을 확인해 주세요.');
  }

  if (opts.fromBundle) {
    await extractFromBundle(path.resolve(opts.fromBundle), targetModels, opts.modelsDir);
  }

  let allOk = true;
  for (const model of targetModels) {
    const targetPath = resolveTargetPath(opts.modelsDir, model.path);
    let check = await verifyModel(model, targetPath);

    if (!opts.check && !opts.fromBundle && (!check.ok || opts.force)) {
      console.log(`[다운로드] ${model.id} (${model.mb} MB) <- ${model.sourceUrl}`);
      await installFromUrl(model, targetPath);
      check = await verifyModel(model, targetPath);
    }

    if (check.ok) {
      console.log(`[OK] ${model.id} (${(check.actualBytes / (1024 * 1024)).toFixed(2)} MB)`);
    } else {
      console.error(`[FAIL] ${model.id}: ${check.reason} (${targetPath})`);
      allOk = false;
    }
  }

  if (!allOk) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
