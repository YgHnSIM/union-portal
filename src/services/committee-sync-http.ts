import { signTimestampedSyncPayload } from '../domain/sync-auth.js';

export interface NormalizedSyncHttpOptions {
  name: string;
  endpointUrl: string;
  secret: string;
}

export function normalizeSyncHttpOptions(options: {
  baseUrl: string;
  secret: string;
  endpointPath: string;
}): NormalizedSyncHttpOptions {
  const cleanBase = options.baseUrl.trim().replace(/\/+$/, '');
  if (!cleanBase) {
    throw new Error('COMMITTEE_SYNC_URL(--url) 값이 필요합니다.');
  }
  const cleanSecret = options.secret.trim();
  if (!cleanSecret) {
    throw new Error('ROSTER_SYNC_SECRET 환경변수가 필요합니다.');
  }
  const normalizedPath = options.endpointPath.startsWith('/')
    ? options.endpointPath
    : `/${options.endpointPath}`;
  return {
    name: `remote:${cleanBase}`,
    endpointUrl: `${cleanBase}${normalizedPath}`,
    secret: cleanSecret,
  };
}

export async function postSignedCommitteeJson<TResponse>(options: {
  endpointUrl: string;
  secret: string;
  payload: unknown;
  label: string;
  fetchImpl?: typeof fetch;
}): Promise<Partial<TResponse>> {
  const rawBody = JSON.stringify(options.payload);
  const timestampMs = String(Date.now());
  const signature = await signTimestampedSyncPayload(
    options.secret,
    timestampMs,
    rawBody,
  );
  const fetchImpl = options.fetchImpl ?? fetch;
  const res = await fetchImpl(options.endpointUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Committee-Sync-Timestamp': timestampMs,
      'X-Committee-Sync-Signature': signature,
    },
    body: rawBody,
  });

  const data = (await res.json().catch(() => ({}))) as Partial<TResponse> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(
      `${options.label} 실패 (HTTP ${res.status}): ${data.error ?? '알 수 없는 오류'}`,
    );
  }
  return data;
}
