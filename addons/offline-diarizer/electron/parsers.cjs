const fs = require('node:fs');
const path = require('node:path');
const AdmZip = require('adm-zip');

function parseTimeToSeconds(raw) {
  const cleaned = String(raw || '').trim().replace(',', '.');
  if (!cleaned) return null;
  const parts = cleaned.split(':').map((x) => Number(x));
  if (parts.some((n) => Number.isNaN(n))) return null;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 1) {
    return parts[0];
  }
  return null;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)));
}

function stripTags(str) {
  return decodeXmlEntities(String(str || '').replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSegments(segments) {
  const sorted = [...segments]
    .filter((s) => s && typeof s.text === 'string' && s.text.trim().length > 0 && Number.isFinite(s.start))
    .sort((a, b) => a.start - b.start);

  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    if (!Number.isFinite(cur.end) || cur.end <= cur.start) {
      const next = sorted[i + 1];
      cur.end = next && next.start > cur.start ? Math.min(next.start, cur.start + 15) : cur.start + 4;
    }
    cur.start = Number(cur.start.toFixed(3));
    cur.end = Number(cur.end.toFixed(3));
    cur.text = cur.text.trim();
    if (cur.speaker) {
      cur.speaker = String(cur.speaker).trim();
    }
  }
  return sorted;
}

function parseVtt(content) {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  const segments = [];
  const timeRe = /^(\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}\s+-->\s+(\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}/;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (timeRe.test(line)) {
      const match = line.match(/^((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{3})\s+-->\s+((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{3})/);
      const start = parseTimeToSeconds(match[1]);
      const end = parseTimeToSeconds(match[2]);
      i++;
      const textLines = [];
      while (i < lines.length && lines[i].trim() !== '') {
        textLines.push(lines[i]);
        i++;
      }
      const rawText = textLines.join(' ').trim();
      let speaker = null;
      let cleanText = rawText;
      const vMatch = rawText.match(/^<v\s+([^>]+)>([\s\S]*?)(?:<\/v>)?$/i);
      if (vMatch) {
        speaker = decodeXmlEntities(vMatch[1].trim());
        cleanText = stripTags(vMatch[2]);
      } else {
        cleanText = stripTags(rawText);
      }
      if (start !== null && end !== null && cleanText) {
        segments.push({ start, end, text: cleanText, speaker });
      }
    } else {
      i++;
    }
  }
  return normalizeSegments(segments);
}

function parseSrt(content) {
  const blocks = content.replace(/^\uFEFF/, '').trim().split(/\r?\n\s*\r?\n/);
  const segments = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;
    const match = lines[timeIdx].match(/^(\d{2}:\d{2}:\d{2}[.,]\d{3})\s+-->\s+(\d{2}:\d{2}:\d{2}[.,]\d{3})/);
    if (!match) continue;
    const start = parseTimeToSeconds(match[1]);
    const end = parseTimeToSeconds(match[2]);
    let body = stripTags(lines.slice(timeIdx + 1).join(' '));
    let speaker = null;
    const colonMatch = body.match(/^([^:]{1,40}):\s+(.+)$/);
    if (colonMatch) {
      speaker = colonMatch[1].trim();
      body = colonMatch[2].trim();
    }
    if (start !== null && end !== null && body) {
      segments.push({ start, end, text: body, speaker });
    }
  }
  return normalizeSegments(segments);
}

function parseMarkdownOrText(content) {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  const segments = [];
  let current = null;

  const patterns = [
    // [01:23] 화자: 내용  OR [00:01:23] 내용
    /^[-*]?\s*\[((?:\d{1,2}:)?\d{2}:\d{2}(?:\.\d+)?)\](?:\s*([^:]{1,40}):)?\s*(.+)$/,
    // **01:23** **화자**: 내용 OR 01:23 화자: 내용
    /^(?:\*\*)?((?:\d{1,2}:)?\d{2}:\d{2})(?:\*\*)?\s+(?:\*\*)?([^:]{1,40})(?:\*\*)?:\s*(.+)$/,
    // 01:23 - 내용  or 00:01:23 내용
    /^((?:\d{1,2}:)?\d{2}:\d{2})\s+(.+)$/
  ];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    let matched = false;
    for (let idx = 0; idx < patterns.length; idx++) {
      const m = line.match(patterns[idx]);
      if (!m) continue;
      const start = parseTimeToSeconds(m[1]);
      if (start === null) continue;
      let speaker = null;
      let text = '';
      if (idx === 0 || idx === 1) {
        speaker = m[2] ? m[2].trim() : null;
        text = m[3].trim();
      } else {
        text = m[2].trim();
        const spkMatch = text.match(/^([^:]{1,40}):\s+(.+)$/);
        if (spkMatch) {
          speaker = spkMatch[1].trim();
          text = spkMatch[2].trim();
        }
      }
      if (current) segments.push(current);
      current = { start, end: NaN, text, speaker };
      matched = true;
      break;
    }

    if (!matched && current) {
      // Check if line looks like "화자   01:23" header without text yet, skip noisy separators
      if (!/^[-=_]{3,}$/.test(line)) {
        current.text = `${current.text} ${line}`.trim();
      }
    }
  }
  if (current) segments.push(current);
  return normalizeSegments(segments);
}

