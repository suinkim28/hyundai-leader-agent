import React, { useState } from 'react';
import { FileAudio, FileText, X } from 'lucide-react';
import type { AppSettings } from '../types';

interface ImportModalProps {
  settings: AppSettings;
  onClose: () => void;
  onSubmit: (payload: {
    title: string;
    mediaPath: string;
    transcriptPath: string | null;
    sttModel: 'large-v3-turbo-q5_0' | 'small-q5_1';
    clusteringMode: 'auto' | 'fixed';
    numClusters: number;
    threshold: number;
    splitMixedTurns: boolean;
  }) => Promise<void>;
}

export const ImportModal: React.FC<ImportModalProps> = ({ settings, onClose, onSubmit }) => {
  const [title, setTitle] = useState('');
  const [mediaPath, setMediaPath] = useState('');
  const [transcriptPath, setTranscriptPath] = useState<string | null>(null);
  const [sttModel, setSttModel] = useState<'large-v3-turbo-q5_0' | 'small-q5_1'>(settings.sttModel);
  const [clusteringMode, setClusteringMode] = useState<'auto' | 'fixed'>(settings.clusteringMode);
  const [numClusters, setNumClusters] = useState<number>(settings.numClusters > 0 ? settings.numClusters : 5);
  const [threshold, setThreshold] = useState<number>(settings.threshold || 0.85);
  const [splitMixedTurns, setSplitMixedTurns] = useState<boolean>(settings.splitMixedTurns);
  const [submitting, setSubmitting] = useState(false);

  const pickMedia = async () => {
    const picked = await window.diarizerApi.pickMediaFile();
    if (picked) {
      setMediaPath(picked);
      if (!title.trim()) {
        const base = picked.split(/[\\/]/).pop() || '';
        setTitle(base.replace(/\.[^.]+$/, ''));
      }
    }
  };

  const pickTranscript = async () => {
    const picked = await window.diarizerApi.pickTranscriptFile();
    if (picked) setTranscriptPath(picked);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mediaPath || submitting) return;
    setSubmitting(true);
    try {
      await onSubmit({
        title: title.trim() || '가져온_회의',
        mediaPath,
        transcriptPath,
        sttModel,
        clusteringMode,
        numClusters: clusteringMode === 'fixed' ? numClusters : -1,
        threshold,
        splitMixedTurns
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal-card" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>음성 및 전사본 가져오기</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div>
          <label className="field-label">회의 제목</label>
          <input
            className="input"
            type="text"
            placeholder="예: 주간 제품 리뷰 회의"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div>
          <label className="field-label">음성 또는 영상 파일 (필수)</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="input"
              readOnly
              value={mediaPath}
              placeholder="MP4, M4A, WAV, MP3, MOV, MKV 등 선택..."
            />
            <button type="button" className="btn" onClick={pickMedia}>
              <FileAudio size={14} />
              파일 선택
            </button>
          </div>
        </div>

        <div>
          <label className="field-label">기존 전사본 파일 (선택: .vtt, .docx, .srt, .md, .json)</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="input"
              readOnly
              value={transcriptPath || ''}
              placeholder="선택하지 않으면 로컬 Whisper STT가 자동 실행됩니다."
            />
            <button type="button" className="btn" onClick={pickTranscript}>
              <FileText size={14} />
              전사 선택
            </button>
            {transcriptPath && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setTranscriptPath(null)}
              >
                해제
              </button>
            )}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
            기존 전사본을 함께 넣으면 전체 STT를 생략하고 화자분리 및 혼합 발화 구간 분할만 빠르게 수행합니다.
          </div>
        </div>

        {!transcriptPath && (
          <div>
            <label className="field-label">로컬 Whisper STT 모델</label>
            <select
              className="input"
              value={sttModel}
              onChange={(e) => setSttModel(e.target.value as 'large-v3-turbo-q5_0' | 'small-q5_1')}
            >
              <option value="large-v3-turbo-q5_0">
                large-v3-turbo-q5_0 (고정밀 한국어/고유명사 권장, 547 MB)
              </option>
              <option value="small-q5_1">small-q5_1 (고속 저사양용, 181 MB)</option>
            </select>
          </div>
        )}

        <div className="section-card">
          <div className="section-title">
            <span>화자분리 기본 파라미터 (TitaNet-small + pyannote-3.0)</span>
          </div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13 }}>
              <input
                type="radio"
                checked={clusteringMode === 'auto'}
                onChange={() => setClusteringMode('auto')}
              />
              자동 추정 (Threshold 기반)
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13 }}>
              <input
                type="radio"
                checked={clusteringMode === 'fixed'}
                onChange={() => setClusteringMode('fixed')}
              />
              화자 수 고정 (k)
            </label>
          </div>

          {clusteringMode === 'auto' ? (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span>클러스터링 민감도 (threshold)</span>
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
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                권장 기본값 0.85: 여유 있게 화자를 나눈 뒤 우측 패널에서 5초 샘플을 듣고 합치는 것이 가장 정확합니다.
              </div>
            </div>
          ) : (
            <div>
              <label className="field-label">고정 화자 수 (명)</label>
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

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <input
              type="checkbox"
              checked={splitMixedTurns}
              onChange={(e) => setSplitMixedTurns(e.target.checked)}
            />
            한 문단에 2명 이상 발화가 섞인 혼합 구간 자동 감지 및 분할
          </label>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="btn btn-primary" disabled={!mediaPath || submitting}>
            {submitting ? '실행 시작 중...' : '로컬 처리 시작'}
          </button>
        </div>
      </form>
    </div>
  );
};
