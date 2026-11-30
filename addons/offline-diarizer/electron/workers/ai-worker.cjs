const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const { findBinary, loadDefaults, resolveModelPath } = require('../paths.cjs');
const { parseTranscriptFile, parseWhisperJson } = require('../parsers.cjs');
const {
  alignTranscriptToDiarization,
  formatFinalMarkdown,
  formatRawTranscriptMarkdown
} = require('../aligner.cjs');
const { appendEvent, readJsonSafe, resolveMeetingDir, writeJson } = require('../storage.cjs');

let sherpaModule = null;
function getSherpa() {
  if (!sherpaModule) {
    sherpaModule = require('sherpa-onnx-node');
  }
  return sherpaModule;
}

function postToParent(msg) {
  if (process.parentPort) {
    process.parentPort.postMessage(msg);
  } else if (typeof process.send === 'function') {
    process.send(msg);
  }
}

function sendProgress(jobId, meetingId, stage, progress, message) {
  postToParent({
    type: 'job-progress',
    payload: {
      jobId,
      meetingId,
      stage,
      progress: Math.max(0, Math.min(100, Math.round(progress))),
      message
    }
  });
}

function writePcm16ToWav(pcmBuffer, wavPath, sampleRate = 16000, channels = 1) {
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  fs.writeFileSync(wavPath, Buffer.concat([header, pcmBuffer]));
}

function readPcm16WavAsFloat32(wavPath) {
  const buf = fs.readFileSync(wavPath);
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') {
    throw new Error('유효한 WAV 파일이 아닙니다.');
  }
  let offset = 12;
  let dataOffset = -1;
  let dataSize = 0;
  let sampleRate = 16000;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === 'fmt ' && offset + 24 <= buf.length) {
      sampleRate = buf.readUInt32LE(offset + 12);
    } else if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(chunkSize, buf.length - dataOffset);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0) {
    throw new Error('WAV 파일에서 data 청크를 찾을 수 없습니다.');
  }

  const numSamples = Math.floor(dataSize / 2);
  const samples = new Float32Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    samples[i] = buf.readInt16LE(dataOffset + i * 2) / 32768.0;
  }
  return { samples, sampleRate };
}

async function probeDurationSec(wavPath) {
  const ffprobe = findBinary('ffprobe');
  if (ffprobe) {
    try {
      const { stdout } = await execFileAsync(ffprobe, [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        wavPath
      ]);
      const val = Number(stdout.trim());
      if (Number.isFinite(val) && val > 0) return Number(val.toFixed(2));
    } catch {
      // Fallback to WAV header calculation
    }
  }
  const { samples, sampleRate } = readPcm16WavAsFloat32(wavPath);
  return Number((samples.length / sampleRate).toFixed(2));
}

async function ensureFfmpeg() {
  const ffmpeg = findBinary('ffmpeg');
  if (!ffmpeg) {
    throw new Error('ffmpeg 바이너리를 찾을 수 없습니다. PATH 또는 resources/bin에 ffmpeg를 배치해 주세요.');
  }
  return ffmpeg;
}

async function ensureWhisperCli() {
  const whisperCli = findBinary('whisper-cli') || findBinary('whisper-cpp');
  if (!whisperCli) {
    throw new Error('whisper-cli 바이너리를 찾을 수 없습니다. whisper-cpp 설치 또는 resources/bin 배치가 필요합니다.');
  }
  return whisperCli;
}

async function convertMediaToMeetingAudio(inputPath, meetingDir) {
  const ffmpeg = await ensureFfmpeg();
  const wav16k = path.join(meetingDir, 'audio_16k.wav');
  const m4aPath = path.join(meetingDir, 'audio.m4a');

  await execFileAsync(
    ffmpeg,
    ['-y', '-i', inputPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav16k],
    { maxBuffer: 16 * 1024 * 1024 }
  );

  await execFileAsync(
    ffmpeg,
    ['-y', '-i', wav16k, '-c:a', 'aac', '-b:a', '48k', '-movflags', '+faststart', m4aPath],
    { maxBuffer: 16 * 1024 * 1024 }
  );

  const durationSec = await probeDurationSec(wav16k);
  return { wav16k, m4aPath, durationSec };
}

