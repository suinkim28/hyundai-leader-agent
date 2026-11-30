import React, { useMemo, useState } from 'react';
import { FolderOpen, Mic, Settings, Trash2, Upload } from 'lucide-react';
import type { EngineStatus, MeetingMeta } from '../types';
import { formatShortDate, formatTime } from '../utils';

interface SidebarProps {
  meetings: MeetingMeta[];
  selectedId: string | null;
  isRecording: boolean;
  engineStatus: EngineStatus | null;
  storageRoot: string;
  onSelectMeeting: (id: string) => void;
  onStartRecording: () => void;
  onOpenImport: () => void;
  onOpenSettings: () => void;
  onDeleteMeeting: (id: string) => void;
  onOpenFolder: (id: string) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  meetings,
  selectedId,
  isRecording,
  engineStatus,
  storageRoot,
  onSelectMeeting,
  onStartRecording,
  onOpenImport,
  onOpenSettings,
  onDeleteMeeting,
  onOpenFolder
}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return meetings;
    return meetings.filter(
      (m) => m.title.toLowerCase().includes(q) || m.folderName.toLowerCase().includes(q)
    );
  }, [meetings, query]);

  const statusBadge = (status: MeetingMeta['status']) => {
    if (status === 'recording') return <span className="badge badge-danger">녹음 중</span>;
    if (status === 'processing') return <span className="badge badge-accent">처리 중</span>;
    if (status === 'error') return <span className="badge badge-danger">오류</span>;
    return <span className="badge badge-success">완료</span>;
  };

  return (
    <aside className="sidebar">
      <div className="titlebar-drag">
        <span>Local Meeting Diarizer</span>
      </div>

      <div className="sidebar-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={isRecording}
          onClick={onStartRecording}
        >
          <Mic size={15} />
          새 회의 녹음
        </button>
        <button
          type="button"
          className="btn"
          disabled={isRecording}
          onClick={onOpenImport}
        >
          <Upload size={15} />
          음성 및 전사 가져오기
        </button>
      </div>

      <div className="search-box">
        <input
          className="input"
          type="text"
          placeholder="회의 제목 또는 폴더 검색..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="meeting-list">
        {filtered.length === 0 ? (
          <div style={{ padding: '20px 12px', textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
            저장된 회의가 없습니다.
          </div>
        ) : (
          filtered.map((m) => (
            <div
              key={m.id}
              className={`meeting-item ${selectedId === m.id ? 'active' : ''}`}
              onClick={() => onSelectMeeting(m.id)}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <div className="meeting-item-title" title={m.title}>
                  {m.title}
                </div>
                {statusBadge(m.status)}
              </div>
              <div className="meeting-item-meta">
                <span>
                  {formatShortDate(m.createdAt)} | {formatTime(m.durationSec)} | {m.speakerCount}명
                </span>
                <span style={{ display: 'inline-flex', gap: 2 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: 3 }}
                    title="폴더 열기"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenFolder(m.id);
                    }}
                  >
                    <FolderOpen size={12} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: 3, color: 'var(--danger)' }}
                    title="삭제"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.confirm(`'${m.title}' 회의 폴더를 삭제하시겠습니까?`)) {
                        onDeleteMeeting(m.id);
                      }
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </span>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="sidebar-footer">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11 }}>
          <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>오프라인 엔진</span>
          <span className={`badge ${engineStatus?.ready ? 'badge-success' : 'badge-warn'}`}>
            {engineStatus?.ready ? '준비 완료 (5종 모델)' : '점검 필요'}
          </span>
        </div>
        <div className="storage-path" title={storageRoot}>
          저장소: {storageRoot || '기본 문서 폴더'}
        </div>
        <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
          <Settings size={13} />
          모델 및 저장소 설정
        </button>
      </div>
    </aside>
  );
};
