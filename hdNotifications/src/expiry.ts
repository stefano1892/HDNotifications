// Calcolo della scadenza del token API (usato da main e renderer)

// Da quanti giorni prima della scadenza si avvisa l'utente
export const EXPIRY_REMINDER_DAYS = 14;

// Giorni di calendario da oggi (fuso locale) alla data YYYY-MM-DD:
// 0 = oggi, negativo = già passata
export function daysUntil(isoDate: string, now = new Date()): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  const target = Date.UTC(y, m - 1, d);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / 86_400_000);
}

export function expiryMessage(days: number): string {
  if (days < 0) return 'Il token API di Jira è scaduto';
  if (days === 0) return 'Il token API di Jira scade oggi';
  if (days === 1) return 'Il token API di Jira scade domani';
  return `Il token API di Jira scade tra ${days} giorni`;
}

// Messaggio da mostrare se la scadenza è vicina o passata, altrimenti null
export function expiryWarning(expiresOn: string | null): string | null {
  if (!expiresOn) return null;
  const days = daysUntil(expiresOn);
  return days <= EXPIRY_REMINDER_DAYS ? expiryMessage(days) : null;
}

export function formatDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}
