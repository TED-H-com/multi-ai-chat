const TOKEN_KEY = 'hackmd_token';

export async function getHackMDToken(): Promise<string | null> {
  const result = await chrome.storage.local.get(TOKEN_KEY);
  return (result[TOKEN_KEY] as string | undefined) || null;
}

export async function setHackMDToken(token: string): Promise<void> {
  await chrome.storage.local.set({ [TOKEN_KEY]: token });
}

export async function clearHackMDToken(): Promise<void> {
  await chrome.storage.local.remove(TOKEN_KEY);
}

export interface HackMDPublishResult {
  publishLink: string;
  editLink: string;
}

export function hackMDPublishLinks(data: { id?: unknown; publishLink?: unknown } | null): HackMDPublishResult | undefined {
  const id = data?.id;
  // Direct note URLs use a base64url UUID. Also accept shorter API IDs such
  // as local_note, but never turn a plain route name into an edit link.
  const editLink = typeof id === 'string' && /^[\w-]+$/.test(id)
    && (id.length === 22 || (/[\d_-]/.test(id) && /[a-zA-Z0-9]/.test(id)))
    ? `https://hackmd.io/${id}` : '';
  const link = data?.publishLink;
  // Match the raw path before URL normalization can remove dot segments.
  const publishLink = typeof link === 'string'
    && /^https:\/\/hackmd\.io\/(?:@[\w-]+\/[\w-]+|s\/[\w-]+|[\w-]{22})(?:[?#]\S*)?$/.test(link)
    ? new URL(link).href : editLink;
  return publishLink ? { publishLink, editLink } : undefined;
}

// Routes the actual HTTP request through the service worker because Chrome
// MV3 extension pages (sidepanel/popup) still hit CORS preflight even with
// host_permissions, but service workers bypass it.
export async function publishToHackMD(
  title: string,
  content: string,
  token: string,
): Promise<HackMDPublishResult> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      { action: 'PUBLISH_HACKMD', payload: { token, title, content } },
      (response: { ok: boolean; result?: HackMDPublishResult; error?: string } | undefined) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!response) {
          reject(new Error('No response from background'));
          return;
        }
        if (!response.ok) {
          reject(new Error(response.error || 'Unknown HackMD error'));
          return;
        }
        if (!response.result) {
          reject(new Error('HackMD response missing result'));
          return;
        }
        resolve(response.result);
      },
    );
  });
}
