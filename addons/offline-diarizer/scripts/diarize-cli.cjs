#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');

const { getEngineStatus, resolveModelPath, loadDefaults } = require('../electron/paths.cjs');
const { parseTranscriptFile } = require('../electron/parsers.cjs');
const {
  createMeetingFolder,
  listMeetings,
  getMeeting,
  renameSpeaker,
  mergeSpeakers,
  saveTranscriptionHints,
  buildMarkdownExport,
  buildDocxBuffer
} = require('../electron/storage.cjs');
const {
  convertMediaToMeetingAudio,
  runWhisperStt,
  runLocalDiarization,
  persistDiarizedResults
} = require('../electron/workers/ai-worker.cjs');

function printHelp() {
  console.log(`사용법: node scripts/diarize-cli.cjs <명령> [옵션]

명령:
  status [--json]
      오프라인 모델 및 실행 바이너리(ffmpeg, whisper-cli, sherpa-onnx) 준비 상태를 확인합니다.

  run --audio <파일> [--transcript <전사파일>] [--title <제목>] [--out-root <저장루트>]
      [--stt large-v3-turbo-q5_0|small-q5_1] [--mode auto|fixed] [--clusters <N>]
      [--threshold 0.85] [--hints <용어집파일>] [--no-split-mixed] [--json]
      음성/영상 파일에서 화자분리를 수행하고 YYMMDD_제목/ 폴더를 생성합니다.

  list [--out-root <저장루트>] [--json]
      저장된 회의 폴더 목록을 조회합니다.

  rename --meeting-id <ID> --speaker-id <spk_0> --name <실명> [--out-root <저장루트>] [--json]
      화자 ID를 실명으로 변경하고 final.json / final.md를 갱신합니다.

  merge --meeting-id <ID> --source <spk_1> --target <spk_0> [--out-root <저장루트>] [--json]
      동일인으로 확인된 두 화자 클러스터를 병합합니다.

  export --meeting-id <ID> --format <md|docx> --out <출력경로> [--out-root <저장루트>]
      확정된 회의록을 Markdown 또는 Word(.docx) 파일로 내보냅니다.
`);
}

function parseFlags(args) {
  const opts = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--no-split-mixed') opts.splitMixedTurns = false;
    else if (a.startsWith('--')) {
      const key = a.slice(2);
      const val = args[++i];
      if (val === undefined) throw new Error(`옵션 값이 누락되었습니다: ${a}`);
      opts[key] = val;
    } else {
      opts._.push(a);
    }
  }
  return opts;
}

function loadHintsFile(hintsPath) {
  const resolved = path.resolve(hintsPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`용어집 파일을 찾을 수 없습니다: ${resolved}`);
  }
  const raw = fs.readFileSync(resolved, 'utf-8').trim();
  if (!raw) return [];
  if (resolved.endsWith('.json')) {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((x) => String(x).trim()).filter(Boolean);
    if (Array.isArray(parsed.terms)) return parsed.terms.map((x) => String(x).trim()).filter(Boolean);
    return [];
  }
  return raw
    .split(/\r?\n|,/)
    .map((line) => line.replace(/^[-*]\s*/, '').trim())
    .filter((line) => line && !line.startsWith('#'));
}

function checkRunPrerequisites(hasTranscript, sttModelChoice) {
  const status = getEngineStatus();
  const missing = [];
  if (!status.sherpaAvailable) missing.push(`sherpa-onnx-node (${status.sherpaError || '미설치'})`);
  if (!status.binaries.ffmpeg) missing.push('ffmpeg');

  const defaults = loadDefaults();
  const segModel = resolveModelPath(defaults.diarization.segmentation.modelPath);
  const embModel = resolveModelPath(defaults.diarization.embedding.modelPath);
  if (!fs.existsSync(segModel)) missing.push(defaults.diarization.segmentation.modelPath);
  if (!fs.existsSync(embModel)) missing.push(defaults.diarization.embedding.modelPath);

  if (!hasTranscript) {
    if (!status.binaries.whisperCli) missing.push('whisper-cli');
    const sttRel = sttModelChoice === 'small-q5_1' ? defaults.stt.live.modelPath : defaults.stt.final.modelPath;
    if (!fs.existsSync(resolveModelPath(sttRel))) missing.push(sttRel);
  }

  if (missing.length > 0) {
    throw new Error(`필수 실행 구성 요소가 부족합니다: ${missing.join(', ')}`);
  }
}

