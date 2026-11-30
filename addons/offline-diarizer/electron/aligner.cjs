function formatTimestamp(seconds) {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (h > 0) {
    return `${pad(h)}:${pad(m)}:${pad(s)}`;
  }
  return `${pad(m)}:${pad(s)}`;
}

function overlapDuration(aStart, aEnd, bStart, bEnd) {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function findDominantSpeaker(start, end, diarSegments, fallbackMaxGapSec = 1.5) {
  if (!diarSegments || diarSegments.length === 0) {
    return { speakerIndex: -1, overlaps: new Map(), totalOverlap: 0 };
  }
  const overlaps = new Map();
  let totalOverlap = 0;

  for (const d of diarSegments) {
    const ov = overlapDuration(start, end, d.start, d.end);
    if (ov > 0) {
      totalOverlap += ov;
      overlaps.set(d.speaker, (overlaps.get(d.speaker) || 0) + ov);
    }
  }

  if (totalOverlap > 0) {
    let bestSpk = -1;
    let bestOv = -1;
    for (const [spk, ov] of overlaps.entries()) {
      if (ov > bestOv) {
        bestOv = ov;
        bestSpk = spk;
      }
    }
    return { speakerIndex: bestSpk, overlaps, totalOverlap };
  }

  // Fallback to nearest segment within gap
  let nearestSpk = -1;
  let nearestGap = fallbackMaxGapSec;
  for (const d of diarSegments) {
    const gap = end < d.start ? d.start - end : start > d.end ? start - d.end : 0;
    if (gap <= nearestGap) {
      nearestGap = gap;
      nearestSpk = d.speaker;
    }
  }
  return { speakerIndex: nearestSpk, overlaps, totalOverlap: 0 };
}

function inferTeamsRemoteNames(transcriptSegments, diarSegments, minOverlapRatio = 0.7) {
  // Map clusterIndex -> { name -> overlapSec }
  const clusterToNames = new Map();
  const clusterTotals = new Map();

  for (const seg of transcriptSegments) {
    if (!seg.speaker) continue;
    const { overlaps, totalOverlap } = findDominantSpeaker(seg.start, seg.end, diarSegments, 0);
    if (totalOverlap <= 0) continue;
    for (const [spkIdx, ov] of overlaps.entries()) {
      clusterTotals.set(spkIdx, (clusterTotals.get(spkIdx) || 0) + ov);
      if (!clusterToNames.has(spkIdx)) clusterToNames.set(spkIdx, new Map());
      const nameMap = clusterToNames.get(spkIdx);
      nameMap.set(seg.speaker, (nameMap.get(seg.speaker) || 0) + ov);
    }
  }

  // Count how many distinct voice clusters strongly associate with the same Teams label
  // (e.g. a shared conference room account should NOT get a single real person name!)
  const tentative = new Map();
  const labelCounts = new Map();
  for (const [spkIdx, nameMap] of clusterToNames.entries()) {
    const tot = clusterTotals.get(spkIdx) || 0;
    if (tot <= 0) continue;
    let bestName = null;
    let bestOv = 0;
    for (const [nm, ov] of nameMap.entries()) {
      if (ov > bestOv) {
        bestOv = ov;
        bestName = nm;
      }
    }
    if (bestName && bestOv / tot >= minOverlapRatio) {
      tentative.set(spkIdx, bestName);
      labelCounts.set(bestName, (labelCounts.get(bestName) || 0) + 1);
    }
  }

  const finalNames = new Map();
  const sharedNameCounters = new Map();
  const sortedClusterIds = [...new Set(diarSegments.map((d) => d.speaker))].sort((a, b) => a - b);

  for (const spkIdx of sortedClusterIds) {
    const candidate = tentative.get(spkIdx);
    if (candidate && labelCounts.get(candidate) === 1) {
      finalNames.set(spkIdx, candidate);
    } else if (candidate && labelCounts.get(candidate) > 1) {
      const count = (sharedNameCounters.get(candidate) || 0) + 1;
      sharedNameCounters.set(candidate, count);
      const letter = String.fromCharCode(64 + count);
      finalNames.set(spkIdx, `${candidate} (${letter})`);
    } else {
      const label = spkIdx < 26 ? String.fromCharCode(65 + spkIdx) : String(spkIdx + 1);
      finalNames.set(spkIdx, `화자 ${label}`);
    }
  }
  return finalNames;
}

function splitMixedSegmentSentences(seg, segDiarSlice, minRatio = 0.2) {
  // Find ordered speaker changes inside [seg.start, seg.end]
  const orderedSpeakers = [];
  for (const d of segDiarSlice) {
    const ov = overlapDuration(seg.start, seg.end, d.start, d.end);
    if (ov <= 0) continue;
    const prev = orderedSpeakers[orderedSpeakers.length - 1];
    if (prev && prev.speaker === d.speaker) {
      prev.end = Math.max(prev.end, Math.min(seg.end, d.end));
      prev.dur += ov;
    } else {
      orderedSpeakers.push({
        speaker: d.speaker,
        start: Math.max(seg.start, d.start),
        end: Math.min(seg.end, d.end),
        dur: ov
      });
    }
  }

  const perSpeakerDur = new Map();
  let totalDur = 0;
  for (const s of orderedSpeakers) {
    perSpeakerDur.set(s.speaker, (perSpeakerDur.get(s.speaker) || 0) + s.dur);
    totalDur += s.dur;
  }

  const significantSpeakers = [...perSpeakerDur.entries()].filter(
    ([, dur]) => totalDur > 0 && dur / totalDur >= minRatio
  );

  if (significantSpeakers.length < 2) {
    return null;
  }

  // Collapse tiny blips under 12% of block
  const activeRuns = orderedSpeakers.filter((r) => totalDur > 0 && r.dur / totalDur >= 0.12);
  if (activeRuns.length < 2) {
    return null;
  }

  // Split by sentence punctuation (. ? !) first
  const sentences = seg.text
    .split(/(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length < activeRuns.length) {
    return null;
  }

  // Assign sentences proportionally to activeRuns by duration
  const totalRunDur = activeRuns.reduce((acc, r) => acc + r.dur, 0) || 1;
  const result = [];
  let sentenceIdx = 0;

  for (let rIdx = 0; rIdx < activeRuns.length; rIdx++) {
    const run = activeRuns[rIdx];
    const remainingRuns = activeRuns.length - rIdx;
    const remainingSentences = sentences.length - sentenceIdx;
    if (remainingSentences <= 0) break;

    let takeCount;
    if (rIdx === activeRuns.length - 1) {
      takeCount = remainingSentences;
    } else {
      const ideal = Math.round((run.dur / totalRunDur) * sentences.length);
      takeCount = Math.max(1, Math.min(ideal, remainingSentences - (remainingRuns - 1)));
    }

    const chunkText = sentences.slice(sentenceIdx, sentenceIdx + takeCount).join(' ').trim();
    sentenceIdx += takeCount;
    if (chunkText) {
      result.push({
        start: Number(run.start.toFixed(3)),
        end: Number(run.end.toFixed(3)),
        speakerIndex: run.speaker,
        text: chunkText,
        isMixed: true
      });
    }
  }

  return result.length >= 2 ? result : null;
}

function alignWordsToSpeakers(whisperSegments, diarSegments, speakerNames, fallbackMaxGapSec = 1.5) {
  const words = [];
  for (const seg of whisperSegments) {
    if (Array.isArray(seg.words) && seg.words.length > 0) {
      for (const w of seg.words) {
        words.push({ start: w.start, end: w.end, text: w.text });
      }
    } else {
      words.push({ start: seg.start, end: seg.end, text: seg.text });
    }
  }

  const turns = [];
  for (const w of words) {
    const { speakerIndex } = findDominantSpeaker(w.start, w.end, diarSegments, fallbackMaxGapSec);
    const speakerId = speakerIndex >= 0 ? `spk_${speakerIndex}` : 'spk_unknown';
    const last = turns[turns.length - 1];
    const pauseGap = last ? w.start - last.end : 0;

    if (last && last.speakerId === speakerId && pauseGap <= 2.2) {
      last.text = `${last.text} ${w.text}`.trim();
      last.end = Number(Math.max(last.end, w.end).toFixed(3));
    } else {
      turns.push({
        id: `turn_${turns.length + 1}`,
        start: Number(w.start.toFixed(3)),
        end: Number(w.end.toFixed(3)),
        speakerId,
        speakerName: speakerIndex >= 0 ? speakerNames.get(speakerIndex) || `화자 ${speakerIndex + 1}` : '미분류',
        text: w.text,
        isMixed: false,
        sourceSpeaker: null
      });
    }
  }
  return turns;
}

function alignTranscriptToDiarization({
  transcriptSegments,
  diarSegments,
  existingSpeakerNames = {},
  options = {}
}) {
  const fallbackMaxGapSec = options.fallbackMaxGapSec ?? 1.5;
  const mixedBlockMinSpeakerRatio = options.mixedBlockMinSpeakerRatio ?? 0.2;
  const teamsRemoteAnchorMinOverlap = options.teamsRemoteAnchorMinOverlap ?? 0.7;
  const splitMixedTurns = options.splitMixedTurns !== false;

  const inferredNames = inferTeamsRemoteNames(transcriptSegments, diarSegments, teamsRemoteAnchorMinOverlap);
  // Apply user-customized speaker names if already stored
  for (const [spkId, customName] of Object.entries(existingSpeakerNames || {})) {
    const m = spkId.match(/^spk_(\d+)$/);
    if (m && customName) {
      inferredNames.set(Number(m[1]), customName);
    }
  }

  const hasWordLevelStt = transcriptSegments.some((s) => Array.isArray(s.words) && s.words.length > 0);
  let turns = [];

  if (hasWordLevelStt) {
    turns = alignWordsToSpeakers(transcriptSegments, diarSegments, inferredNames, fallbackMaxGapSec);
  } else {
    for (const seg of transcriptSegments) {
      const { speakerIndex, overlaps, totalOverlap } = findDominantSpeaker(
        seg.start,
        seg.end,
        diarSegments,
        fallbackMaxGapSec
      );

      let significantCount = 0;
      if (totalOverlap > 0) {
        for (const ov of overlaps.values()) {
          if (ov / totalOverlap >= mixedBlockMinSpeakerRatio) {
            significantCount++;
          }
        }
      }
      const isMixed = significantCount >= 2;

      if (isMixed && splitMixedTurns) {
        const segDiarSlice = diarSegments.filter((d) => overlapDuration(seg.start, seg.end, d.start, d.end) > 0);
        const splitPieces = splitMixedSegmentSentences(seg, segDiarSlice, mixedBlockMinSpeakerRatio);
        if (splitPieces) {
          for (const piece of splitPieces) {
            const spkId = piece.speakerIndex >= 0 ? `spk_${piece.speakerIndex}` : 'spk_unknown';
            turns.push({
              id: `turn_${turns.length + 1}`,
              start: piece.start,
              end: piece.end,
              speakerId: spkId,
              speakerName: inferredNames.get(piece.speakerIndex) || `화자 ${piece.speakerIndex + 1}`,
              text: piece.text,
              isMixed: true,
              sourceSpeaker: seg.speaker || null
            });
          }
          continue;
        }
      }

      const spkId = speakerIndex >= 0 ? `spk_${speakerIndex}` : 'spk_unknown';
      const speakerName =
        speakerIndex >= 0
          ? inferredNames.get(speakerIndex) || `화자 ${speakerIndex + 1}`
          : seg.speaker || '미분류';

      turns.push({
        id: `turn_${turns.length + 1}`,
        start: Number(seg.start.toFixed(3)),
        end: Number(seg.end.toFixed(3)),
        speakerId: spkId,
        speakerName,
        text: seg.text,
        isMixed,
        sourceSpeaker: seg.speaker || null
      });
    }
  }

  // Merge tiny consecutive same-speaker turns if neither is marked mixed and gap is small
  const mergedTurns = [];
  for (const t of turns) {
    const prev = mergedTurns[mergedTurns.length - 1];
    if (
      prev &&
      prev.speakerId === t.speakerId &&
      !prev.isMixed &&
      !t.isMixed &&
      t.start - prev.end <= 1.2 &&
      prev.text.length + t.text.length <= 280
    ) {
      prev.text = `${prev.text} ${t.text}`.trim();
      prev.end = Math.max(prev.end, t.end);
    } else {
      mergedTurns.push({ ...t, id: `turn_${mergedTurns.length + 1}` });
    }
  }

  // Build speaker summaries + best 5-second solo sample clip window per speaker
  const speakerStats = new Map();
  for (const d of diarSegments) {
    const spkId = `spk_${d.speaker}`;
    if (!speakerStats.has(spkId)) {
      speakerStats.set(spkId, {
        id: spkId,
        clusterIndex: d.speaker,
        name: inferredNames.get(d.speaker) || `화자 ${d.speaker + 1}`,
        speakingSec: 0,
        segmentCount: 0,
        turnCount: 0,
        soloSegments: []
      });
    }
    const st = speakerStats.get(spkId);
    const dur = Math.max(0, d.end - d.start);
    st.speakingSec += dur;
    st.segmentCount += 1;
    st.soloSegments.push({ start: d.start, end: d.end, dur });
  }

  for (const t of mergedTurns) {
    const st = speakerStats.get(t.speakerId);
    if (st) {
      st.turnCount += 1;
    } else if (t.speakerId === 'spk_unknown') {
      if (!speakerStats.has('spk_unknown')) {
        speakerStats.set('spk_unknown', {
          id: 'spk_unknown',
          clusterIndex: -1,
          name: '미분류',
          speakingSec: 0,
          segmentCount: 0,
          turnCount: 0,
          soloSegments: []
        });
      }
      const unk = speakerStats.get('spk_unknown');
      unk.turnCount += 1;
      unk.speakingSec += Math.max(0, t.end - t.start);
    }
  }

  const sampleWindowSec = options.speakerSampleClipSec ?? 5.0;
  const speakers = [...speakerStats.values()]
    .sort((a, b) => b.speakingSec - a.speakingSec)
    .map((st, idx) => {
      // Pick longest solo segment not overlapping other speakers
      let bestWin = null;
      const ordered = [...st.soloSegments].sort((a, b) => b.dur - a.dur);
      for (const seg of ordered) {
        const hasOverlap = diarSegments.some(
          (other) => other.speaker !== st.clusterIndex && overlapDuration(seg.start, seg.end, other.start, other.end) > 0.1
        );
        if (!hasOverlap || ordered.length === 1) {
          bestWin = {
            start: Number(seg.start.toFixed(3)),
            duration: Number(Math.min(sampleWindowSec, Math.max(1.0, seg.dur)).toFixed(3))
          };
          break;
        }
      }
      if (!bestWin && ordered[0]) {
        bestWin = {
          start: Number(ordered[0].start.toFixed(3)),
          duration: Number(Math.min(sampleWindowSec, Math.max(1.0, ordered[0].dur)).toFixed(3))
        };
      }
      return {
        id: st.id,
        clusterIndex: st.clusterIndex,
        paletteIndex: st.clusterIndex >= 0 ? st.clusterIndex % 12 : idx % 12,
        name: st.name,
        speakingSec: Number(st.speakingSec.toFixed(1)),
        turnCount: st.turnCount,
        sampleClipPath: bestWin && st.clusterIndex >= 0 ? `speakers/${st.id}.wav` : null,
        sampleWindow: bestWin
      };
    });

  return { turns: mergedTurns, speakers };
}

function formatRawTranscriptMarkdown(segments) {
  const lines = ['# 전사 기록 (Raw Transcript)', ''];
  for (const s of segments) {
    const prefix = `[${formatTimestamp(s.start)}]`;
    const spk = s.speaker ? ` ${s.speaker}:` : '';
    lines.push(`${prefix}${spk} ${s.text}`);
  }
  lines.push('');
  return lines.join('\n');
}

function formatFinalMarkdown({ title, createdAt, durationSec, speakers, turns }) {
  const lines = [
    `# ${title}`,
    '',
    `- 생성 시각: ${createdAt}`,
    `- 녹음 길이: ${formatTimestamp(durationSec)}`,
    `- 검출 화자 (${speakers.length}명): ${speakers.map((s) => `${s.name} (${formatTimestamp(s.speakingSec)})`).join(', ')}`,
    '',
    '## 화자분리 회의록',
    ''
  ];
  for (const t of turns) {
    const mixedTag = t.isMixed ? ' [혼합 검토]' : '';
    lines.push(`**[${formatTimestamp(t.start)}]** **${t.speakerName}**${mixedTag}: ${t.text}`);
    lines.push('');
  }
  return lines.join('\n');
}

module.exports = {
  formatTimestamp,
  findDominantSpeaker,
  inferTeamsRemoteNames,
  alignTranscriptToDiarization,
  formatRawTranscriptMarkdown,
  formatFinalMarkdown
};
