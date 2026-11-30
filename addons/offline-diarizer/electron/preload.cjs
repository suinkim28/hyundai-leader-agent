const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('diarizerApi', {
  getEngineStatus: () => ipcRenderer.invoke('app:get-engine-status'),
  getSettings: () => ipcRenderer.invoke('app:get-settings'),
  updateSettings: (partial) => ipcRenderer.invoke('app:update-settings', partial),
  pickStorageRoot: () => ipcRenderer.invoke('dialog:pick-storage-root'),
  pickMediaFile: () => ipcRenderer.invoke('dialog:pick-media-file'),
  pickTranscriptFile: () => ipcRenderer.invoke('dialog:pick-transcript-file'),

  listMeetings: () => ipcRenderer.invoke('meetings:list'),
  getMeeting: (meetingId) => ipcRenderer.invoke('meetings:get', meetingId),
  renameMeeting: (meetingId, title) => ipcRenderer.invoke('meetings:rename', meetingId, title),
  deleteMeeting: (meetingId) => ipcRenderer.invoke('meetings:delete', meetingId),
  openMeetingFolder: (meetingId) => ipcRenderer.invoke('meetings:open-folder', meetingId),
  getMediaUrl: (meetingId, relPath) => ipcRenderer.invoke('meetings:get-media-url', meetingId, relPath),

  importMeeting: (payload) => ipcRenderer.invoke('jobs:import-meeting', payload),
  startRecordingSession: (title) => ipcRenderer.invoke('rec:start', title),
  appendRecordingChunk: (meetingId, pcmBuffer) => ipcRenderer.invoke('rec:append-chunk', meetingId, pcmBuffer),
  transcribeLiveChunk: (payload) => ipcRenderer.invoke('rec:transcribe-live-chunk', payload),
  finalizeRecording: (payload) => ipcRenderer.invoke('rec:finalize', payload),
  rediarizeMeeting: (payload) => ipcRenderer.invoke('jobs:rediarize', payload),

  renameSpeaker: (meetingId, speakerId, newName) =>
    ipcRenderer.invoke('speakers:rename', meetingId, speakerId, newName),
  mergeSpeakers: (meetingId, sourceSpeakerId, targetSpeakerId) =>
    ipcRenderer.invoke('speakers:merge', meetingId, sourceSpeakerId, targetSpeakerId),
  reassignTurnSpeaker: (meetingId, turnId, newSpeakerId) =>
    ipcRenderer.invoke('turns:reassign', meetingId, turnId, newSpeakerId),
  saveHints: (meetingId, terms) => ipcRenderer.invoke('hints:save', meetingId, terms),

  exportMarkdown: (meetingId) => ipcRenderer.invoke('export:markdown', meetingId),
  exportDocx: (meetingId) => ipcRenderer.invoke('export:docx', meetingId),

  onJobProgress: (cb) => {
    const handler = (_event, data) => cb(data);
    ipcRenderer.on('jobs:progress', handler);
    return () => ipcRenderer.removeListener('jobs:progress', handler);
  }
});