function extractDocxParagraphs(filePath) {
  const zip = new AdmZip(filePath);
  const entry = zip.getEntry('word/document.xml');
  if (!entry) {
    throw new Error('DOCX 파일에서 word/document.xml을 찾을 수 없습니다.');
  }
  const xml = entry.getData().toString('utf-8');
  const paragraphs = [];
  const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
  let pMatch;
  while ((pMatch = pRe.exec(xml)) !== null) {
    const inner = pMatch[1]
      .replace(/<w:tab\s*\/>/g, ' ')
      .replace(/<w:br[^>]*\/>/g, '\n');
    const textParts = [];
    const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
    let tMatch;
    while ((tMatch = tRe.exec(inner)) !== null) {
      textParts.push(decodeXmlEntities(tMatch[1]));
    }
    const joined = textParts.join('').trim();
    if (joined) {
      paragraphs.push(joined);
    }
  }
  return paragraphs;
}

function parseDocx(filePath) {
  const paragraphs = extractDocxParagraphs(filePath);
  const segments = [];
  // Teams DOCX patterns:
  // Pattern 1: Single line header like "홍길동   0분 12초" or "홍길동 12:34" or "00:12:34 홍길동" followed by body paragraph(s)
  // Pattern 2: Merged lines inside one <w:p> via <w:br/>: "홍길동   0분 12초\n발화 내용"
  // Pattern 3: "[01:23] 홍길동: 내용"
  const koreanHeaderRe = /^(.{1,50}?)\s+(\d+)분\s*(\d+)초(?:\s+([\s\S]+))?$/;
  const koreanHourHeaderRe = /^(.{1,50}?)\s+(\d+)시간\s*(\d+)분\s*(\d+)초(?:\s+([\s\S]+))?$/;
  const colonHeaderRe = /^(.{1,50}?)\s+(\d{1,2}:\d{2}(?::\d{2})?)(?:\s+([\s\S]+))?$/;
  const timeFirstRe = /^\[?(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)\]?\s*(?:([^:\n]{1,40}):)?\s*([\s\S]+)$/;

  let pending = null;

  const flatLines = [];
  for (const para of paragraphs) {
    for (const sub of para.split(/\r?\n/)) {
      const t = sub.trim();
      if (t) flatLines.push(t);
    }
  }

  for (const line of flatLines) {
    let m;
    if ((m = line.match(koreanHourHeaderRe))) {
      if (pending && pending.text) segments.push(pending);
      const start = Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]);
      pending = { start, end: NaN, speaker: m[1].trim(), text: (m[5] || '').trim() };
      continue;
    }
    if ((m = line.match(koreanHeaderRe))) {
      if (pending && pending.text) segments.push(pending);
      const start = Number(m[2]) * 60 + Number(m[3]);
      pending = { start, end: NaN, speaker: m[1].trim(), text: (m[4] || '').trim() };
      continue;
    }
    if ((m = line.match(colonHeaderRe)) && !/^\d/.test(m[1].trim())) {
      if (pending && pending.text) segments.push(pending);
      const start = parseTimeToSeconds(m[2]);
      pending = { start, end: NaN, speaker: m[1].trim(), text: (m[3] || '').trim() };
      continue;
    }
    if ((m = line.match(timeFirstRe))) {
      const start = parseTimeToSeconds(m[1]);
      if (start !== null) {
        if (pending && pending.text) segments.push(pending);
        pending = {
          start,
          end: NaN,
          speaker: m[2] ? m[2].trim() : null,
          text: m[3].trim()
        };
        continue;
      }
    }
    if (pending) {
      pending.text = `${pending.text} ${line}`.trim();
    }
  }
  if (pending && pending.text) segments.push(pending);

  // Fallback if DOCX had inline timestamps or plain markdown-style lines
  if (segments.length === 0) {
    return parseMarkdownOrText(flatLines.join('\n'));
  }
  return normalizeSegments(segments);
}

