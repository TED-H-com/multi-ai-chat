import type { AIProvider } from '../shared/types';

type ProviderUrls = Partial<Record<AIProvider, string>>;
export type ProviderTabVersions = Partial<Record<AIProvider, number>>;

export function mergeProviderUrls(
  saved: ProviderUrls, snapshot: ProviderUrls,
  requested: ProviderTabVersions, latest: ProviderTabVersions,
): ProviderUrls {
  const next = { ...saved };
  for (const provider of Object.keys(snapshot ?? {}) as AIProvider[]) {
    const url = snapshot[provider];
    if (!url || requested[provider] !== latest[provider]) continue;
    // Keep the last thread available for Reopen while a fresh tab is still
    // showing a provider entry point, login page or other non-thread page.
    if (saved[provider] && !isThreadUrl(provider, url)) continue;
    next[provider] = url;
  }
  return next;
}

function isThreadUrl(provider: AIProvider, url: string): boolean {
  try {
    const { pathname, searchParams } = new URL(url);
    // A Gemini Gem chat is /gem/<gem>/<thread>; /gem/<gem> alone is its start page.
    return /\/(?:(?:c|chat|app|prompt)|gem\/[^/]+)\/[^/]+/.test(pathname)
      // Grok keeps a project chat in the query string.
      || (provider === 'grok' && Boolean(searchParams.get('chat')));
  } catch {
    return false;
  }
}
