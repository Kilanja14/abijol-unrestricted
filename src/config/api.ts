export const API_CONFIG = {
  baseUrl: 'https://api.example.com',
  timeoutMs: 15000,
};

export function buildApiUrl(path: string): string {
  const cleanBase = API_CONFIG.baseUrl.replace(/\/+$/, '');
  const cleanPath = path.replace(/^\/+/, '');
  return cleanBase ? `${cleanBase}/${cleanPath}` : `/${cleanPath}`;
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_CONFIG.timeoutMs);

  try {
    return await fetch(buildApiUrl(path), {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}
