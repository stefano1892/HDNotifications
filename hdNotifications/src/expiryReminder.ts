// Promemoria nativo per la scadenza del token API di Jira: al massimo una
// notifica al giorno, a partire da EXPIRY_REMINDER_DAYS giorni prima.
// Il click apre il Backoffice.
import { BrowserWindow, Notification } from 'electron';
import { getCredentialsStatus } from './credentials';
import { expiryWarning } from './expiry';

const CHECK_MS = 6 * 60 * 60 * 1000;

let lastReminderDay: string | null = null;
let timer: NodeJS.Timeout | null = null;
// Riferimento alla notifica aperta: senza, il GC può perdere il click
let openNotification: Notification | null = null;

function todayKey(): string {
  return new Date().toDateString();
}

export function checkExpiry(): void {
  const message = expiryWarning(getCredentialsStatus().expiresOn);
  if (!message || lastReminderDay === todayKey()) return;
  if (!Notification.isSupported()) return;
  lastReminderDay = todayKey();

  const notification = new Notification({
    title: 'HD Notifications',
    body: `${message}: generane uno nuovo e aggiornalo nel Backoffice.`,
  });
  openNotification = notification;
  notification.on('close', () => (openNotification = null));
  notification.on('click', () => {
    openNotification = null;
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    win.webContents.send('app:showBackoffice');
  });
  notification.show();
}

export function startExpiryReminder(): void {
  checkExpiry();
  if (!timer) timer = setInterval(checkExpiry, CHECK_MS);
}

// Nuove credenziali: la nuova scadenza va valutata da capo
export function resetExpiryReminder(): void {
  lastReminderDay = null;
  openNotification?.close();
  openNotification = null;
  checkExpiry();
}