async function runWhisperStt({ wavPath, meetingDir, sttModelChoice, hints = [] }) {
  const whisperCli = await ensureWhisperCli();
  const defaults = loadDefaults();
  const isSmall = sttModelChoice === 'small-q5_1';
  const cfg = isSmall ? defaults.stt.live : defaults.stt.final;
  const modelPath = resolveModelPath(cfg.modelPath);
  if (!fs.existsSync(modelPath)) {
    throw new Error(`Whisper 모델 파일을 찾을 수 없습니다: ${modelPath}`);
  }

  const outPrefix = path.join(meetingDir, '_whisper_out');
  const outJsonPath = `${outPrefix}.json`;
  if (fs.existsSync(outJsonPath)) fs.unlinkSync(outJsonPath);

  const args = [
    '-m',
    modelPath,
    '-l',
    cfg.language || 'ko',
    '-t',
    String(cfg.threads || 4),
    '-bs',
    String(isSmall ? 1 : cfg.beamSize || 2),
    '-ojf',
    '-of',
    outPrefix,
    '-np',
    '-f',
    wavPath
  ];

  if (!isSmall && hints.length > 0) {
    args.splice(args.length - 2, 0, '--prompt', hints.join(', '));
  }

  await execFileAsync(whisperCli, args, { maxBuffer: 64 * 1024 * 1024 });
  if (!fs.existsSync(outJsonPath)) {
    throw new Error('whisper-cli JSON 출력 파일이 생성되지 않았습니다.');
  }

  const rawJson = JSON.parse(fs.readFileSync(outJsonPath, 'utf-8'));
  try {
    fs.unlinkSync(outJsonPath);
  } catch {
    // Ignore cleanup warning
  }
  const segments = parseWhisperJson(rawJson);
  return { segments, modelId: path.basename(modelPath) };
}

function runLocalDiarization({ wavPath, clusteringMode = 'auto', numClusters = -1, threshold = 0.85 }) {
  const sherpa = getSherpa();
  const defaults = loadDefaults();
  const segPath = resolveModelPath(defaults.diarization.segmentation.modelPath);
  const embPath = resolveModelPath(defaults.diarization.embedding.modelPath);

  if (!fs.existsSync(segPath)) {
    throw new Error(`화자 세그멘테이션 모델이 없습니다: ${segPath}`);
  }
  if (!fs.existsSync(embPath)) {
    throw new Error(`화자 임베딩 모델이 없습니다: ${embPath}`);
  }

  const effectiveClusters = clusteringMode === 'fixed' ? Math.max(1, Number(numClusters) || 2) : -1;
  const effectiveThreshold = Number(threshold) || 0.85;
  const numThreads = defaults.diarization.embedding.numThreads || 4;

  const sd = new sherpa.OfflineSpeakerDiarization({
    segmentation: {
      pyannote: { model: segPath },
      numThreads,
      debug: false,
      provider: 'cpu'
    },
    embedding: {
      model: embPath,
      numThreads,
      debug: false,
      provider: 'cpu'
    },
    clustering: {
      numClusters: effectiveClusters,
      threshold: effectiveThreshold
    },
    minDurationOn: defaults.diarization.segmentation.minDurationOnSec ?? 0.3,
    minDurationOff: defaults.diarization.segmentation.minDurationOffSec ?? 0.5
  });

  const startedAt = Date.now();
  const { samples, sampleRate } = readPcm16WavAsFloat32(wavPath);
  const audioDurSec = samples.length / (sampleRate || 16000);
  const rawSegments = sd.process(samples) || [];
  const elapsedSec = Number(((Date.now() - startedAt) / 1000).toFixed(2));
  const rtf = audioDurSec > 0 ? Number((elapsedSec / audioDurSec).toFixed(4)) : 0;

  const segments = rawSegments.map((s) => ({
    start: Number(Number(s.start).toFixed(3)),
    end: Number(Number(s.end).toFixed(3)),
    speaker: Number(s.speaker)
  }));

  return {
    segments,
    elapsedSec,
    rtf,
    params: {
      mode: clusteringMode === 'fixed' ? 'fixed' : 'auto',
      numClusters: effectiveClusters,
      threshold: effectiveThreshold,
      numThreads
    }
  };
}