function parseJsonTranscript(content) {
  const data = JSON.parse(content);
  const rawList = Array.isArray(data)
    ? data
    : Array.isArray(data.turns)
      ? data.turns
      : Array.isArray(data.segments)
        ? data.segments
        : Array.isArray(data.transcription)
          ? data.transcription
          : [];

  const segments = [];
  for (const item of rawList) {
    let start = item.start ?? item.startSec;
    let end = item.end ?? item.endSec;
    if (start === undefined && item.offsets) {
      start = Number(item.offsets.from) / 1000;
      end = Number(item.offsets.to) / 1000;
    }
    if (typeof start === 'string') start = parseTimeToSeconds(start);
    if (typeof end === 'string') end = parseTimeToSeconds(end);

    const words = Array.isArray(item.words) ? item.words : undefined;
    segments.push({
      start: Number(start),
      end: Number(end),
      text: String(item.text || '').trim(),
      speaker: item.speakerName || item.speaker || null,
      words
    });
  }
  return normalizeSegments(segments);
}

function parseWhisperJson(whisperJson) {
  const list = Array.isArray(whisperJson.transcription) ? whisperJson.transcription : [];
  const segments = [];
  for (const seg of list) {
    const offsets = seg.offsets || {};
    const start = Number.isFinite(offsets.from)
      ? offsets.from / 1000
      : parseTimeToSeconds((seg.timestamps || {}).from) ?? 0;
    const end = Number.isFinite(offsets.to)
      ? offsets.to / 1000
      : parseTimeToSeconds((seg.timestamps || {}).to) ?? start + 2;

    const tokens = Array.isArray(seg.tokens) ? seg.tokens : [];
    const words = [];
    let currentWord = '';
    let wordStart = null;
    let wordEnd = null;

    for (const tok of tokens) {
      const txt = String(tok.text || '');
      if (!txt || /^\[_.*\]$/.test(txt.trim())) continue;
      const tOffsets = tok.offsets || {};
      const tStart = Number.isFinite(tOffsets.from) ? tOffsets.from / 1000 : start;
      const tEnd = Number.isFinite(tOffsets.to) ? tOffsets.to / 1000 : Math.max(tStart + 0.05, end);

      if (txt.startsWith(' ') && currentWord.trim()) {
        words.push({
          text: currentWord.trim(),
          start: Number((wordStart ?? tStart).toFixed(3)),
          end: Number((wordEnd ?? tEnd).toFixed(3))
        });
        currentWord = txt.trimStart();
        wordStart = tStart;
        wordEnd = tEnd;
      } else {
        if (wordStart === null) wordStart = tStart;
        currentWord += txt;
        wordEnd = tEnd;
      }
    }
    if (currentWord.trim()) {
      words.push({
        text: currentWord.trim(),
        start: Number((wordStart ?? start).toFixed(3)),
        end: Number((wordEnd ?? end).toFixed(3))
      });
    }

    const cleanText = String(seg.text || '').replace(/\[_[^\]]+\]/g, '').trim();
    if (cleanText) {
      segments.push({
        start: Number(start.toFixed(3)),
        end: Number(end.toFixed(3)),
        text: cleanText,
        words: words.length > 0 ? words : undefined
      });
    }
  }
  return segments;
}

function parseTranscriptFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.docx') {
    return parseDocx(filePath);
  }
  const content = fs.readFileSync(filePath, 'utf-8');
  if (ext === '.vtt') return parseVtt(content);
  if (ext === '.srt') return parseSrt(content);
  if (ext === '.json') return parseJsonTranscript(content);
  return parseMarkdownOrText(content);
}

module.exports = {
  parseTimeToSeconds,
  parseVtt,
  parseSrt,
  parseMarkdownOrText,
  parseDocx,
  parseJsonTranscript,
  parseWhisperJson,
  parseTranscriptFile
};
