import React from 'react';
import { CheckCircle2, FolderOpen, X, AlertTriangle } from 'lucide-react';
import type { AppSettings, EngineStatus } from '../types';

interface SettingsModalProps {
  engineStatus: EngineStatus | null;
  settings: AppSettings;
  onClose: () => void;
  onPickStorageRoot: () => Promise<void>;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  engineStatus,
  settings,
  onClose,
  onPickStorageRoot,
  onUpdateSettings
}) => {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>오프라인 AI 모델 및 저장소 설정</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="section-card">
          <div className="section-title">
            <span>프로젝트 저장 루트 폴더</span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="input" readOnly value={settings.storageRoot} />
            <button type="button" className="btn" onClick={onPickStorageRoot}>
              <FolderOpen size={14} />
              경로 변경
            </button>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            각 회의마다 이 폴더 아래에 YYMMDD_제목 형식의 하위 폴더가 생성되며 원음, 전사본, 화자 클립이 함께 저장됩니다.
          </div>
        </div>

        <div className="section-card">
          <div className="section-title">
            <span>기본 온디바이스 STT 모델</span>
          </div>
          <select
            className="input"
            value={settings.sttModel}
            onChange={(e) =>
              onUpdateSettings({ sttModel: e.target.value as 'large-v3-turbo-q5_0' | 'small-q5_1' })
            }
          >
            <option value="large-v3-turbo-q5_0">large-v3-turbo-q5_0 (최종 정밀 전사, 547 MB)</option>
            <option value="small-q5_1">small-q5_1 (저사양 빠른 전사, 181 MB)</option>
          </select>
        </div>

        <div className="section-card">
          <div className="section-title">
            <span>로컬 AI 모델 무결성 (외부 네트워크 전송 0건)</span>
            <span className={`badge ${engineStatus?.ready ? 'badge-success' : 'badge-warn'}`}>
              {engineStatus?.ready ? '모두 정상' : '일부 누락'}
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {(engineStatus?.models || []).map((m) => (
              <div
                key={m.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '6px 8px',
                  borderRadius: 6,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  fontSize: 12
                }}
              >
                <div>
                  <strong>{m.id}</strong>{' '}
                  <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>({m.role})</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className="mono-time">{(m.actualBytes / (1024 * 1024)).toFixed(1)} MB</span>
                  {m.exists ? (
                    <CheckCircle2 size={14} color="#047857" />
                  ) : (
                    <AlertTriangle size={14} color="#b45309" />
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="section-card">
          <div className="section-title">
            <span>로컬 추론 바이너리 및 애드온</span>
          </div>
          <div style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div>
              <strong>sherpa-onnx-node:</strong>{' '}
              {engineStatus?.sherpaAvailable ? '로드 가능' : `오류 (${engineStatus?.sherpaError || '미설치'})`}
            </div>
            <div>
              <strong>whisper-cli:</strong> {engineStatus?.binaries.whisperCli || '미감지'}
            </div>
            <div>
              <strong>ffmpeg:</strong> {engineStatus?.binaries.ffmpeg || '미감지'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            확인
          </button>
        </div>
      </div>
    </div>
  );
};
