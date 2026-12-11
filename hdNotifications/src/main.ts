import { app, BrowserWindow, ipcMain, nativeImage, shell } from 'electron';
import path from 'node:path';
import started from 'electron-squirrel-startup';
import {
  getCredentialsStatus,
  getJiraConfig,
  loadCredentials,
  parseCredentialsInput,
  saveCredentials,
} from './credentials';
import { resetExpiryReminder, startExpiryReminder } from './expiryReminder';
import { getBaseUrl, getMyself } from './jira';
import {
  getPollState,
  markRead,
  pollNow,
  resetForNewCredentials,
  restartPolling,
} from './poller';
import { loadSettings, saveSettings } from './settings';

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) {
  app.quit();
}

// Carica JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN da key.env (solo sviluppo):
// usate solo se non ci sono credenziali salvate dal Backoffice
try {
  process.loadEnvFile(path.join(app.getAppPath(), 'key.env'));
} catch {
  console.log('key.env non trovato');
}

// Su Windows le notifiche native richiedono un AppUserModelId: in sviluppo
// si usa l'eseguibile di Electron, nel pacchetto quello creato da Squirrel
app.setAppUserModelId(
  app.isPackaged
    ? 'com.squirrel.hdnotifications.hdnotifications'
    : process.execPath,
);

const createWindow = () => {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  // and load the index.html of the app.
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }

  // Open the DevTools.
  mainWindow.webContents.openDevTools();
};

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
  await loadCredentials();

  ipcMain.handle('jira:getMyself', () => getMyself());
  ipcMain.handle('credentials:get', () => getCredentialsStatus());
  ipcMain.handle('credentials:save', async (_event, raw: unknown) => {
    const input = parseCredentialsInput(raw);
    const previous = getJiraConfig();
    const token = input.token || previous?.token;
    if (!token) throw new Error('Inserisci il token API');

    const config = { baseUrl: input.baseUrl, email: input.email, token };
    // Si salva solo se Jira accetta le nuove credenziali
    const user = await getMyself(config);
    await saveCredentials({ ...config, expiresOn: input.expiresOn });

    const accountChanged =
      previous?.baseUrl !== config.baseUrl ||
      previous.email.toLowerCase() !== config.email.toLowerCase();
    void resetForNewCredentials(accountChanged);
    resetExpiryReminder();
    return { status: getCredentialsStatus(), user };
  });
  ipcMain.handle('settings:get', () => loadSettings());
  ipcMain.handle('settings:save', async (_event, settings: unknown) => {
    const saved = await saveSettings(settings);
    void restartPolling();
    return saved;
  });
  ipcMain.handle('poll:getState', () => getPollState());
  ipcMain.handle('poll:now', () => pollNow());
  ipcMain.handle('poll:markRead', (_event, issueKey: unknown) => {
    if (typeof issueKey === 'string') markRead(issueKey);
  });
  ipcMain.on('app:setBadge', (event, count: unknown, image: unknown) => {
    const n =
      typeof count === 'number' && Number.isInteger(count) && count > 0
        ? count
        : 0;
    // Windows: icona sovrapposta; macOS/Linux: badge nativo del dock/launcher
    app.setBadgeCount(n);
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    const icon =
      n > 0 &&
      typeof image === 'string' &&
      image.startsWith('data:image/png;base64,')
        ? nativeImage.createFromDataURL(image)
        : null;
    win.setOverlayIcon(icon, n > 0 ? `${n} da leggere` : '');
  });
  ipcMain.handle('jira:openIssue', async (_event, issueKey: unknown) => {
    // Solo chiavi Jira valide, per non aprire URL arbitrari
    if (
      typeof issueKey !== 'string' ||
      !/^[A-Z][A-Z0-9_]*-\d+$/.test(issueKey)
    ) {
      return;
    }
    await shell.openExternal(`${getBaseUrl()}/browse/${issueKey}`);
  });

  createWindow();
  void restartPolling();
  startExpiryReminder();

  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and import them here.
