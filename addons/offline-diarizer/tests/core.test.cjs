const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const AdmZip = require('adm-zip');

const { getEngineStatus, findBinary, resolveModelPath, loadDefaults } = require('../electron/paths.cjs');
const { parseVtt, parseSrt, parseMarkdownOrText, parseJsonTranscript, parseDocx } = require('../electron/parsers.cjs');
const { alignTranscriptToDiarization } = require('../electron/aligner.cjs');
const {
  createMeetingFolder,
  renameSpeaker,
  mergeSpeakers,
  buildMarkdownExport,
  buildDocxBuffer,
  writeJson
} = require('../electron/storage.cjs');

test('parsers handle VTT with <v>, SRT, Markdown, JSON, and Teams-style DOCX', () => {
  const vtt = [
    'WEBVTT',
    '',
    '00:00:01.000 --> 00:00:04.500',
    '<v 김철수>안녕하세요. 회의를 시작하겠습니다.</v>',
    '',
    '00:00:05.000 --> 00:00:09.000',
    '<v 이영희>네, 준비된 자료 공유합니다.</v>'
  ].join('\n');
  const vttSegs = parseVtt(vtt);
  assert.equal(vttSegs.length, 2);
  assert.equal(vttSegs[0].speaker, '김철수');
  assert.equal(vttSegs[1].start, 5);

  const srt = '1\n00:00:10,000 --> 00:00:14,000\n박민수: 일정 검토 부탁드립니다.\n';
  const srtSegs = parseSrt(srt);
  assert.equal(srtSegs.length, 1);
  assert.equal(srtSegs[0].speaker, '박민수');

  const md = '[00:15] 화자 1: 첫 번째 안건입니다.\n[00:22] 두 번째 안건입니다.\n';
  const mdSegs = parseMarkdownOrText(md);
  assert.equal(mdSegs.length, 2);
  assert.equal(mdSegs[0].start, 15);
  assert.equal(mdSegs[1].start, 22);

  const jsonSegs = parseJsonTranscript(
    JSON.stringify({
      turns: [{ start: 1, end: 3.5, speakerName: '테스터', text: 'JSON 구간입니다.' }]
    })
  );
  assert.equal(jsonSegs.length, 1);
  assert.equal(jsonSegs[0].speaker, '테스터');

  // Create minimal synthetic DOCX
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmd-docx-'));
  try {
    const docxPath = path.join(tmpDir, 'teams.docx');
    const zip = new AdmZip();
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>홍길동   0분 5초</w:t></w:r></w:p>
          <w:p><w:r><w:t>오늘 프로젝트 일정을 공유드립니다.</w:t></w:r></w:p>
          <w:p><w:r><w:t>김영수   0분 12초</w:t></w:r></w:p>
          <w:p><w:r><w:t>네, 확인했습니다.</w:t></w:r></w:p>
        </w:body>
      </w:document>`;
    zip.addFile('word/document.xml', Buffer.from(xml, 'utf-8'));
    zip.writeZip(docxPath);

    const docxSegs = parseDocx(docxPath);
    assert.equal(docxSegs.length, 2);
    assert.equal(docxSegs[0].speaker, '홍길동');
    assert.equal(docxSegs[0].start, 5);
    assert.equal(docxSegs[1].speaker, '김영수');
    assert.equal(docxSegs[1].start, 12);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('aligner maps Teams remote anchor names, splits shared rooms, and splits mixed blocks', () => {
  const diarSegments = [
    { start: 0, end: 5, speaker: 0 },
    { start: 6, end: 11, speaker: 1 },
    { start: 12, end: 17, speaker: 2 },
    { start: 18, end: 22, speaker: 0 },
    { start: 22, end: 26, speaker: 2 },
    { start: 27, end: 37, speaker: 2 }
  ];
  const transcriptSegments = [
    { start: 0, end: 5, speaker: '원격참석자A', text: '안녕하세요, 원격 참석자입니다.' },
    { start: 6, end: 11, speaker: '회의실계정', text: '회의실에서 먼저 보고드립니다.' },
    { start: 12, end: 17, speaker: '회의실계정', text: '회의실 다른 담당자 의견입니다.' },
    { start: 18, end: 26, speaker: '원격참석자A', text: '첫 번째 문장입니다. 두 번째 답변입니다.' },
    { start: 27, end: 37, speaker: '회의실계정', text: '회의실 두 번째 화자의 추가 설명입니다.' }
  ];

  const { turns, speakers } = alignTranscriptToDiarization({
    transcriptSegments,
    diarSegments,
    options: { splitMixedTurns: true }
  });

  const spk0 = speakers.find((s) => s.id === 'spk_0');
  const spk1 = speakers.find((s) => s.id === 'spk_1');
  const spk2 = speakers.find((s) => s.id === 'spk_2');

  // Single unique remote anchor gets real name; shared conference room account splits into (A)/(B)
  assert.equal(spk0.name, '원격참석자A');
  assert.ok(spk1.name.startsWith('회의실계정 ('));
  assert.ok(spk2.name.startsWith('회의실계정 ('));
  assert.ok(spk0.sampleWindow && spk0.sampleWindow.duration <= 5);

  // Last 18~26 block has 50% spk_0 and 50% spk_2 -> should be flagged mixed and split into 2 turns
  const mixedTurns = turns.filter((t) => t.isMixed);
  assert.equal(mixedTurns.length, 2);
  assert.equal(mixedTurns[0].speakerId, 'spk_0');
  assert.equal(mixedTurns[1].speakerId, 'spk_2');
});

test('storage supports create, renameSpeaker, mergeSpeakers, markdown & docx export', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lmd-store-'));
  const tmpUser = fs.mkdtempSync(path.join(os.tmpdir(), 'lmd-user-'));
  try {
    const { meetingDir, meta } = createMeetingFolder({
      title: '주간_검수_테스트',
      sourceType: 'import',
      storageRoot: tmpRoot,
      userDataDir: tmpUser
    });

    meta.status = 'ready';
    meta.durationSec = 30;
    meta.speakerCount = 2;
    writeJson(path.join(meetingDir, 'meeting.json'), meta);
    writeJson(path.join(meetingDir, 'diarization.json'), {
      segments: [
        { start: 0, end: 10, speaker: 0 },
        { start: 11, end: 20, speaker: 1 }
      ],
      speakerNames: { spk_0: '화자 A', spk_1: '화자 B' }
    });
    writeJson(path.join(meetingDir, 'final.json'), {
      title: meta.title,
      speakers: [
        { id: 'spk_0', clusterIndex: 0, paletteIndex: 0, name: '화자 A', speakingSec: 10, turnCount: 1, sampleClipPath: null },
        { id: 'spk_1', clusterIndex: 1, paletteIndex: 1, name: '화자 B', speakingSec: 9, turnCount: 1, sampleClipPath: null }
      ],
      turns: [
        { id: 'turn_1', start: 0, end: 10, speakerId: 'spk_0', speakerName: '화자 A', text: '안건 1 설명' },
        { id: 'turn_2', start: 11, end: 20, speakerId: 'spk_1', speakerName: '화자 B', text: '보충 설명' }
      ]
    });

    const renamed = renameSpeaker(meta.id, 'spk_0', '진행자', { storageRoot: tmpRoot, userDataDir: tmpUser });
    assert.equal(renamed.finalData.speakers[0].name, '진행자');

    const merged = mergeSpeakers(meta.id, 'spk_1', 'spk_0', { storageRoot: tmpRoot, userDataDir: tmpUser });
    assert.equal(merged.finalData.speakers.length, 1);
    assert.equal(merged.finalData.speakers[0].speakingSec, 19);

    const mdOut = buildMarkdownExport(meta.id, { storageRoot: tmpRoot, userDataDir: tmpUser });
    assert.ok(mdOut.includes('진행자'));
    assert.ok(mdOut.includes('안건 1 설명'));

    const docxBuf = await buildDocxBuffer(meta.id, { storageRoot: tmpRoot, userDataDir: tmpUser });
    assert.ok(Buffer.isBuffer(docxBuf) && docxBuf.length > 500);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.rmSync(tmpUser, { recursive: true, force: true });
  }
});

test('offline models and local inference engines (sherpa-onnx + whisper-cli + ffmpeg) run end-to-end', (t) => {
  const status = getEngineStatus();
  if (!status.ready && process.env.REQUIRE_MODELS !== '1') {
    t.skip('Offline models/binaries not installed yet; run npm run download:models or set REQUIRE_MODELS=1');
    return;
  }
  assert.equal(status.offlineOnly, true);
  assert.equal(status.models.length, 5);
  for (const m of status.models) {
    assert.equal(m.exists, true, `Missing model: ${m.path}`);
  }
  assert.ok(status.binaries.ffmpeg, 'ffmpeg must be available');
  assert.ok(status.binaries.whisperCli, 'whisper-cli must be available');
  assert.equal(status.sherpaAvailable, true, 'sherpa-onnx-node must load');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmd-smoke-'));
  try {
    const wavPath = path.join(tmpDir, 'tone.wav');
    execFileSync(status.binaries.ffmpeg, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-ar',
      '16000',
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      wavPath
    ]);

    const defaults = loadDefaults();
    const sherpa = require('sherpa-onnx-node');
    const sd = new sherpa.OfflineSpeakerDiarization({
      segmentation: {
        pyannote: { model: resolveModelPath(defaults.diarization.segmentation.modelPath) },
        numThreads: 2,
        debug: false,
        provider: 'cpu'
      },
      embedding: {
        model: resolveModelPath(defaults.diarization.embedding.modelPath),
        numThreads: 2,
        debug: false,
        provider: 'cpu'
      },
      clustering: {
        numClusters: -1,
        threshold: 0.85
      },
      minDurationOn: 0.3,
      minDurationOff: 0.5
    });
    const segs = sd.process(new Float32Array(16000 * 2));
    assert.ok(Array.isArray(segs));

    const whisperOut = execFileSync(
      status.binaries.whisperCli,
      ['-m', resolveModelPath(defaults.stt.live.modelPath), '-l', 'ko', '-t', '2', '-bs', '1', '-nt', '-np', '-f', wavPath],
      { encoding: 'utf-8' }
    );
    assert.equal(typeof whisperOut, 'string');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
