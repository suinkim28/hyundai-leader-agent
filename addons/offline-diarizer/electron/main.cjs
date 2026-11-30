const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  session,
  shell,
  systemPreferences,
  utilityProcess
} = require('electron');

const { getEngineStatus, getProjectRoot, loadSettings, saveSettings } = require('./paths.cjs');
const {
  appendEvent,
  buildDocxBuffer,
  buildMarkdownExport,
  createMeetingFolder,
  deleteMeeting,
  getMeeting,
  listMeetings,
  mergeSpeakers,
  reassignTurnSpeaker,
  renameMeeting,
  renameSpeaker,
  resolveMeetingDir,
  saveTranscriptionHints
} = require('./storage.cjs');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media-file',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  }
]);

let mainWindow = null;
let workerProc = null;
let reqSeq = 1;
const pendingWorkerRequests = new Map();

function ensureWorker() {
  if (workerProc) return workerProc;
  const workerPath = path.join(__dirname, 'workers', 'ai-worker.cjs');
  workerProc = utilityProcess.fork(workerPath, [], {
    serviceName: 'LocalDiarizerAIWorker'
  });

  workerProc.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'job-progress') {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('jobs:progress', msg.payload);
      }
      return;
    }
    if (msg.type === 'response' && msg.reqId) {
      const pending = pendingWorkerRequests.get(msg.reqId);
      if (!pending) return;
      pendingWorkerRequests.delete(msg.reqId);
      if (msg.ok) {
        pending.resolve(msg.result);
      } else {
        pending.reject(new Error(msg.error || 'AI 워커 오류가 발생했습니다.'));
      }
    }
  });

  workerProc.on('exit', (code) => {
    workerProc = null;
    for (const [id, pending] of pendingWorkerRequests.entries()) {
      pending.reject(new Error(`AI 워커가 예기치 않게 종료되었습니다 (code=${code}).`));
      pendingWorkerRequests.delete(id);
    }
  });

  return workerProc;
}

function callWorker(action, payload) {
  const worker = ensureWorker();
  const reqId = `req_${reqSeq++}`;
  return new Promise((resolve, reject) => {
    pendingWorkerRequests.set(reqId, { resolve, reject });
    worker.postMessage({ reqId, action, payload });
  });
}

function getContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.m4a' || ext === '.mp4') return 'audio/mp4';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.webm') return 'audio/webm';
  return 'application/octet-stream';
}