async function extractSpeakerSampleClips(wavPath, meetingDir, speakers) {
  const ffmpeg = await ensureFfmpeg();
  const speakersDir = path.join(meetingDir, 'speakers');
  fs.mkdirSync(speakersDir, { recursive: true });

  // Clean previous clips
  for (const file of fs.readdirSync(speakersDir)) {
    if (file.endsWith('.wav')) {
      fs.unlinkSync(path.join(speakersDir, file));
    }
  }

  for (const spk of speakers) {
    if (!spk.sampleWindow || !spk.sampleClipPath) continue;
    const outClip = path.join(meetingDir, spk.sampleClipPath);
    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-ss',
        String(spk.sampleWindow.start),
        '-t',
        String(spk.sampleWindow.duration),
        '-i',
        wavPath,
        '-ac',
        '1',
        '-ar',
        '16000',
        '-c:a',
        'pcm_s16le',
        outClip
      ],
      { maxBuffer: 8 * 1024 * 1024 }
    );
  }
}

async function persistDiarizedResults({
  meetingDir,
  durationSec,
  transcriptSegments,
  diarResult,
  existingSpeakerNames = {},
  splitMixedTurns = true,
  modelsUsed = [],
  hasImportedTranscript = false
}) {
  const defaults = loadDefaults();
  const { turns, speakers } = alignTranscriptToDiarization({
    transcriptSegments,
    diarSegments: diarResult.segments,
    existingSpeakerNames,
    options: {
      fallbackMaxGapSec: defaults.diarization.alignment.fallbackMaxGapSec,
      mixedBlockMinSpeakerRatio: defaults.diarization.alignment.mixedBlockMinSpeakerRatio,
      speakerSampleClipSec: defaults.diarization.alignment.speakerSampleClipSec,
      teamsRemoteAnchorMinOverlap: defaults.diarization.alignment.teamsRemoteAnchorMinOverlap,
      splitMixedTurns
    }
  });

  const wavPath = path.join(meetingDir, 'audio_16k.wav');
  await extractSpeakerSampleClips(wavPath, meetingDir, speakers);

  const speakerNames = {};
  for (const spk of speakers) {
    speakerNames[spk.id] = spk.name;
  }

  const meta = readJsonSafe(path.join(meetingDir, 'meeting.json'));
  meta.durationSec = durationSec;
  meta.status = 'ready';
  meta.error = null;
  meta.speakerCount = speakers.length;
  meta.updatedAt = new Date().toISOString();
  meta.lastDiarizationParams = diarResult.params;
  meta.modelsUsed = [...new Set([...(meta.modelsUsed || []), ...modelsUsed])];

  writeJson(path.join(meetingDir, 'meeting.json'), meta);
  writeJson(path.join(meetingDir, 'raw_segments.json'), transcriptSegments);
  fs.writeFileSync(path.join(meetingDir, 'transcript.md'), formatRawTranscriptMarkdown(transcriptSegments), 'utf-8');

  writeJson(path.join(meetingDir, 'diarization.json'), {
    params: diarResult.params,
    elapsedSec: diarResult.elapsedSec,
    rtf: diarResult.rtf,
    segments: diarResult.segments,
    speakerNames
  });

  const finalData = {
    title: meta.title,
    turns,
    speakers,
    hasImportedTranscript
  };
  writeJson(path.join(meetingDir, 'final.json'), finalData);
  fs.writeFileSync(
    path.join(meetingDir, 'final.md'),
    formatFinalMarkdown({
      title: meta.title,
      createdAt: meta.createdAt,
      durationSec,
      speakers,
      turns
    }),
    'utf-8'
  );

  appendEvent(meetingDir, 'diarization_completed', {
    speakerCount: speakers.length,
    turnCount: turns.length,
    elapsedSec: diarResult.elapsedSec,
    rtf: diarResult.rtf,
    params: diarResult.params
  });

  return meta;
}