async function cmdRun(opts) {
  const audioPath = opts.audio ? path.resolve(opts.audio) : null;
  if (!audioPath || !fs.existsSync(audioPath)) {
    throw new Error('유효한 --audio 파일 경로를 지정해 주세요.');
  }

  const transcriptPath = opts.transcript ? path.resolve(opts.transcript) : null;
  if (transcriptPath && !fs.existsSync(transcriptPath)) {
    throw new Error(`전사본 파일을 찾을 수 없습니다: ${transcriptPath}`);
  }

  const sttModel = opts.stt === 'small-q5_1' ? 'small-q5_1' : 'large-v3-turbo-q5_0';
  checkRunPrerequisites(Boolean(transcriptPath), sttModel);

  const storageRoot = opts['out-root'] ? path.resolve(opts['out-root']) : undefined;
  const title = opts.title || path.basename(audioPath, path.extname(audioPath));
  const { meetingDir, meta } = createMeetingFolder({
    title,
    sourceType: 'import',
    storageRoot
  });

  const hints = opts.hints ? loadHintsFile(opts.hints) : [];
  if (hints.length > 0) {
    saveTranscriptionHints(meta.id, hints, { storageRoot });
  }

  const { wav16k, durationSec } = await convertMediaToMeetingAudio(audioPath, meetingDir);
  const modelsUsed = ['pyannote-segmentation-3.0-int8', 'nemo-titanet-small'];

  let transcriptSegments = [];
  let hasImportedTranscript = false;
  if (transcriptPath) {
    const ext = path.extname(transcriptPath);
    fs.copyFileSync(transcriptPath, path.join(meetingDir, `source_transcript${ext}`));
    transcriptSegments = parseTranscriptFile(transcriptPath);
    if (transcriptSegments.length === 0) {
      throw new Error('전사본에서 타임스탬프가 포함된 발화 구간을 찾지 못했습니다.');
    }
    hasImportedTranscript = true;
  } else {
    const sttRes = await runWhisperStt({
      wavPath: wav16k,
      meetingDir,
      sttModelChoice: sttModel,
      hints
    });
    transcriptSegments = sttRes.segments;
    modelsUsed.push(sttRes.modelId);
  }

  const clusteringMode = opts.mode === 'fixed' ? 'fixed' : 'auto';
  const numClusters = opts.clusters !== undefined ? Number(opts.clusters) : -1;
  const threshold = opts.threshold !== undefined ? Number(opts.threshold) : 0.85;
  const diarResult = runLocalDiarization({
    wavPath: wav16k,
    clusteringMode,
    numClusters,
    threshold
  });

  await persistDiarizedResults({
    meetingDir,
    durationSec,
    transcriptSegments,
    diarResult,
    splitMixedTurns: opts.splitMixedTurns !== false,
    modelsUsed,
    hasImportedTranscript
  });

  const result = getMeeting(meta.id, { storageRoot });
  const output = {
    meetingId: result.meta.id,
    meetingDir: result.meta.meetingDir,
    finalMarkdownPath: path.join(result.meta.meetingDir, 'final.md'),
    finalJsonPath: path.join(result.meta.meetingDir, 'final.json'),
    durationSec: result.meta.durationSec,
    diarizationRtf: diarResult.rtf,
    speakers: (result.finalData?.speakers || []).map((s) => ({
      id: s.id,
      name: s.name,
      speakingSec: s.speakingSec,
      turnCount: s.turnCount,
      sampleClipPath: s.sampleClipPath ? path.join(result.meta.meetingDir, s.sampleClipPath) : null
    }))
  };

  if (opts.json) {
    console.log(JSON.stringify(output, null, 2));
    return;
  }
  console.log(`화자분리 완료: ${output.meetingId}`);
  console.log(`- 폴더: ${output.meetingDir}`);
  console.log(`- 회의록 Markdown: ${output.finalMarkdownPath}`);
  console.log(`- 구조화 JSON: ${output.finalJsonPath}`);
  console.log('- 검출 화자:');
  for (const spk of output.speakers) {
    console.log(`  * ${spk.id} (${spk.name}): ${spk.speakingSec}초, ${spk.turnCount}턴 | 샘플: ${spk.sampleClipPath || '없음'}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    printHelp();
    return;
  }

  const cmd = args[0];
  const opts = parseFlags(args.slice(1));
  if (opts.help) {
    printHelp();
    return;
  }
  const storageRoot = opts['out-root'] ? path.resolve(opts['out-root']) : undefined;

  if (cmd === 'status') {
    const status = getEngineStatus();
    if (opts.json) {
      console.log(JSON.stringify(status, null, 2));
    } else {
      console.log(`오프라인 실행 준비 상태: ${status.ready ? '준비됨' : '미완료'}`);
      console.log(`- 플랫폼: ${status.platform}`);
      console.log(`- 모델 경로: ${status.modelsDir}`);
      console.log(`- sherpa-onnx-node: ${status.sherpaAvailable ? '사용 가능' : '미설치'}`);
      console.log(`- ffmpeg: ${status.binaries.ffmpeg || '미설치'}`);
      console.log(`- whisper-cli: ${status.binaries.whisperCli || '미설치'}`);
      for (const m of status.models) {
        console.log(`  * ${m.id}: ${m.exists ? 'OK' : 'MISSING'} (${m.mb} MB)`);
      }
    }
    return;
  }

  if (cmd === 'run') {
    await cmdRun(opts);
    return;
  }

  if (cmd === 'list') {
    const items = listMeetings({ storageRoot });
    if (opts.json) {
      console.log(JSON.stringify(items, null, 2));
    } else if (items.length === 0) {
      console.log('저장된 회의가 없습니다.');
    } else {
      for (const item of items) {
        console.log(`${item.id} | ${item.title} | ${item.status} | 화자 ${item.speakerCount}명 | ${item.meetingDir}`);
      }
    }
    return;
  }

  if (cmd === 'rename') {
    if (!opts['meeting-id'] || !opts['speaker-id'] || !opts.name) {
      throw new Error('rename 명령에는 --meeting-id, --speaker-id, --name 옵션이 필요합니다.');
    }
    const updated = renameSpeaker(opts['meeting-id'], opts['speaker-id'], opts.name, { storageRoot });
    if (opts.json) console.log(JSON.stringify(updated.finalData.speakers, null, 2));
    else console.log(`화자 이름 변경 완료: ${opts['speaker-id']} -> ${opts.name}`);
    return;
  }

  if (cmd === 'merge') {
    if (!opts['meeting-id'] || !opts.source || !opts.target) {
      throw new Error('merge 명령에는 --meeting-id, --source, --target 옵션이 필요합니다.');
    }
    const updated = mergeSpeakers(opts['meeting-id'], opts.source, opts.target, { storageRoot });
    if (opts.json) console.log(JSON.stringify(updated.finalData.speakers, null, 2));
    else console.log(`화자 병합 완료: ${opts.source} -> ${opts.target}`);
    return;
  }

  if (cmd === 'export') {
    if (!opts['meeting-id'] || !opts.out) {
      throw new Error('export 명령에는 --meeting-id, --out 옵션이 필요합니다.');
    }
    const format = (opts.format || 'md').toLowerCase();
    const outPath = path.resolve(opts.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    if (format === 'docx') {
      const buf = await buildDocxBuffer(opts['meeting-id'], { storageRoot });
      fs.writeFileSync(outPath, buf);
    } else {
      const md = buildMarkdownExport(opts['meeting-id'], { storageRoot });
      fs.writeFileSync(outPath, md, 'utf-8');
    }
    console.log(`내보내기 완료: ${outPath}`);
    return;
  }

  throw new Error(`알 수 없는 명령입니다: ${cmd}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
