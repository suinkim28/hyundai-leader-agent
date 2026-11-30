const fs = require('node:fs');
const path = require('node:path');
const { Document, HeadingLevel, Packer, Paragraph, TextRun } = require('docx');
const { loadSettings } = require('./paths.cjs');
const { formatFinalMarkdown, formatTimestamp } = require('./aligner.cjs');

function sanitizeFolderPart(name) {
  const cleaned = String(name || '새 회의')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 60);
  return cleaned || '새_회의';
}

function formatYymmdd(date = new Date()) {
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yy}${mm}${dd}`;
}

function getStorageRoot(overrideRoot, overrideUserDataDir) {
  const root = overrideRoot || loadSettings(overrideUserDataDir).storageRoot;
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function createMeetingFolder({ title, sourceType = 'import', labels = [], storageRoot, userDataDir }) {
  const root = getStorageRoot(storageRoot, userDataDir);
  const datePrefix = formatYymmdd();
  const baseName = `${datePrefix}_${sanitizeFolderPart(title)}`;
  let folderName = baseName;
  let suffix = 2;
  while (fs.existsSync(path.join(root, folderName))) {
    folderName = `${baseName}_${suffix}`;
    suffix++;
  }
  const meetingDir = path.join(root, folderName);
  fs.mkdirSync(meetingDir, { recursive: true });
  fs.mkdirSync(path.join(meetingDir, 'speakers'), { recursive: true });

  const nowIso = new Date().toISOString();
  const meta = {
    id: folderName,
    folderName,
    title: title || folderName,
    createdAt: nowIso,
    updatedAt: nowIso,
    durationSec: 0,
    sourceType,
    status: sourceType === 'recording' ? 'recording' : 'processing',
    speakerCount: 0,
    labels,
    modelsUsed: [],
    lastDiarizationParams: null,
    error: null
  };

  writeJson(path.join(meetingDir, 'meeting.json'), meta);
  appendEvent(meetingDir, 'meeting_created', { title: meta.title, sourceType });
  return { meetingDir, meta };
}

function readJsonSafe(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(obj, null, 2), 'utf-8');
}

function appendEvent(meetingDir, type, payload = {}) {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), type, ...payload });
  fs.appendFileSync(path.join(meetingDir, 'events.jsonl'), `${line}\n`, 'utf-8');
}

function resolveMeetingDir(meetingId, storageRoot, userDataDir) {
  const root = getStorageRoot(storageRoot, userDataDir);
  const safeId = path.basename(String(meetingId || ''));
  const dir = path.join(root, safeId);
  if (!safeId || !fs.existsSync(dir)) {
    throw new Error(`회의 폴더를 찾을 수 없습니다: ${meetingId}`);
  }
  return dir;
}

function listMeetings({ storageRoot, userDataDir } = {}) {
  const root = getStorageRoot(storageRoot, userDataDir);
  const entries = fs.readdirSync(root, { withFileTypes: true });
  const items = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const meetingDir = path.join(root, entry.name);
    const meta = readJsonSafe(path.join(meetingDir, 'meeting.json'));
    if (!meta) continue;
    const finalJson = readJsonSafe(path.join(meetingDir, 'final.json'));
    const speakerCount =
      finalJson && Array.isArray(finalJson.speakers) ? finalJson.speakers.length : meta.speakerCount || 0;
    items.push({
      ...meta,
      id: entry.name,
      folderName: entry.name,
      meetingDir,
      speakerCount,
      hasAudio: fs.existsSync(path.join(meetingDir, 'audio.m4a')) || fs.existsSync(path.join(meetingDir, 'audio_16k.wav'))
    });
  }

  items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return items;
}

function getMeeting(meetingId, opts = {}) {
  const meetingDir = resolveMeetingDir(meetingId, opts.storageRoot, opts.userDataDir);
  const meta = readJsonSafe(path.join(meetingDir, 'meeting.json'));
  const finalData = readJsonSafe(path.join(meetingDir, 'final.json'));
  const diarization = readJsonSafe(path.join(meetingDir, 'diarization.json'));
  const hints = readJsonSafe(path.join(meetingDir, 'transcription-hints.json'), { terms: [] });
  const audioFile = fs.existsSync(path.join(meetingDir, 'audio.m4a'))
    ? 'audio.m4a'
    : fs.existsSync(path.join(meetingDir, 'audio_16k.wav'))
      ? 'audio_16k.wav'
      : null;

  return {
    meta: { ...meta, id: path.basename(meetingDir), folderName: path.basename(meetingDir), meetingDir },
    finalData,
    diarization,
    hints: Array.isArray(hints.terms) ? hints.terms : [],
    audioFile
  };
}

function renameMeeting(meetingId, newTitle, opts = {}) {
  const meetingDir = resolveMeetingDir(meetingId, opts.storageRoot, opts.userDataDir);
  const metaPath = path.join(meetingDir, 'meeting.json');
  const meta = readJsonSafe(metaPath);
  if (!meta) throw new Error('meeting.json을 찾을 수 없습니다.');
  const trimmed = String(newTitle || '').trim();
  if (!trimmed) throw new Error('회의 제목을 입력해 주세요.');
  meta.title = trimmed;
  meta.updatedAt = new Date().toISOString();
  writeJson(metaPath, meta);

  const finalPath = path.join(meetingDir, 'final.json');
  const finalData = readJsonSafe(finalPath);
  if (finalData) {
    finalData.title = trimmed;
    writeJson(finalPath, finalData);
    fs.writeFileSync(
      path.join(meetingDir, 'final.md'),
      formatFinalMarkdown({
        title: trimmed,
        createdAt: meta.createdAt,
        durationSec: meta.durationSec,
        speakers: finalData.speakers || [],
        turns: finalData.turns || []
      }),
      'utf-8'
    );
  }
  appendEvent(meetingDir, 'meeting_renamed', { title: trimmed });
  return getMeeting(meetingId, opts);
}

function deleteMeeting(meetingId, opts = {}) {
  const meetingDir = resolveMeetingDir(meetingId, opts.storageRoot, opts.userDataDir);
  fs.rmSync(meetingDir, { recursive: true, force: true });
  return { deleted: meetingId };
}

function syncFinalMarkdownAndMeta(meetingDir, meta, finalData) {
  meta.updatedAt = new Date().toISOString();
  meta.speakerCount = (finalData.speakers || []).length;
  writeJson(path.join(meetingDir, 'meeting.json'), meta);
  writeJson(path.join(meetingDir, 'final.json'), finalData);
  fs.writeFileSync(
    path.join(meetingDir, 'final.md'),
    formatFinalMarkdown({
      title: meta.title,
      createdAt: meta.createdAt,
      durationSec: meta.durationSec,
      speakers: finalData.speakers || [],
      turns: finalData.turns || []
    }),
    'utf-8'
  );
}

function renameSpeaker(meetingId, speakerId, newName, opts = {}) {
  const meetingDir = resolveMeetingDir(meetingId, opts.storageRoot, opts.userDataDir);
  const meta = readJsonSafe(path.join(meetingDir, 'meeting.json'));
  const finalData = readJsonSafe(path.join(meetingDir, 'final.json'));
  const diarization = readJsonSafe(path.join(meetingDir, 'diarization.json'));
  if (!meta || !finalData) throw new Error('화자 정보를 찾을 수 없습니다.');

  const trimmed = String(newName || '').trim();
  if (!trimmed) throw new Error('화자 이름을 입력해 주세요.');

  for (const spk of finalData.speakers || []) {
    if (spk.id === speakerId) spk.name = trimmed;
  }
  for (const turn of finalData.turns || []) {
    if (turn.speakerId === speakerId) turn.speakerName = trimmed;
  }
  if (diarization) {
    diarization.speakerNames = diarization.speakerNames || {};
    diarization.speakerNames[speakerId] = trimmed;
    writeJson(path.join(meetingDir, 'diarization.json'), diarization);
  }

  syncFinalMarkdownAndMeta(meetingDir, meta, finalData);
  appendEvent(meetingDir, 'speaker_renamed', { speakerId, newName: trimmed });
  return getMeeting(meetingId, opts);
}

function mergeSpeakers(meetingId, sourceSpeakerId, targetSpeakerId, opts = {}) {
  if (!sourceSpeakerId || !targetSpeakerId || sourceSpeakerId === targetSpeakerId) {
    throw new Error('병합할 서로 다른 화자 2명을 선택해 주세요.');
  }
  const meetingDir = resolveMeetingDir(meetingId, opts.storageRoot, opts.userDataDir);
  const meta = readJsonSafe(path.join(meetingDir, 'meeting.json'));
  const finalData = readJsonSafe(path.join(meetingDir, 'final.json'));
  const diarization = readJsonSafe(path.join(meetingDir, 'diarization.json'));
  if (!meta || !finalData) throw new Error('화자분리 결과 파일이 없습니다.');

  const source = (finalData.speakers || []).find((s) => s.id === sourceSpeakerId);
  const target = (finalData.speakers || []).find((s) => s.id === targetSpeakerId);
  if (!source || !target) throw new Error('대상 화자를 찾을 수 없습니다.');

  for (const turn of finalData.turns || []) {
    if (turn.speakerId === sourceSpeakerId) {
      turn.speakerId = target.id;
      turn.speakerName = target.name;
    }
  }

  // Recompute turn counts & merge consecutive same-speaker turns that share the same speaker
  const collapsed = [];
  for (const turn of finalData.turns || []) {
    const prev = collapsed[collapsed.length - 1];
    if (
      prev &&
      prev.speakerId === turn.speakerId &&
      !prev.isMixed &&
      !turn.isMixed &&
      turn.start - prev.end <= 1.5 &&
      prev.text.length + turn.text.length <= 280
    ) {
      prev.text = `${prev.text} ${turn.text}`.trim();
      prev.end = Math.max(prev.end, turn.end);
    } else {
      collapsed.push({ ...turn, id: `turn_${collapsed.length + 1}` });
    }
  }
  finalData.turns = collapsed;

  target.speakingSec = Number((target.speakingSec + source.speakingSec).toFixed(1));
  finalData.speakers = (finalData.speakers || []).filter((s) => s.id !== sourceSpeakerId);
  for (const spk of finalData.speakers) {
    spk.turnCount = finalData.turns.filter((t) => t.speakerId === spk.id).length;
  }

  if (diarization) {
    diarization.speakerNames = diarization.speakerNames || {};
    diarization.speakerNames[sourceSpeakerId] = target.name;
    if (Array.isArray(diarization.segments)) {
      for (const seg of diarization.segments) {
        if (`spk_${seg.speaker}` === sourceSpeakerId && Number.isInteger(target.clusterIndex) && target.clusterIndex >= 0) {
          seg.speaker = target.clusterIndex;
        }
      }
    }
    writeJson(path.join(meetingDir, 'diarization.json'), diarization);
  }

  syncFinalMarkdownAndMeta(meetingDir, meta, finalData);
  appendEvent(meetingDir, 'speakers_merged', {
    sourceSpeakerId,
    sourceName: source.name,
    targetSpeakerId,
    targetName: target.name
  });
  return getMeeting(meetingId, opts);
}

function reassignTurnSpeaker(meetingId, turnId, newSpeakerId, opts = {}) {
  const meetingDir = resolveMeetingDir(meetingId, opts.storageRoot, opts.userDataDir);
  const meta = readJsonSafe(path.join(meetingDir, 'meeting.json'));
  const finalData = readJsonSafe(path.join(meetingDir, 'final.json'));
  if (!meta || !finalData) throw new Error('전사 결과를 찾을 수 없습니다.');

  const spk = (finalData.speakers || []).find((s) => s.id === newSpeakerId);
  if (!spk) throw new Error('지정한 화자를 찾을 수 없습니다.');

  const turn = (finalData.turns || []).find((t) => t.id === turnId);
  if (!turn) throw new Error('지정한 발화 문단을 찾을 수 없습니다.');

  turn.speakerId = spk.id;
  turn.speakerName = spk.name;
  turn.isMixed = false;

  for (const s of finalData.speakers) {
    s.turnCount = finalData.turns.filter((t) => t.speakerId === s.id).length;
  }

  syncFinalMarkdownAndMeta(meetingDir, meta, finalData);
  appendEvent(meetingDir, 'turn_reassigned', { turnId, newSpeakerId });
  return getMeeting(meetingId, opts);
}

function saveTranscriptionHints(meetingId, terms, opts = {}) {
  const meetingDir = resolveMeetingDir(meetingId, opts.storageRoot, opts.userDataDir);
  const cleanTerms = [...new Set((terms || []).map((t) => String(t).trim()).filter(Boolean))];
  writeJson(path.join(meetingDir, 'transcription-hints.json'), { terms: cleanTerms });
  appendEvent(meetingDir, 'hints_updated', { count: cleanTerms.length });
  return cleanTerms;
}

function buildMarkdownExport(meetingId, opts = {}) {
  const data = getMeeting(meetingId, opts);
  if (!data.finalData) {
    throw new Error('내보낼 화자분리 결과가 아직 없습니다.');
  }
  return formatFinalMarkdown({
    title: data.meta.title,
    createdAt: data.meta.createdAt,
    durationSec: data.meta.durationSec,
    speakers: data.finalData.speakers || [],
    turns: data.finalData.turns || []
  });
}

async function buildDocxBuffer(meetingId, opts = {}) {
  const data = getMeeting(meetingId, opts);
  if (!data.finalData) {
    throw new Error('내보낼 화자분리 결과가 아직 없습니다.');
  }
  const { meta, finalData } = data;
  const children = [
    new Paragraph({
      text: meta.title,
      heading: HeadingLevel.HEADING_1
    }),
    new Paragraph({
      children: [
        new TextRun({ text: '생성 시각: ', bold: true }),
        new TextRun({ text: String(meta.createdAt || '') })
      ]
    }),
    new Paragraph({
      children: [
        new TextRun({ text: '녹음 길이: ', bold: true }),
        new TextRun({ text: formatTimestamp(meta.durationSec) })
      ]
    }),
    new Paragraph({
      children: [
        new TextRun({ text: '검출 화자: ', bold: true }),
        new TextRun({
          text: (finalData.speakers || []).map((s) => `${s.name} (${formatTimestamp(s.speakingSec)})`).join(', ')
        })
      ]
    }),
    new Paragraph({
      text: '화자분리 회의록',
      heading: HeadingLevel.HEADING_2
    })
  ];

  for (const turn of finalData.turns || []) {
    const mixedLabel = turn.isMixed ? ' [혼합 검토]' : '';
    children.push(
      new Paragraph({
        spacing: { before: 120, after: 40 },
        children: [
          new TextRun({ text: `[${formatTimestamp(turn.start)}] `, bold: true, color: '6700E6' }),
          new TextRun({ text: `${turn.speakerName}${mixedLabel}`, bold: true }),
          new TextRun({ text: `  ${turn.text}` })
        ]
      })
    );
  }

  const doc = new Document({
    sections: [{ children }]
  });
  return Packer.toBuffer(doc);
}

module.exports = {
  sanitizeFolderPart,
  formatYymmdd,
  getStorageRoot,
  createMeetingFolder,
  readJsonSafe,
  writeJson,
  appendEvent,
  resolveMeetingDir,
  listMeetings,
  getMeeting,
  renameMeeting,
  deleteMeeting,
  renameSpeaker,
  mergeSpeakers,
  reassignTurnSpeaker,
  saveTranscriptionHints,
  buildMarkdownExport,
  buildDocxBuffer
};