async function handleLiveChunk(reqId, payload) {
  const { startSec, endSec, pcmBytes } = payload;
  const whisperCli = await ensureWhisperCli();
  const defaults = loadDefaults();
  const liveModel = resolveModelPath(defaults.stt.live.modelPath);
  if (!fs.existsSync(liveModel)) {
    throw new Error(`실시간 STT 모델이 없습니다: ${liveModel}`);
  }

  const tmpWav = path.join(os.tmpdir(), `lmd_live_${Date.now()}_${Math.random().toString(16).slice(2)}.wav`);
  try {
    writePcm16ToWav(Buffer.from(pcmBytes), tmpWav, 16000, 1);
    const { stdout } = await execFileAsync(
      whisperCli,
      [
        '-m',
        liveModel,
        '-l',
        defaults.stt.live.language || 'ko',
        '-t',
        String(defaults.stt.live.threads || 4),
        '-bs',
        '1',
        '-nt',
        '-np',
        '-f',
        tmpWav
      ],
      { maxBuffer: 4 * 1024 * 1024 }
    );
    const cleaned = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^\[BLANK_AUDIO\]$/i.test(l) && !/^\(.*\)$/.test(l))
      .join(' ')
      .trim();
    postToParent({
      type: 'response',
      reqId,
      ok: true,
      result: { text: cleaned, startSec, endSec }
    });
  } finally {
    try {
      if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
    } catch {
      // Ignore temp cleanup
    }
  }
}

