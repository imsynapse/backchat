// Backchat — main process
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');

protocol.registerSchemesAsPrivileged([
  { scheme: 'bcmedia', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', '3gp': 'video/3gpp', webm: 'video/webm', mkv: 'video/x-matroska',
  opus: 'audio/ogg', ogg: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', mp3: 'audio/mpeg', aac: 'audio/aac',
  wav: 'audio/wav', amr: 'audio/amr', pdf: 'application/pdf', vcf: 'text/vcard', txt: 'text/plain',
};

// Folders the renderer is allowed to read media from: id -> absolute dir
const chatDirs = new Map();
let nextDirId = 1;
function registerDir(dir) {
  for (const [id, d] of chatDirs) if (d === dir) return id;
  const id = String(nextDirId++);
  chatDirs.set(id, dir);
  return id;
}
function resolveInside(id, rel) {
  const dir = chatDirs.get(String(id));
  if (!dir || typeof rel !== 'string') return null;
  const full = path.resolve(dir, rel);
  if (!full.startsWith(dir + path.sep)) return null;
  return full;
}

const recentsFile = () => path.join(app.getPath('userData'), 'recents.json');
function readRecents() {
  try { return JSON.parse(fs.readFileSync(recentsFile(), 'utf8')); } catch { return []; }
}
function writeRecents(list) {
  fs.mkdirSync(path.dirname(recentsFile()), { recursive: true });
  fs.writeFileSync(recentsFile(), JSON.stringify(list.slice(0, 50), null, 2));
}

let win = null;
let pendingOpen = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    title: 'Backchat',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: '#111b21',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('did-finish-load', () => {
    if (pendingOpen) { win.webContents.send('open-path', pendingOpen); pendingOpen = null; }
    // Dev aid: BACKCHAT_SNAPSHOT=out.png npm start -- <folder>  → saves a screenshot and quits
    if (process.env.BACKCHAT_SNAPSHOT) {
      setTimeout(async () => {
        if (process.env.BACKCHAT_SNAPSHOT_JS) await win.webContents.executeJavaScript(process.env.BACKCHAT_SNAPSHOT_JS);
        await new Promise((r) => setTimeout(r, 1200));
        fs.writeFileSync(process.env.BACKCHAT_SNAPSHOT, (await win.webContents.capturePage()).toPNG());
        app.quit();
      }, 2500);
    }
  });
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Open Backup…', accelerator: 'CmdOrCtrl+O', click: () => win && win.webContents.send('menu-open') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Find in Chat', accelerator: 'CmdOrCtrl+F', click: () => win && win.webContents.send('menu-find') },
        { type: 'separator' },
        { role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---- media protocol: bcmedia://chat/<dirId>/<file> (supports Range for video seeking)
function serveMedia(request) {
  const url = new URL(request.url);
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const full = resolveInside(parts[0], parts.slice(1).join('/'));
  if (!full) return new Response('Forbidden', { status: 403 });
  let st;
  try { st = fs.statSync(full); } catch { return new Response('Not found', { status: 404 }); }
  const size = st.size;
  const type = MIME[path.extname(full).slice(1).toLowerCase()] || 'application/octet-stream';
  const range = request.headers.get('range');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      let start, end;
      if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; }
      else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
      if (start >= size || start > end) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      }
      const stream = Readable.toWeb(fs.createReadStream(full, { start, end }));
      return new Response(stream, {
        status: 206,
        headers: {
          'Content-Type': type,
          'Content-Range': `bytes ${start}-${end}/${size}`,
          'Content-Length': String(end - start + 1),
          'Accept-Ranges': 'bytes',
        },
      });
    }
  }
  return new Response(Readable.toWeb(fs.createReadStream(full)), {
    status: 200,
    headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' },
  });
}

// ---- IPC
async function loadChat(p) {
  let st;
  try { st = await fs.promises.stat(p); } catch { return { error: `Can't find "${p}".` }; }
  let dir, txt;
  if (st.isDirectory()) {
    dir = p;
    const files = await fs.promises.readdir(dir);
    txt = files.includes('_chat.txt')
      ? '_chat.txt'
      : files.find((f) => /\.txt$/i.test(f) && /chat/i.test(f)) || files.find((f) => /\.txt$/i.test(f));
    if (!txt) return { error: 'No chat .txt file (e.g. _chat.txt) found in that folder.' };
  } else {
    if (/\.zip$/i.test(p)) return { error: 'Please unzip the export first, then open the folder.' };
    dir = path.dirname(p);
    txt = path.basename(p);
  }
  dir = path.resolve(dir);
  const text = await fs.promises.readFile(path.join(dir, txt), 'utf8');
  const files = await fs.promises.readdir(dir);
  return { id: registerDir(dir), dir, txt, text, files, folderName: path.basename(dir), platform: process.platform };
}

ipcMain.handle('open-dialog', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Open WhatsApp export',
    message: 'Choose the export folder (or its _chat.txt file)',
    properties: ['openDirectory', 'openFile'],
    filters: [{ name: 'WhatsApp chat', extensions: ['txt'] }],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return loadChat(res.filePaths[0]);
});
ipcMain.handle('load-chat', (_e, p) => loadChat(p));
ipcMain.handle('get-recents', () => readRecents());
ipcMain.handle('update-recent', (_e, entry) => {
  const list = readRecents().filter((r) => r.dir !== entry.dir);
  list.unshift(entry);
  writeRecents(list);
  return list;
});
ipcMain.handle('remove-recent', (_e, dir) => {
  const list = readRecents().filter((r) => r.dir !== dir);
  writeRecents(list);
  return list;
});
ipcMain.handle('open-file', (_e, id, rel) => {
  const full = resolveInside(id, rel);
  if (full) return shell.openPath(full);
});
ipcMain.handle('show-file', (_e, id, rel) => {
  const full = resolveInside(id, rel);
  if (full) shell.showItemInFolder(full);
});
ipcMain.handle('open-external', (_e, url) => {
  if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) return shell.openExternal(url);
});

app.on('open-file', (e, p) => {
  e.preventDefault();
  if (win && !win.webContents.isLoading()) win.webContents.send('open-path', p);
  else pendingOpen = p;
});

app.whenReady().then(() => {
  protocol.handle('bcmedia', serveMedia);
  buildMenu();
  createWindow();
  const arg = process.argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith('-') && fs.existsSync(a));
  if (arg) pendingOpen = path.resolve(arg);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