function registerMediaProtocol() {
  protocol.handle('media-file', (request) => {
    try {
      const url = new URL(request.url);
      const parts = url.pathname.replace(/^\/+/, '').split('/');
      const meetingId = decodeURIComponent(parts.shift() || '');
      const relPath = parts.map((p) => decodeURIComponent(p)).join('/');
      const meetingDir = resolveMeetingDir(meetingId);
      const absPath = path.resolve(meetingDir, relPath);
      if (!absPath.startsWith(path.resolve(meetingDir) + path.sep)) {
        return new Response('Forbidden', { status: 403 });
      }
      if (!fs.existsSync(absPath)) {
        return new Response('Not Found', { status: 404 });
      }

      const stat = fs.statSync(absPath);
      const total = stat.size;
      const contentType = getContentType(absPath);
      const rangeHeader = request.headers.get('range');

      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
        if (match) {
          const start = Number(match[1]);
          const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
          const chunkSize = end - start + 1;
          const stream = Readable.toWeb(fs.createReadStream(absPath, { start, end }));
          return new Response(stream, {
            status: 206,
            headers: {
              'Content-Range': `bytes ${start}-${end}/${total}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': String(chunkSize),
              'Content-Type': contentType
            }
          });
        }
      }

      const stream = Readable.toWeb(fs.createReadStream(absPath));
      return new Response(stream, {
        status: 200,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(total),
          'Content-Type': contentType
        }
      });
    } catch (err) {
      return new Response(err instanceof Error ? err.message : 'Error', { status: 500 });
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1080,
    minHeight: 680,
    backgroundColor: '#FFFFFF',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  const indexHtml = path.join(getProjectRoot(), 'dist', 'index.html');
  mainWindow.loadFile(indexHtml);
}

function registerIpc() {
  ipcMain.handle('app:get-engine-status', () => getEngineStatus());
  ipcMain.handle('app:get-settings', () => loadSettings());
  ipcMain.handle('app:update-settings', (_e, partial) => saveSettings(partial));

  ipcMain.handle('dialog:pick-storage-root', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '회의 저장 루트 폴더 선택',
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    saveSettings({ storageRoot: res.filePaths[0] });
    return res.filePaths[0];
  });

  ipcMain.handle('dialog:pick-media-file', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '음성 또는 영상 파일 선택',
      properties: ['openFile'],
      filters: [
        {
          name: 'Audio & Video',
          extensions: ['m4a', 'mp4', 'wav', 'mp3', 'mov', 'mkv', 'webm', 'ogg', 'flac', 'aac', 'aiff']
        }
      ]
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('dialog:pick-transcript-file', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '기존 전사본 선택 (선택 사항)',
      properties: ['openFile'],
      filters: [
        {
          name: 'Transcripts',
          extensions: ['vtt', 'docx', 'srt', 'md', 'txt', 'json']
        }
      ]
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('meetings:list', () => listMeetings());
  ipcMain.handle('meetings:get', (_e, meetingId) => getMeeting(meetingId));
  ipcMain.handle('meetings:rename', (_e, meetingId, title) => renameMeeting(meetingId, title));
  ipcMain.handle('meetings:delete', (_e, meetingId) => deleteMeeting(meetingId));
  ipcMain.handle('meetings:open-folder', (_e, meetingId) => {
    const dir = resolveMeetingDir(meetingId);
    shell.openPath(dir);
  });
  ipcMain.handle('meetings:get-media-url', (_e, meetingId, relPath) => {
    const cleanRel = String(relPath || '').replace(/^\/+/, '');
    return `media-file://local/${encodeURIComponent(meetingId)}/${cleanRel.split('/').map(encodeURIComponent).join('/')}`;
  });

  ipcMain.handle('jobs:import-meeting', async (_e, payload) => {
    const settings = loadSettings();
    const { meta } = createMeetingFolder({
      title: payload.title || path.basename(payload.mediaPath, path.extname(payload.mediaPath)),
      sourceType: 'import',
      storageRoot: settings.storageRoot
    });
    const jobId = `job_${Date.now()}`;
    callWorker('process-import', {
      jobId,
      meetingId: meta.id,
      storageRoot: settings.storageRoot,
      userDataDir: app.getPath('userData'),
      mediaPath: payload.mediaPath,
      transcriptPath: payload.transcriptPath || null,
      sttModel: payload.sttModel || settings.sttModel,
      clusteringMode: payload.clusteringMode || settings.clusteringMode,
      numClusters: payload.numClusters ?? settings.numClusters,
      threshold: payload.threshold ?? settings.threshold,
      splitMixedTurns: payload.splitMixedTurns ?? settings.splitMixedTurns
    }).catch(() => {});
    return { jobId, meetingId: meta.id };
  });

  ipcMain.handle('rec:start', async (_e, title) => {
    if (process.platform === 'darwin') {
      try {
        await systemPreferences.askForMediaAccess('microphone');
      } catch {
        // Ignore if already authorized or unavailable
      }
    }
    const settings = loadSettings();
    const { meetingDir, meta } = createMeetingFolder({
      title: title || '실시간_녹음_회의',
      sourceType: 'recording',
      storageRoot: settings.storageRoot
    });
    fs.writeFileSync(path.join(meetingDir, 'recording_16k.pcm'), Buffer.alloc(0));
    appendEvent(meetingDir, 'recording_started', { title: meta.title });
    return { meetingId: meta.id, meetingDir };
  });

  ipcMain.handle('rec:append-chunk', (_e, meetingId, pcmBuffer) => {
    const meetingDir = resolveMeetingDir(meetingId);
    const buf = Buffer.from(pcmBuffer);
    fs.appendFileSync(path.join(meetingDir, 'recording_16k.pcm'), buf);
    return { bytesWritten: buf.length };
  });

  ipcMain.handle('rec:transcribe-live-chunk', async (_e, payload) => {
    return callWorker('transcribe-live-chunk', {
      meetingId: payload.meetingId,
      startSec: payload.startSec,
      endSec: payload.endSec,
      pcmBytes: Buffer.from(payload.pcmBuffer)
    });
  });

  ipcMain.handle('rec:finalize', async (_e, payload) => {
    const settings = loadSettings();
    const meetingDir = resolveMeetingDir(payload.meetingId);
    appendEvent(meetingDir, 'recording_stopped', { durationSec: payload.durationSec });

    const jobId = `job_${Date.now()}`;
    callWorker('finalize-recording', {
      jobId,
      meetingId: payload.meetingId,
      storageRoot: settings.storageRoot,
      userDataDir: app.getPath('userData'),
      sttModel: payload.sttModel || settings.sttModel,
      clusteringMode: payload.clusteringMode || settings.clusteringMode,
      numClusters: payload.numClusters ?? settings.numClusters,
      threshold: payload.threshold ?? settings.threshold,
      liveSegments: payload.liveSegments || []
    }).catch(() => {});
    return { jobId, meetingId: payload.meetingId };
  });

  ipcMain.handle('jobs:rediarize', async (_e, payload) => {
    const settings = loadSettings();
    const jobId = `job_${Date.now()}`;
    callWorker('rediarize', {
      jobId,
      meetingId: payload.meetingId,
      storageRoot: settings.storageRoot,
      userDataDir: app.getPath('userData'),
      clusteringMode: payload.clusteringMode,
      numClusters: payload.numClusters,
      threshold: payload.threshold,
      splitMixedTurns: payload.splitMixedTurns ?? true
    }).catch(() => {});
    return { jobId, meetingId: payload.meetingId };
  });

  ipcMain.handle('speakers:rename', (_e, meetingId, speakerId, newName) =>
    renameSpeaker(meetingId, speakerId, newName)
  );
  ipcMain.handle('speakers:merge', (_e, meetingId, sourceId, targetId) =>
    mergeSpeakers(meetingId, sourceId, targetId)
  );
  ipcMain.handle('turns:reassign', (_e, meetingId, turnId, newSpeakerId) =>
    reassignTurnSpeaker(meetingId, turnId, newSpeakerId)
  );
  ipcMain.handle('hints:save', (_e, meetingId, terms) => saveTranscriptionHints(meetingId, terms));

  ipcMain.handle('export:markdown', async (_e, meetingId) => {
    const data = getMeeting(meetingId);
    const md = buildMarkdownExport(meetingId);
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Markdown 회의록 내보내기',
      defaultPath: path.join(data.meta.meetingDir, 'final.md'),
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    });
    if (res.canceled || !res.filePath) return { savedPath: null };
    fs.writeFileSync(res.filePath, md, 'utf-8');
    return { savedPath: res.filePath };
  });

  ipcMain.handle('export:docx', async (_e, meetingId) => {
    const data = getMeeting(meetingId);
    const buf = await buildDocxBuffer(meetingId);
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Word (.docx) 회의록 내보내기',
      defaultPath: path.join(data.meta.meetingDir, 'final.docx'),
      filters: [{ name: 'Word Document', extensions: ['docx'] }]
    });
    if (res.canceled || !res.filePath) return { savedPath: null };
    fs.writeFileSync(res.filePath, buf);
    return { savedPath: res.filePath };
  });
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'media' || permission === 'audioCapture') {
      callback(true);
      return;
    }
    callback(false);
  });

  registerMediaProtocol();
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (workerProc) {
    workerProc.kill();
    workerProc = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
