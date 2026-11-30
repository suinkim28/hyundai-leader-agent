import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
  FolderOpen,
  Mic,
  Pause,
  Play,
  Search,
  Square,
  Upload
} from 'lucide-react';
import type { JobProgressEvent, LiveCaptionItem, MeetingDetail } from '../types';
import { formatTime, getSpeakerColor } from '../utils';

interface MainWorkspaceProps {
  meeting: MeetingDetail | null;
  activeProgress: JobProgressEvent | null;
  isRecording: boolean;
  isPaused: boolean;
  recordingTitle: string;
  recordingElapsedSec: number;
  recordingLevel: number;
  liveCaptions: LiveCaptionItem[];
  recordingFinalModel: 'large-v3-turbo-q5_0' | 'small-q5_1' | 'reuse-live';
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onChangeRecordingTitle: (title: string) => void;
  onChangeRecordingFinalModel: (m: 'large-v3-turbo-q5_0' | 'small-q5_1' | 'reuse-live') => void;
  onTogglePauseRecording: () => void;
  onStopRecording: () => void;
  onStartRecording: () => void;
  onOpenImport: () => void;
  onRenameMeeting: (meetingId: string, title: string) => Promise<void>;
  onOpenFolder: (meetingId: string) => void;
  onExportMd: (meetingId: string) => Promise<void>;
  onExportDocx: (meetingId: string) => Promise<void>;
  onReassignTurn: (meetingId: string, turnId: string, speakerId: string) => Promise<void>;
}

