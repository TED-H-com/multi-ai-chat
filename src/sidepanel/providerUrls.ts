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
    if (saved[provider] && !isThreadUrl(url)) continue;
    next[provider] = url;
  }
  return next;
}

function isThreadUrl(url: string): boolean {
  try {
    return /\/(?:c|chat|app|prompt)\/[^/]+/.test(new URL(url).pathname);
  } catch {
    return false;
  }
}
