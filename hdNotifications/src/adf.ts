import type { AdfNode } from './types';

// Estrae il testo semplice da un documento ADF (Atlassian Document Format)
export function adfToText(node: AdfNode): string {
  if (node.text) return node.text;
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mention') return String(node.attrs?.text ?? '');
  const children = (node.content ?? []).map(adfToText);
  return node.type === 'doc' ? children.join('\n') : children.join('');
}
