import type { AIProvider } from '../shared/types';

type ProviderUrls = Partial<Record<AIProvider, string>>;
export type ProviderTabVersions = Partial<Record<AIProvider, number>>;

export function mergeProviderUrls(
  saved: ProviderUrls, snapshot: ProviderUrls,
  requested: ProviderTabVersions, latest: ProviderTabVersions,
): ProviderUrls {
  const next = { ...saved };
  for (const provider of Object.keys(snapshot ?? {}) as AIProvider[]) {
    if (requested[provider] === latest[provider]) next[provider] = snapshot[provider];
  }
  return next;
}