export const MainWorkspace: React.FC<MainWorkspaceProps> = ({
  meeting,
  activeProgress,
  isRecording,
  isPaused,
  recordingTitle,
  recordingElapsedSec,
  recordingLevel,
  liveCaptions,
  recordingFinalModel,
  searchInputRef,
  onChangeRecordingTitle,
  onChangeRecordingFinalModel,
  onTogglePauseRecording,
  onStopRecording,
  onStartRecording,
  onOpenImport,
  onRenameMeeting,
  onOpenFolder,
  onExportMd,
  onExportDocx,
  onReassignTurn
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);

  const [titleDraft, setTitleDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [speakerFilter, setSpeakerFilter] = useState('all');
  const [mixedOnly, setMixedOnly] = useState(false);

  useEffect(() => {
    setTitleDraft(meeting?.meta.title || '');
    setCurrentTime(0);
    setPlaying(false);
    setSpeakerFilter('all');
    setMixedOnly(false);
  }, [meeting?.meta.id]);

  useEffect(() => {
    let cancelled = false;
    async function loadUrl() {
      if (!meeting?.meta.id || !meeting.audioFile) {
        setAudioUrl(null);
        return;
      }
      const url = await window.diarizerApi.getMediaUrl(meeting.meta.id, meeting.audioFile);
      if (!cancelled) {
        setAudioUrl(url);
      }
    }
    void loadUrl();
    return () => {
      cancelled = true;
    };
  }, [meeting?.meta.id, meeting?.audioFile]);

  const speakerPaletteMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of meeting?.finalData?.speakers || []) {
      map.set(s.id, s.paletteIndex);
    }
    return map;
  }, [meeting?.finalData?.speakers]);

  const filteredTurns = useMemo(() => {
    const turns = meeting?.finalData?.turns || [];
    const q = searchQuery.trim().toLowerCase();
    return turns.filter((t) => {
      if (speakerFilter !== 'all' && t.speakerId !== speakerFilter) return false;
      if (mixedOnly && !t.isMixed) return false;
      if (q && !t.text.toLowerCase().includes(q) && !t.speakerName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [meeting?.finalData?.turns, searchQuery, speakerFilter, mixedOnly]);

  const seekTo = (sec: number) => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = Math.max(0, sec);
    setCurrentTime(sec);
    if (audioRef.current.paused) {
      void audioRef.current.play().catch(() => {});
    }
  };

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (audioRef.current.paused) {
      void audioRef.current.play().catch(() => {});
    } else {
      audioRef.current.pause();
    }
  };

  const handleTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const total = duration || meeting?.meta.durationSec || 0;
    if (!total) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seekTo(ratio * total);
  };

  if (isRecording) {
    return (
      <main className="main-pane">
        <div className="titlebar-drag" style={{ paddingLeft: 16 }}>
          <span>실시간 온디바이스 녹음 및 자막</span>
        </div>
        <div className="recording-banner">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1 }}>
              <span className="rec-dot" />
              <span style={{ fontWeight: 700, color: 'var(--danger)' }}>
                {isPaused ? '일시 정지' : '녹음 중'}
              </span>
              <span className="mono-time" style={{ fontSize: 15, fontWeight: 700 }}>
                {formatTime(recordingElapsedSec)}
              </span>
              <input
                className="input"
                style={{ maxWidth: 280 }}
                value={recordingTitle}
                onChange={(e) => onChangeRecordingTitle(e.target.value)}
                placeholder="회의 제목"
              />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn" onClick={onTogglePauseRecording}>
                {isPaused ? <Play size={14} /> : <Pause size={14} />}
                {isPaused ? '재개' : '일시 정지'}
              </button>
              <button type="button" className="btn btn-danger" onClick={onStopRecording}>
                <Square size={14} />
                녹음 종료 및 화자분리
              </button>
            </div>
          </div>
          <div className="meter-bar">
            <div className="meter-fill" style={{ width: `${Math.round(recordingLevel * 100)}%` }} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 }}>
            <span style={{ color: 'var(--text-secondary)' }}>
              실시간 자막: ggml-small-q5_1.bin (완전 오프라인 CPU 처리)
            </span>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>종료 후 정밀 전사:</span>
              <select
                className="input"
                style={{ width: 'auto', padding: '3px 8px', fontSize: 12 }}
                value={recordingFinalModel}
                onChange={(e) =>
                  onChangeRecordingFinalModel(
                    e.target.value as 'large-v3-turbo-q5_0' | 'small-q5_1' | 'reuse-live'
                  )
                }
              >
                <option value="large-v3-turbo-q5_0">large-v3-turbo-q5_0 정밀 재전사 + 화자분리</option>
                <option value="small-q5_1">small-q5_1 빠른 재전사 + 화자분리</option>
                <option value="reuse-live">실시간 자막 재사용 + 화자분리만 실행</option>
              </select>
            </label>
          </div>
        </div>

        <div className="transcript-scroll">
          {liveCaptions.length === 0 ? (
            <div className="empty-state">
              <Mic size={28} />
              <div>마이크로 말씀하시면 6초 발화 구간마다 온디바이스 자막이 표시됩니다.</div>
            </div>
          ) : (
            liveCaptions.map((cap) => (
              <div key={cap.id} className="turn-card">
                <div className="turn-header">
                  <span className="mono-time">
                    {formatTime(cap.startSec)} ~ {formatTime(cap.endSec)}
                  </span>
                </div>
                <div className="turn-text">{cap.text}</div>
              </div>
            ))
          )}
        </div>
      </main>
    );
  }

  if (!meeting) {
    return (
      <main className="main-pane">
        <div className="titlebar-drag" style={{ paddingLeft: 16 }}>
          <span>Local Meeting Diarizer</span>
        </div>
        <div className="empty-state">
          <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--text)' }}>
            완전 오프라인 로컬 회의 녹음 및 화자분리
          </div>
          <div style={{ maxWidth: 460, fontSize: 13 }}>
            외부 API 호출 없이 로컬 CPU 환경에서 회의 녹음, Whisper 온디바이스 전사,
            TitaNet-small 기반 화자분리를 수행하고 회의별 프로젝트 폴더에 저장합니다.
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
            <button type="button" className="btn btn-primary" onClick={onStartRecording}>
              <Mic size={15} />
              새 회의 바로 녹음
            </button>
            <button type="button" className="btn" onClick={onOpenImport}>
              <Upload size={15} />
              음성/영상 + 전사본 가져오기
            </button>
          </div>
        </div>
      </main>
    );
  }

  const totalDur = duration || meeting.meta.durationSec || 1;
  const playheadPct = Math.min(100, Math.max(0, (currentTime / totalDur) * 100));

  return (
    <main className="main-pane">
      <div className="titlebar-drag" style={{ paddingLeft: 16, justifyContent: 'space-between' }}>
        <span>{meeting.meta.folderName}</span>
        {meeting.diarization?.rtf ? (
          <span className="mono-time">
            화자분리 {meeting.diarization.elapsedSec}초 (RTF {meeting.diarization.rtf})
          </span>
        ) : null}
      </div>

      <div className="main-header">
        <input
          className="main-title-input"
          value={titleDraft}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={() => {
            if (titleDraft.trim() && titleDraft.trim() !== meeting.meta.title) {
              void onRenameMeeting(meeting.meta.id, titleDraft.trim());
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              (e.currentTarget as HTMLInputElement).blur();
            }
          }}
        />
        <div className="toolbar-row">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onOpenFolder(meeting.meta.id)}
          >
            <FolderOpen size={13} />
            폴더 열기
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!meeting.finalData}
            onClick={() => void onExportMd(meeting.meta.id)}
          >
            <FileText size={13} />
            MD 내보내기
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={!meeting.finalData}
            onClick={() => void onExportDocx(meeting.meta.id)}
          >
            <Download size={13} />
            Word 내보내기
          </button>
        </div>
      </div>

      {activeProgress && !activeProgress.done && (
        <div className="progress-banner">
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 600 }}>
            <span>{activeProgress.message}</span>
            <span className="mono-time">{activeProgress.progress}%</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${activeProgress.progress}%` }} />
          </div>
        </div>
      )}

      {meeting.meta.status === 'error' && meeting.meta.error && (
        <div
          style={{
            padding: '10px 20px',
            background: 'var(--danger-soft)',
            color: 'var(--danger)',
            fontSize: 13,
            borderBottom: '1px solid var(--border)'
          }}
        >
          처리 오류: {meeting.meta.error}
        </div>
      )}

      {audioUrl && (
        <div className="player-bar">
          <audio
            ref={audioRef}
            src={audioUrl}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration || meeting.meta.durationSec);
              e.currentTarget.playbackRate = playbackRate;
            }}
          />
          <div className="player-controls">
            <button type="button" className="btn btn-primary btn-sm" onClick={togglePlay}>
              {playing ? <Pause size={13} /> : <Play size={13} />}
              {playing ? '일시 정지' : '재생'}
            </button>
            <span className="mono-time">
              {formatTime(currentTime)} / {formatTime(totalDur)}
            </span>
            <div style={{ flex: 1 }} />
            {[1, 1.25, 1.5, 2].map((rate) => (
              <button
                key={rate}
                type="button"
                className={`btn btn-sm ${playbackRate === rate ? 'btn-primary' : ''}`}
                onClick={() => {
                  setPlaybackRate(rate);
                  if (audioRef.current) audioRef.current.playbackRate = rate;
                }}
              >
                {rate}x
              </button>
            ))}
          </div>

          <div className="timeline-track" onClick={handleTimelineClick} title="클릭하여 해당 시점으로 이동">
            {(meeting.finalData?.turns || []).map((t) => {
              const pIdx = speakerPaletteMap.get(t.speakerId) ?? 0;
              const color = getSpeakerColor(pIdx);
              const leftPct = (t.start / totalDur) * 100;
              const widthPct = Math.max(0.3, ((t.end - t.start) / totalDur) * 100);
              return (
                <div
                  key={t.id}
                  className="timeline-segment"
                  style={{ left: `${leftPct}%`, width: `${widthPct}%`, background: color.bar }}
                />
              );
            })}
            <div className="timeline-playhead" style={{ left: `${playheadPct}%` }} />
          </div>
        </div>
      )}

      <div className="filter-bar">
        <div style={{ position: 'relative', flex: 1 }}>
          <Search
            size={14}
            style={{
              position: 'absolute',
              left: 9,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--text-muted)'
            }}
          />
          <input
            ref={searchInputRef}
            className="input"
            style={{ paddingLeft: 28 }}
            placeholder="전사 내용 또는 화자 검색 (Cmd+F)"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <select
          className="input"
          style={{ width: 150 }}
          value={speakerFilter}
          onChange={(e) => setSpeakerFilter(e.target.value)}
        >
          <option value="all">전체 화자</option>
          {(meeting.finalData?.speakers || []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, whiteSpace: 'nowrap' }}>
          <input
            type="checkbox"
            checked={mixedOnly}
            onChange={(e) => setMixedOnly(e.target.checked)}
          />
          혼합 검토만
        </label>
      </div>

      <div className="transcript-scroll">
        {!meeting.finalData || filteredTurns.length === 0 ? (
          <div className="empty-state">
            <div>
              {meeting.meta.status === 'processing'
                ? '로컬 AI 엔진이 전사 및 화자분리를 수행하고 있습니다...'
                : '표시할 발화 구간이 없습니다.'}
            </div>
          </div>
        ) : (
          filteredTurns.map((turn) => {
            const pIdx = speakerPaletteMap.get(turn.speakerId) ?? 0;
            const color = getSpeakerColor(pIdx);
            const isCurrent = currentTime >= turn.start && currentTime <= turn.end && playing;
            return (
              <div key={turn.id} className={`turn-card ${isCurrent ? 'active' : ''}`}>
                <div className="turn-header">
                  <div className="turn-left">
                    <span
                      className="speaker-chip"
                      style={{
                        background: color.bg,
                        color: color.fg,
                        borderColor: color.border
                      }}
                    >
                      {turn.speakerName}
                    </span>
                    <button
                      type="button"
                      className="turn-time-btn"
                      onClick={() => seekTo(turn.start)}
                      title="클릭하여 이 위치부터 재생"
                    >
                      {formatTime(turn.start)}
                    </button>
                    {turn.isMixed && <span className="badge badge-warn">혼합 구간</span>}
                    {turn.sourceSpeaker && (
                      <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        원본: {turn.sourceSpeaker}
                      </span>
                    )}
                  </div>

                  <select
                    className="input"
                    style={{ width: 'auto', padding: '2px 6px', fontSize: 11 }}
                    value={turn.speakerId}
                    onChange={(e) => void onReassignTurn(meeting.meta.id, turn.id, e.target.value)}
                    title="이 문단의 화자 변경"
                  >
                    {(meeting.finalData?.speakers || []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="turn-text">{turn.text}</div>
              </div>
            );
          })
        )}
      </div>
    </main>
  );
};
