export type MeetingStatus = 'recording' | 'processing' | 'ready' | 'error';

export interface MeetingMeta {
  id: string;
  folderName: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  durationSec: number;
  sourceType: 'recording' | 'import';
  status: MeetingStatus;
  speakerCount: number;
  labels?: string[];
  modelsUsed?: string[];
  lastDiarizationParams?: {
    mode: 'auto' | 'fixed';
    numClusters: number;
    threshold: number;
  } | null;
  error?: string | null;
  meetingDir?: string;
  hasAudio?: boolean;
}

export interface SpeakerInfo {
  id: string;
  clusterIndex: number;
  paletteIndex: number;
  name: string;
  speakingSec: number;
  turnCount: number;
  sampleClipPath: string | null;
  sampleWindow?: {
    start: number;
    duration: number;
  } | null;
}

export interface TranscriptTurn {
  id: string;
  start: number;
  end: number;
  speakerId: string;
  speakerName: string;
  text: string;
  isMixed?: boolean;
  sourceSpeaker?: string | null;
}

export interface FinalMeetingData {
  title: string;
  turns: TranscriptTurn[];
  speakers: SpeakerInfo[];
  hasImportedTranscript?: boolean;
}

export interface MeetingDetail {
  meta: MeetingMeta;
  finalData: FinalMeetingData | null;
  diarization: {
    params?: {
      mode: 'auto' | 'fixed';
      numClusters: number;
      threshold: number;
      numThreads?: number;
    };
    segments?: Array<{ start: number; end: number; speaker: number }>;
    speakerNames?: Record<string, string>;
    rtf?: number;
    elapsedSec?: number;
  } | null;
  hints: string[];
  audioFile: string | null;
}

export interface ModelStatusItem {
  id: string;
  role: string;
  path: string;
  format: string;
  bytes: number;
  mb: number;
  sha256: string;
  absPath: string;
  exists: boolean;
  actualBytes: number;
}

export interface EngineStatus {
  offlineOnly: boolean;
  platform: string;
  modelsDir: string;
  storageRoot: string;
  models: ModelStatusItem[];
  binaries: {
    ffmpeg: string | null;
    ffprobe: string | null;
    whisperCli: string | null;
  };
  sherpaAvailable: boolean;
  sherpaError: string | null;
  ready: boolean;
}

export interface AppSettings {
  storageRoot: string;
  sttModel: 'large-v3-turbo-q5_0' | 'small-q5_1';
  clusteringMode: 'auto' | 'fixed';
  numClusters: number;
  threshold: number;
  language: string;
  threads: number;
  splitMixedTurns: boolean;
  splitMode: 'lightweight' | 'precise';
}

export interface JobProgressEvent {
  jobId: string;
  meetingId: string;
  stage: string;
  progress: number;
  message: string;
  done?: boolean;
  error?: string;
}

export interface LiveCaptionItem {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

export interface DiarizerApi {
  getEngineStatus: () => Promise<EngineStatus>;
  getSettings: () => Promise<AppSettings>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  pickStorageRoot: () => Promise<string | null>;
  pickMediaFile: () => Promise<string | null>;
  pickTranscriptFile: () => Promise<string | null>;
  listMeetings: () => Promise<MeetingMeta[]>;
  getMeeting: (meetingId: string) => Promise<MeetingDetail>;
  renameMeeting: (meetingId: string, title: string) => Promise<MeetingDetail>;
  deleteMeeting: (meetingId: string) => Promise<{ deleted: string }>;
  openMeetingFolder: (meetingId: string) => Promise<void>;
  getMediaUrl: (meetingId: string, relPath: string) => Promise<string>;
  importMeeting: (payload: {
    title: string;
    mediaPath: string;
    transcriptPath?: string | null;
    sttModel: 'large-v3-turbo-q5_0' | 'small-q5_1';
    clusteringMode: 'auto' | 'fixed';
    numClusters: number;
    threshold: number;
    splitMixedTurns: boolean;
  }) => Promise<{ jobId: string; meetingId: string }>;
  startRecordingSession: (title: string) => Promise<{ meetingId: string; meetingDir: string }>;
  appendRecordingChunk: (meetingId: string, pcmBuffer: ArrayBuffer) => Promise<{ bytesWritten: number }>;
  transcribeLiveChunk: (payload: {
    meetingId: string;
    startSec: number;
    endSec: number;
    pcmBuffer: ArrayBuffer;
  }) => Promise<{ text: string; startSec: number; endSec: number }>;
  finalizeRecording: (payload: {
    meetingId: string;
    durationSec: number;
    sttModel: 'large-v3-turbo-q5_0' | 'small-q5_1' | 'reuse-live';
    clusteringMode: 'auto' | 'fixed';
    numClusters: number;
    threshold: number;
    liveSegments: Array<{ start: number; end: number; text: string }>;
  }) => Promise<{ jobId: string; meetingId: string }>;
  rediarizeMeeting: (payload: {
    meetingId: string;
    clusteringMode: 'auto' | 'fixed';
    numClusters: number;
    threshold: number;
    splitMixedTurns: boolean;
  }) => Promise<{ jobId: string; meetingId: string }>;
  renameSpeaker: (meetingId: string, speakerId: string, newName: string) => Promise<MeetingDetail>;
  mergeSpeakers: (meetingId: string, sourceSpeakerId: string, targetSpeakerId: string) => Promise<MeetingDetail>;
  reassignTurnSpeaker: (meetingId: string, turnId: string, newSpeakerId: string) => Promise<MeetingDetail>;
  saveHints: (meetingId: string, terms: string[]) => Promise<string[]>;
  exportMarkdown: (meetingId: string) => Promise<{ savedPath: string | null }>;
  exportDocx: (meetingId: string) => Promise<{ savedPath: string | null }>;
  onJobProgress: (cb: (event: JobProgressEvent) => void) => () => void;
}

declare global {
  interface Window {
    diarizerApi: DiarizerApi;
  }
}
