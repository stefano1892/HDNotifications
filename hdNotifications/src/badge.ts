// Disegna il badge con il numero di elementi non letti, da sovrapporre
// all'icona sulla barra delle applicazioni (Windows: setOverlayIcon).
// Si disegna nel renderer perché serve un canvas.
const SIZE = 32;

export function drawBadge(count: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#c9372c';
  ctx.beginPath();
  ctx.arc(SIZE / 2, SIZE / 2, SIZE / 2, 0, Math.PI * 2);
  ctx.fill();

  const text = count > 99 ? '99+' : String(count);
  const fontSize = text.length === 1 ? 22 : text.length === 2 ? 18 : 13;
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${fontSize}px "Segoe UI", Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, SIZE / 2, SIZE / 2 + 1);

  return canvas.toDataURL('image/png');
}
