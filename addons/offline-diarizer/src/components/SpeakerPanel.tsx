import React, { useEffect, useRef, useState } from 'react';
import { Check, GitMerge, Play, RefreshCw, Square } from 'lucide-react';
import type { MeetingDetail, SpeakerInfo } from '../types';
import { formatTime, getSpeakerColor } from '../utils';

interface SpeakerPanelProps {
  meeting: MeetingDetail | null;
  busy: boolean;
  onRenameSpeaker: (meetingId: string, speakerId: string, newName: string) => Promise<void>;
  onMergeSpeakers: (meetingId: string, sourceId: string, targetId: string) => Promise<void>;
  onRediarize: (payload: {
    meetingId: string;
    clusteringMode: 'auto' | 'fixed';
    numClusters: number;
    threshold: number;
    splitMixedTurns: boolean;
  }) => Promise<void>;
  onSaveHints: (meetingId: string, terms: string[]) => Promise<void>;
}

export const SpeakerPanel: React.FC<SpeakerPanelProps> = ({
  meeting,
  busy,
  onRenameSpeaker,
  onMergeSpeakers,
  onRediarize,
  onSaveHints
}) => {
  const sampleAudioRef = useRef<HTMLAudioElement | null>(null);
  const [playingSampleId, setPlayingSampleId] = useState<string | null>(null);
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});
  const [mergeSource, setMergeSource] = useState('');
  const [mergeTarget, setMergeTarget] = useState('');

  const [mode, setMode] = useState<'auto' | 'fixed'>('auto');
  const [numClusters, setNumClusters] = useState(5);
  const [threshold, setThreshold] = useState(0.85);
  const [splitMixedTurns, setSplitMixedTurns] = useState(true);

  const [hintsText, setHintsText] = useState('');

  useEffect(() => {
    const speakers = meeting?.finalData?.speakers || [];
    const nextDrafts: Record<string, string> = {};
    for (const s of speakers) {
      nextDrafts[s.id] = s.name;
    }
    setNameDrafts(nextDrafts);
    if (speakers.length >= 2) {
      setMergeSource(speakers[speakers.length - 1].id);
      setMergeTarget(speakers[0].id);
    } else {
      setMergeSource('');
      setMergeTarget('');
    }
    const lastParams = meeting?.meta.lastDiarizationParams;
    if (lastParams) {
      setMode(lastParams.mode || 'auto');
      setNumClusters(lastParams.numClusters > 0 ? lastParams.numClusters : 5);
      setThreshold(lastParams.threshold || 0.85);
    }
    setHintsText((meeting?.hints || []).join('\n'));
    stopSample();
  }, [meeting?.meta.id, meeting?.finalData?.speakers]);

  const stopSample = () => {
    if (sampleAudioRef.current) {
      sampleAudioRef.current.pause();
      sampleAudioRef.current = null;
    }
    setPlayingSampleId(null);
  };

  const togglePlaySample = async (spk: SpeakerInfo) => {
    if (!meeting || !spk.sampleClipPath) return;
    if (playingSampleId === spk.id) {
      stopSample();
      return;
    }
    stopSample();
    const url = await window.diarizerApi.getMediaUrl(meeting.meta.id, spk.sampleClipPath);
    const audio = new Audio(url);
    sampleAudioRef.current = audio;
    setPlayingSampleId(spk.id);
    audio.onended = () => setPlayingSampleId(null);
    audio.onerror = () => setPlayingSampleId(null);
    void audio.play().catch(() => setPlayingSampleId(null));
  };

  if (!meeting) {
    return (
      <aside className="speaker-panel">
        <div className="panel-header">화자 검수 및 재실행</div>
        <div className="empty-state" style={{ fontSize: 12 }}>
          회의를 선택하면 검출된 화자 목록, 5초 대표 발화 미리듣기, 화자 병합, 재분리 설정이 표시됩니다.
        </div>
      </aside>
    );
  }

  const speakers = meeting.finalData?.speakers || [];

  return (
    <aside className="speaker-panel">
      <div className="panel-header">
        <span>화자 검수 ({speakers.length}명)</span>
        <span className="mono-time" style={{ fontWeight: 500 }}>
          {meeting.diarization?.params?.mode === 'fixed'
            ? `k=${meeting.diarization.params.numClusters}`
            : `thr=${(meeting.diarization?.params?.threshold ?? 0.85).toFixed(2)}`}
        </span>
      </div>

      <div className="panel-scroll">
        <div className="section-card">
          <div className="section-title">
            <span>검출 화자 및 5초 대표 음성</span>
          </div>

          {speakers.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              아직 검출된 화자가 없습니다.
            </div>
          ) : (
            speakers.map((spk) => {
              const color = getSpeakerColor(spk.paletteIndex);
              const isPlaying = playingSampleId === spk.id;
              const draft = nameDrafts[spk.id] ?? spk.name;
              const dirty = draft.trim() !== spk.name;
              return (
                <div key={spk.id} className="speaker-row">
                  <div className="speaker-row-top">
                    <span
                      className="speaker-chip"
                      style={{
                        background: color.bg,
                        color: color.fg,
                        borderColor: color.border
                      }}
                    >
                      {spk.name}
                    </span>
                    <span className="mono-time">
                      {formatTime(spk.speakingSec)} / {spk.turnCount}턴
                    </span>
                  </div>

                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input
                      className="input"
                      style={{ padding: '4px 8px', fontSize: 12 }}
                      value={draft}
                      onChange={(e) =>
                        setNameDrafts((prev) => ({ ...prev, [spk.id]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && dirty && draft.trim()) {
                          void onRenameSpeaker(meeting.meta.id, spk.id, draft.trim());
                        }
                      }}
                      placeholder="화자 실명 입력"
                    />
                    {dirty && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void onRenameSpeaker(meeting.meta.id, spk.id, draft.trim())}
                        title="이름 적용"
                      >
                        <Check size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`btn btn-sm ${isPlaying ? 'btn-primary' : ''}`}
                      disabled={!spk.sampleClipPath}
                      onClick={() => void togglePlaySample(spk)}
                      title="5초 대표 발화 듣기"
                    >
                      {isPlaying ? <Square size={12} /> : <Play size={12} />}
                      {isPlaying ? '정지' : '5초'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {speakers.length >= 2 && (
          <div className="section-card">
            <div className="section-title">
              <span>동일 화자 클러스터 병합</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                합칠 화자 (사라짐)
                <select
                  className="input"
                  style={{ marginTop: 3, fontSize: 12 }}
                  value={mergeSource}
                  onChange={(e) => setMergeSource(e.target.value)}
                >
                  {speakers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({formatTime(s.speakingSec)})
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                기준 화자 (유지됨)
                <select
                  className="input"
                  style={{ marginTop: 3, fontSize: 12 }}
                  value={mergeTarget}
                  onChange={(e) => setMergeTarget(e.target.value)}
                >
                  {speakers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({formatTime(s.speakingSec)})
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!mergeSource || !mergeTarget || mergeSource === mergeTarget}
                onClick={() => void onMergeSpeakers(meeting.meta.id, mergeSource, mergeTarget)}
              >
                <GitMerge size={13} />
                선택한 두 화자 합치기
              </button>
            </div>
          </div>
        )}

        <div className="section-card">
          <div className="section-title">
            <span>화자분리 파라미터 재조정</span>
          </div>

          <div style={{ display: 'flex', gap: 10, fontSize: 12 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <input
                type="radio"
                checked={mode === 'auto'}
                onChange={() => setMode('auto')}
              />
              자동 추정
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <input
                type="radio"
                checked={mode === 'fixed'}
                onChange={() => setMode('fixed')}
              />
              화자 수 고정
            </label>
          </div>

          {mode === 'auto' ? (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span>Threshold (낮을수록 더 세분화)</span>
                <strong className="mono-time">{threshold.toFixed(2)}</strong>
              </div>
              <input
                type="range"
                min={0.7}
                max={0.95}
                step={0.01}
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                style={{ width: '100%' }}
              />
            </div>
          ) : (
            <div>
              <label style={{ fontSize: 12 }}>고정 화자 수 (k)</label>
              <input
                className="input"
                type="number"
                min={1}
                max={20}
                value={numClusters}
                onChange={(e) => setNumClusters(Math.max(1, Number(e.target.value) || 2))}
              />
            </div>
          )}

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
            <input
              type="checkbox"
              checked={splitMixedTurns}
              onChange={(e) => setSplitMixedTurns(e.target.checked)}
            />
            혼합 문단 자동 분할 적용
          </label>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy || !meeting.audioFile}
            onClick={() =>
              void onRediarize({
                meetingId: meeting.meta.id,
                clusteringMode: mode,
                numClusters: mode === 'fixed' ? numClusters : -1,
                threshold,
                splitMixedTurns
              })
            }
          >
            <RefreshCw size={13} />
            {busy ? '실행 중...' : '이 파라미터로 화자분리 재실행'}
          </button>
        </div>

        <div className="section-card">
          <div className="section-title">
            <span>고유명사 용어집 힌트 (Whisper Prompt)</span>
          </div>
          <textarea
            className="input"
            rows={4}
            style={{ resize: 'vertical', fontSize: 12 }}
            placeholder="줄바꿈으로 구분해 입력 (예: 프로젝트명, 인명, 전문 약어)"
            value={hintsText}
            onChange={(e) => setHintsText(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              void onSaveHints(
                meeting.meta.id,
                hintsText
                  .split(/\r?\n/)
                  .map((x) => x.trim())
                  .filter(Boolean)
              )
            }
          >
            힌트 저장
          </button>
        </div>
      </div>
    </aside>
  );
};
