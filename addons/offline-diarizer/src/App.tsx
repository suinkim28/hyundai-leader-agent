import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ImportModal } from './components/ImportModal';
import { MainWorkspace } from './components/MainWorkspace';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { SpeakerPanel } from './components/SpeakerPanel';
import { LocalMeetingRecorder } from './recorder';
import type {
  AppSettings,
  EngineStatus,
  JobProgressEvent,
  LiveCaptionItem,
  MeetingDetail,
  MeetingMeta
} from './types';

export const App: React.FC = () => {
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [meetings, setMeetings] = useState<MeetingMeta[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedMeeting, setSelectedMeeting] = useState<MeetingDetail | null>(null);

  const [showImportModal, setShowImportModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [progressByMeeting, setProgressByMeeting] = useState<Record<string, JobProgressEvent>>({});

  // Live recording state
  const recorderRef = useRef<LocalMeetingRecorder | null>(null);
  const [recordingMeetingId, setRecordingMeetingId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [recordingTitle, setRecordingTitle] = useState('새 회의');
  const [recordingElapsedSec, setRecordingElapsedSec] = useState(0);
  const [recordingLevel, setRecordingLevel] = useState(0);
  const [liveCaptions, setLiveCaptions] = useState<LiveCaptionItem[]>([]);
  const [recordingFinalModel, setRecordingFinalModel] = useState<
    'large-v3-turbo-q5_0' | 'small-q5_1' | 'reuse-live'
  >('large-v3-turbo-q5_0');

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const refreshMeetings = useCallback(async (keepId?: string | null) => {
    const list = await window.diarizerApi.listMeetings();
    setMeetings(list);
    const targetId = keepId !== undefined ? keepId : selectedId;
    if (targetId && list.some((m) => m.id === targetId)) {
      const detail = await window.diarizerApi.getMeeting(targetId);
      setSelectedMeeting(detail);
    } else if (!targetId && list.length > 0) {
      setSelectedId(list[0].id);
      const detail = await window.diarizerApi.getMeeting(list[0].id);
      setSelectedMeeting(detail);
    } else if (list.length === 0) {
      setSelectedId(null);
      setSelectedMeeting(null);
    }
  }, [selectedId]);

  useEffect(() => {
    async function init() {
      const [status, cfg] = await Promise.all([
        window.diarizerApi.getEngineStatus(),
        window.diarizerApi.getSettings()
      ]);
      setEngineStatus(status);
      setSettings(cfg);
      await refreshMeetings(null);
    }
    void init();
  }, []);

  useEffect(() => {
    const unsub = window.diarizerApi.onJobProgress((ev) => {
      setProgressByMeeting((prev) => ({ ...prev, [ev.meetingId]: ev }));
      if (ev.done) {
        void refreshMeetings(ev.meetingId);
      }
    });
    return unsub;
  }, [refreshMeetings]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        if (searchInputRef.current) {
          e.preventDefault();
          searchInputRef.current.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const handleSelectMeeting = async (id: string) => {
    setSelectedId(id);
    const detail = await window.diarizerApi.getMeeting(id);
    setSelectedMeeting(detail);
  };

  const handleStartRecording = async () => {
    if (isRecording) return;
    const nowTitle = `회의_녹음_${new Date().toTimeString().slice(0, 5).replace(':', '')}`;
    const res = await window.diarizerApi.startRecordingSession(nowTitle);
    setRecordingMeetingId(res.meetingId);
    setRecordingTitle(nowTitle);
    setRecordingElapsedSec(0);
    setRecordingLevel(0);
    setLiveCaptions([]);
    setIsPaused(false);
    setIsRecording(true);
    setSelectedId(res.meetingId);

    const rec = new LocalMeetingRecorder(res.meetingId, {
      onLevel: (rms) => setRecordingLevel(rms),
      onElapsed: (sec) => setRecordingElapsedSec(sec),
      onCaption: (cap) =>
        setLiveCaptions((prev) => [
          ...prev,
          { id: `cap_${prev.length + 1}`, startSec: cap.startSec, endSec: cap.endSec, text: cap.text }
        ]),
      onError: (msg) => {
        console.error('Recording error:', msg);
      }
    });

    try {
      await rec.start();
      recorderRef.current = rec;
      await refreshMeetings(res.meetingId);
    } catch (err) {
      setIsRecording(false);
      setRecordingMeetingId(null);
      window.alert(`마이크 녹음을 시작할 수 없습니다: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleTogglePauseRecording = () => {
    if (!recorderRef.current) return;
    const next = !isPaused;
    recorderRef.current.setPaused(next);
    setIsPaused(next);
  };

  const handleStopRecording = async () => {
    if (!recorderRef.current || !recordingMeetingId) return;
    const meetingId = recordingMeetingId;
    const finalTitle = recordingTitle.trim();
    const durationSec = await recorderRef.current.stop();
    recorderRef.current = null;
    setIsRecording(false);
    setIsPaused(false);
    setRecordingMeetingId(null);

    if (finalTitle) {
      await window.diarizerApi.renameMeeting(meetingId, finalTitle).catch(() => {});
    }

    const cfg = settings || (await window.diarizerApi.getSettings());
    await window.diarizerApi.finalizeRecording({
      meetingId,
      durationSec,
      sttModel: recordingFinalModel,
      clusteringMode: cfg.clusteringMode,
      numClusters: cfg.numClusters,
      threshold: cfg.threshold,
      liveSegments: liveCaptions.map((c) => ({ start: c.startSec, end: c.endSec, text: c.text }))
    });
    await refreshMeetings(meetingId);
  };

  const handleImportSubmit = async (payload: {
    title: string;
    mediaPath: string;
    transcriptPath: string | null;
    sttModel: 'large-v3-turbo-q5_0' | 'small-q5_1';
    clusteringMode: 'auto' | 'fixed';
    numClusters: number;
    threshold: number;
    splitMixedTurns: boolean;
  }) => {
    const res = await window.diarizerApi.importMeeting(payload);
    setSelectedId(res.meetingId);
    await refreshMeetings(res.meetingId);
  };

  const handleDeleteMeeting = async (id: string) => {
    await window.diarizerApi.deleteMeeting(id);
    const nextKeep = selectedId === id ? null : selectedId;
    await refreshMeetings(nextKeep);
  };

  const handleRenameMeeting = async (meetingId: string, title: string) => {
    const detail = await window.diarizerApi.renameMeeting(meetingId, title);
    setSelectedMeeting(detail);
    await refreshMeetings(meetingId);
  };

  const handleRenameSpeaker = async (meetingId: string, speakerId: string, newName: string) => {
    const detail = await window.diarizerApi.renameSpeaker(meetingId, speakerId, newName);
    setSelectedMeeting(detail);
    await refreshMeetings(meetingId);
  };

  const handleMergeSpeakers = async (meetingId: string, sourceId: string, targetId: string) => {
    const detail = await window.diarizerApi.mergeSpeakers(meetingId, sourceId, targetId);
    setSelectedMeeting(detail);
    await refreshMeetings(meetingId);
  };

  const handleReassignTurn = async (meetingId: string, turnId: string, speakerId: string) => {
    const detail = await window.diarizerApi.reassignTurnSpeaker(meetingId, turnId, speakerId);
    setSelectedMeeting(detail);
    await refreshMeetings(meetingId);
  };

  const handleRediarize = async (payload: {
    meetingId: string;
    clusteringMode: 'auto' | 'fixed';
    numClusters: number;
    threshold: number;
    splitMixedTurns: boolean;
  }) => {
    await window.diarizerApi.rediarizeMeeting(payload);
  };

  const handleSaveHints = async (meetingId: string, terms: string[]) => {
    const saved = await window.diarizerApi.saveHints(meetingId, terms);
    if (selectedMeeting && selectedMeeting.meta.id === meetingId) {
      setSelectedMeeting({ ...selectedMeeting, hints: saved });
    }
  };

  const handlePickStorageRoot = async () => {
    const picked = await window.diarizerApi.pickStorageRoot();
    if (picked) {
      const [cfg, status] = await Promise.all([
        window.diarizerApi.getSettings(),
        window.diarizerApi.getEngineStatus()
      ]);
      setSettings(cfg);
      setEngineStatus(status);
      await refreshMeetings(null);
    }
  };

  const handleUpdateSettings = async (partial: Partial<AppSettings>) => {
    const next = await window.diarizerApi.updateSettings(partial);
    setSettings(next);
  };

  const activeProgress = selectedId ? progressByMeeting[selectedId] || null : null;
  const workerBusy = Boolean(activeProgress && !activeProgress.done);

  return (
    <div className="app-shell">
      <Sidebar
        meetings={meetings}
        selectedId={selectedId}
        isRecording={isRecording}
        engineStatus={engineStatus}
        storageRoot={settings?.storageRoot || ''}
        onSelectMeeting={(id) => void handleSelectMeeting(id)}
        onStartRecording={() => void handleStartRecording()}
        onOpenImport={() => setShowImportModal(true)}
        onOpenSettings={() => setShowSettingsModal(true)}
        onDeleteMeeting={(id) => void handleDeleteMeeting(id)}
        onOpenFolder={(id) => void window.diarizerApi.openMeetingFolder(id)}
      />

      <MainWorkspace
        meeting={selectedMeeting}
        activeProgress={activeProgress}
        isRecording={isRecording}
        isPaused={isPaused}
        recordingTitle={recordingTitle}
        recordingElapsedSec={recordingElapsedSec}
        recordingLevel={recordingLevel}
        liveCaptions={liveCaptions}
        recordingFinalModel={recordingFinalModel}
        searchInputRef={searchInputRef}
        onChangeRecordingTitle={setRecordingTitle}
        onChangeRecordingFinalModel={setRecordingFinalModel}
        onTogglePauseRecording={handleTogglePauseRecording}
        onStopRecording={() => void handleStopRecording()}
        onStartRecording={() => void handleStartRecording()}
        onOpenImport={() => setShowImportModal(true)}
        onRenameMeeting={handleRenameMeeting}
        onOpenFolder={(id) => void window.diarizerApi.openMeetingFolder(id)}
        onExportMd={async (id) => {
          await window.diarizerApi.exportMarkdown(id);
        }}
        onExportDocx={async (id) => {
          await window.diarizerApi.exportDocx(id);
        }}
        onReassignTurn={handleReassignTurn}
      />

      <SpeakerPanel
        meeting={isRecording ? null : selectedMeeting}
        busy={workerBusy}
        onRenameSpeaker={handleRenameSpeaker}
        onMergeSpeakers={handleMergeSpeakers}
        onRediarize={handleRediarize}
        onSaveHints={handleSaveHints}
      />

      {showImportModal && settings && (
        <ImportModal
          settings={settings}
          onClose={() => setShowImportModal(false)}
          onSubmit={handleImportSubmit}
        />
      )}

      {showSettingsModal && settings && (
        <SettingsModal
          engineStatus={engineStatus}
          settings={settings}
          onClose={() => setShowSettingsModal(false)}
          onPickStorageRoot={handlePickStorageRoot}
          onUpdateSettings={handleUpdateSettings}
        />
      )}
    </div>
  );
};
