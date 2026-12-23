/**
 * Runtime-agnostic WebCrypto SHA-256 & timestamped HMAC-SHA256 sync auth helpers.
 * Zero node:* imports — shared across Node 22+ and Cloudflare Workers (ADR-0001 / ADR-0004).
 */
const encoder = new TextEncoder();

export const DEFAULT_SYNC_MAX_SKEW_MS = 5 * 60 * 1000;

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex: string): Uint8Array {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return new Uint8Array(0);
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

async function computeHmacSha256Bytes(secret: string, message: string): Promise<Uint8Array> {
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return new Uint8Array(sig);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

export async function signTimestampedSyncPayload(
  secret: string,
  timestampMs: string,
  rawBody: string,
): Promise<string> {
  if (!secret || !secret.trim()) {
    throw new Error('Sync secret must not be empty');
  }
  const sig = await computeHmacSha256Bytes(secret, `${timestampMs}.${rawBody}`);
  return bytesToHex(sig);
}

export async function verifyTimestampedSyncSignature(
  secret: string,
  timestampMs: string | null | undefined,
  rawBody: string,
  signatureHex: string | null | undefined,
  nowMs: number = Date.now(),
  maxSkewMs: number = DEFAULT_SYNC_MAX_SKEW_MS,
): Promise<boolean> {
  if (!secret || !timestampMs || !signatureHex) return false;
  if (!/^\d+$/.test(timestampMs)) return false;
  const ts = Number(timestampMs);
  if (!Number.isFinite(ts) || Math.abs(nowMs - ts) > maxSkewMs) return false;
  const actual = hexToBytes(signatureHex.trim().toLowerCase());
  if (actual.length === 0) return false;
  const expected = await computeHmacSha256Bytes(secret, `${timestampMs}.${rawBody}`);
  if (expected.length !== actual.length) return false;
  return constantTimeEqualBytes(expected, actual);
}

function formatHttpSyncMessage(
  timestampMs: string,
  method: string,
  pathname: string,
  rawBody: string,
): string {
  return `${timestampMs}.${method.toUpperCase()}.${pathname}.${rawBody}`;
}

export async function signTimestampedHttpSyncRequest(
  secret: string,
  timestampMs: string,
  method: string,
  pathname: string,
  rawBody: string,
): Promise<string> {
  if (!secret || !secret.trim()) {
    throw new Error('Sync secret must not be empty');
  }
  const msg = formatHttpSyncMessage(timestampMs, method, pathname, rawBody);
  const sig = await computeHmacSha256Bytes(secret, msg);
  return bytesToHex(sig);
}

export async function verifyTimestampedHttpSyncRequest(
  secret: string,
  timestampMs: string | null | undefined,
  method: string,
  pathname: string,
  rawBody: string,
  signatureHex: string | null | undefined,
  nowMs: number = Date.now(),
  maxSkewMs: number = DEFAULT_SYNC_MAX_SKEW_MS,
): Promise<boolean> {
  if (!secret || !timestampMs || !signatureHex || !method || !pathname) return false;
  if (!/^\d+$/.test(timestampMs)) return false;
  const ts = Number(timestampMs);
  if (!Number.isFinite(ts) || Math.abs(nowMs - ts) > maxSkewMs) return false;
  const actual = hexToBytes(signatureHex.trim().toLowerCase());
  if (actual.length === 0) return false;
  const expected = await computeHmacSha256Bytes(
    secret,
    formatHttpSyncMessage(timestampMs, method, pathname, rawBody),
  );
  if (expected.length !== actual.length) return false;
  return constantTimeEqualBytes(expected, actual);
}