async function handleProcessImport(reqId, payload) {
  const {
    jobId,
    meetingId,
    storageRoot,
    userDataDir,
    mediaPath,
    transcriptPath,
    sttModel,
    clusteringMode,
    numClusters,
    threshold,
    splitMixedTurns
  } = payload;

  const meetingDir = resolveMeetingDir(meetingId, storageRoot, userDataDir);
  try {
    sendProgress(jobId, meetingId, 'audio', 12, 'ffmpeg로 16kHz 표준 오디오를 추출하고 있습니다.');
    const { wav16k, durationSec } = await convertMediaToMeetingAudio(mediaPath, meetingDir);
    const modelsUsed = ['pyannote-segmentation-3.0-int8', 'nemo-titanet-small'];

    let transcriptSegments = [];
    let hasImportedTranscript = false;
    if (transcriptPath && fs.existsSync(transcriptPath)) {
      sendProgress(jobId, meetingId, 'transcript', 35, '기존 전사본을 파싱하고 있습니다.');
      const ext = path.extname(transcriptPath);
      fs.copyFileSync(transcriptPath, path.join(meetingDir, `source_transcript${ext}`));
      transcriptSegments = parseTranscriptFile(transcriptPath);
      if (transcriptSegments.length === 0) {
        throw new Error('가져온 전사본에서 타임스탬프가 포함된 발화 구간을 찾지 못했습니다.');
      }
      hasImportedTranscript = true;
    } else {
      sendProgress(jobId, meetingId, 'stt', 35, `온디바이스 Whisper (${sttModel}) 정밀 전사를 실행 중입니다.`);
      const hintsDoc = readJsonSafe(path.join(meetingDir, 'transcription-hints.json'), { terms: [] });
      const sttRes = await runWhisperStt({
        wavPath: wav16k,
        meetingDir,
        sttModelChoice: sttModel,
        hints: hintsDoc.terms || []
      });
      transcriptSegments = sttRes.segments;
      modelsUsed.push(sttRes.modelId);
    }

    sendProgress(jobId, meetingId, 'diarize', 70, '로컬 CPU 화자분리 (pyannote + TitaNet-small)를 실행 중입니다.');
    const diarResult = runLocalDiarization({
      wavPath: wav16k,
      clusteringMode,
      numClusters,
      threshold
    });

    sendProgress(jobId, meetingId, 'align', 90, '화자 정렬 및 5초 대표 클립을 생성하고 있습니다.');
    await persistDiarizedResults({
      meetingDir,
      durationSec,
      transcriptSegments,
      diarResult,
      splitMixedTurns,
      modelsUsed,
      hasImportedTranscript
    });

    sendProgress(jobId, meetingId, 'done', 100, '모든 처리가 완료되었습니다.');
    postToParent({
      type: 'job-progress',
      payload: { jobId, meetingId, stage: 'done', progress: 100, message: '완료되었습니다.', done: true }
    });
    postToParent({ type: 'response', reqId, ok: true, result: { meetingId } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const meta = readJsonSafe(path.join(meetingDir, 'meeting.json'));
    if (meta) {
      meta.status = 'error';
      meta.error = msg;
      meta.updatedAt = new Date().toISOString();
      writeJson(path.join(meetingDir, 'meeting.json'), meta);
    }
    appendEvent(meetingDir, 'job_error', { message: msg });
    postToParent({
      type: 'job-progress',
      payload: { jobId, meetingId, stage: 'error', progress: 100, message: msg, done: true, error: msg }
    });
    postToParent({ type: 'response', reqId, ok: false, error: msg });
  }
}

async function handleFinalizeRecording(reqId, payload) {
  const {
    jobId,
    meetingId,
    storageRoot,
    userDataDir,
    sttModel,
    clusteringMode,
    numClusters,
    threshold,
    liveSegments
  } = payload;

  const meetingDir = resolveMeetingDir(meetingId, storageRoot, userDataDir);
  try {
    const pcmPath = path.join(meetingDir, 'recording_16k.pcm');
    if (!fs.existsSync(pcmPath) || fs.statSync(pcmPath).size < 3200) {
      throw new Error('녹음된 오디오 데이터가 너무 짧거나 없습니다.');
    }

    sendProgress(jobId, meetingId, 'audio', 15, '녹음 PCM 스트림을 표준 WAV/M4A 파일로 저장하고 있습니다.');
    const pcmBuf = fs.readFileSync(pcmPath);
    const wav16k = path.join(meetingDir, 'audio_16k.wav');
    writePcm16ToWav(pcmBuf, wav16k, 16000, 1);

    const ffmpeg = await ensureFfmpeg();
    const m4aPath = path.join(meetingDir, 'audio.m4a');
    await execFileAsync(
      ffmpeg,
      ['-y', '-i', wav16k, '-c:a', 'aac', '-b:a', '48k', '-movflags', '+faststart', m4aPath],
      { maxBuffer: 16 * 1024 * 1024 }
    );
    const durationSec = await probeDurationSec(wav16k);
    const modelsUsed = ['silero-vad', 'pyannote-segmentation-3.0-int8', 'nemo-titanet-small'];

    let transcriptSegments = [];
    if (sttModel === 'reuse-live' && Array.isArray(liveSegments) && liveSegments.length > 0) {
      transcriptSegments = liveSegments.map((s) => ({
        start: Number(s.start),
        end: Number(s.end),
        text: String(s.text || '').trim()
      })).filter((s) => s.text);
      modelsUsed.push('ggml-small-q5_1.bin');
    } else {
      sendProgress(
        jobId,
        meetingId,
        'stt',
        38,
        `온디바이스 Whisper (${sttModel === 'small-q5_1' ? 'small-q5_1' : 'large-v3-turbo-q5_0'}) 정밀 전사를 실행 중입니다.`
      );
      const hintsDoc = readJsonSafe(path.join(meetingDir, 'transcription-hints.json'), { terms: [] });
      const sttRes = await runWhisperStt({
        wavPath: wav16k,
        meetingDir,
        sttModelChoice: sttModel === 'small-q5_1' ? 'small-q5_1' : 'large-v3-turbo-q5_0',
        hints: hintsDoc.terms || []
      });
      transcriptSegments = sttRes.segments;
      modelsUsed.push(sttRes.modelId);
    }

    if (transcriptSegments.length === 0) {
      transcriptSegments = [{ start: 0, end: Math.max(1, durationSec), text: '(발화 내용이 인식되지 않았습니다.)' }];
    }

    sendProgress(jobId, meetingId, 'diarize', 72, '로컬 CPU 화자분리를 실행 중입니다.');
    const diarResult = runLocalDiarization({
      wavPath: wav16k,
      clusteringMode,
      numClusters,
      threshold
    });

    sendProgress(jobId, meetingId, 'align', 90, '화자 정렬 및 5초 대표 클립을 추출하고 있습니다.');
    await persistDiarizedResults({
      meetingDir,
      durationSec,
      transcriptSegments,
      diarResult,
      splitMixedTurns: true,
      modelsUsed,
      hasImportedTranscript: false
    });

    sendProgress(jobId, meetingId, 'done', 100, '녹음 후처리 및 화자분리가 완료되었습니다.');
    postToParent({
      type: 'job-progress',
      payload: { jobId, meetingId, stage: 'done', progress: 100, message: '완료되었습니다.', done: true }
    });
    postToParent({ type: 'response', reqId, ok: true, result: { meetingId } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const meta = readJsonSafe(path.join(meetingDir, 'meeting.json'));
    if (meta) {
      meta.status = 'error';
      meta.error = msg;
      meta.updatedAt = new Date().toISOString();
      writeJson(path.join(meetingDir, 'meeting.json'), meta);
    }
    appendEvent(meetingDir, 'job_error', { message: msg });
    postToParent({
      type: 'job-progress',
      payload: { jobId, meetingId, stage: 'error', progress: 100, message: msg, done: true, error: msg }
    });
    postToParent({ type: 'response', reqId, ok: false, error: msg });
  }
}

async function handleRediarize(reqId, payload) {
  const { jobId, meetingId, storageRoot, userDataDir, clusteringMode, numClusters, threshold, splitMixedTurns } = payload;
  const meetingDir = resolveMeetingDir(meetingId, storageRoot, userDataDir);
  try {
    const wav16k = path.join(meetingDir, 'audio_16k.wav');
    if (!fs.existsSync(wav16k)) {
      throw new Error('재분리에 필요한 audio_16k.wav 파일이 없습니다.');
    }

    const rawSegments = readJsonSafe(path.join(meetingDir, 'raw_segments.json'));
    if (!Array.isArray(rawSegments) || rawSegments.length === 0) {
      throw new Error('기존 전사 구간 데이터(raw_segments.json)를 찾을 수 없습니다.');
    }

    sendProgress(jobId, meetingId, 'diarize', 45, '새 파라미터로 화자분리를 재실행하고 있습니다.');
    const diarResult = runLocalDiarization({
      wavPath: wav16k,
      clusteringMode,
      numClusters,
      threshold
    });

    const prevDiar = readJsonSafe(path.join(meetingDir, 'diarization.json'), {});
    const meta = readJsonSafe(path.join(meetingDir, 'meeting.json'));
    const durationSec = meta?.durationSec || (await probeDurationSec(wav16k));

    sendProgress(jobId, meetingId, 'align', 85, '새 클러스터와 전사 문단을 재정렬하고 있습니다.');
    await persistDiarizedResults({
      meetingDir,
      durationSec,
      transcriptSegments: rawSegments,
      diarResult,
      existingSpeakerNames: prevDiar.speakerNames || {},
      splitMixedTurns,
      modelsUsed: [],
      hasImportedTranscript: fs.existsSync(path.join(meetingDir, 'source_transcript.vtt')) ||
        fs.existsSync(path.join(meetingDir, 'source_transcript.docx'))
    });

    sendProgress(jobId, meetingId, 'done', 100, '화자분리 재실행이 완료되었습니다.');
    postToParent({
      type: 'job-progress',
      payload: { jobId, meetingId, stage: 'done', progress: 100, message: '완료되었습니다.', done: true }
    });
    postToParent({ type: 'response', reqId, ok: true, result: { meetingId } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    postToParent({
      type: 'job-progress',
      payload: { jobId, meetingId, stage: 'error', progress: 100, message: msg, done: true, error: msg }
    });
    postToParent({ type: 'response', reqId, ok: false, error: msg });
  }
}

async function dispatch(msg) {
  const { reqId, action, payload } = msg || {};
  if (action === 'transcribe-live-chunk') {
    await handleLiveChunk(reqId, payload);
  } else if (action === 'process-import') {
    await handleProcessImport(reqId, payload);
  } else if (action === 'finalize-recording') {
    await handleFinalizeRecording(reqId, payload);
  } else if (action === 'rediarize') {
    await handleRediarize(reqId, payload);
  } else {
    postToParent({ type: 'response', reqId, ok: false, error: `Unknown worker action: ${action}` });
  }
}

if (process.parentPort) {
  process.parentPort.on('message', (event) => {
    dispatch(event.data).catch((err) => {
      postToParent({
        type: 'response',
        reqId: event?.data?.reqId,
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      });
    });
  });
}

module.exports = {
  convertMediaToMeetingAudio,
  runWhisperStt,
  runLocalDiarization,
  persistDiarizedResults,
  extractSpeakerSampleClips,
  writePcm16ToWav,
  readPcm16WavAsFloat32,
  probeDurationSec
};
