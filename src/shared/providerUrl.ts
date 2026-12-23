import type { AIProvider } from './types';

const PROVIDER_BY_HOSTNAME: Readonly<Record<string, AIProvider>> = {
  'chatgpt.com': 'chatgpt',
  'chat.openai.com': 'chatgpt',
  'claude.ai': 'claude',
  'gemini.google.com': 'gemini',
  'grok.com': 'grok',
  'www.meta.ai': 'meta',
  'meta.ai': 'meta',
};

export function getProviderFromUrl(value: string): AIProvider | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    return Object.prototype.hasOwnProperty.call(PROVIDER_BY_HOSTNAME, url.hostname)
      ? PROVIDER_BY_HOSTNAME[url.hostname] : null;
  } catch {
    return null;
  }
}
