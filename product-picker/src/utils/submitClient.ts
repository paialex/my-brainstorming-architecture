import { SubmitsRequestPayload, SubmitsResponse } from '../types/picker';

/**
 * Generates a client-side fallback RFC 9562 UUIDv7 prefixed with "nbc-",
 * matching the backend format in specs/submits-handler-spec.md.
 */
export function generateLocalSubmissionId(): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;

  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  const timestamp = BigInt(Date.now());
  bytes[0] = Number((timestamp >> 40n) & 0xffn);
  bytes[1] = Number((timestamp >> 32n) & 0xffn);
  bytes[2] = Number((timestamp >> 24n) & 0xffn);
  bytes[3] = Number((timestamp >> 16n) & 0xffn);
  bytes[4] = Number((timestamp >> 8n) & 0xffn);
  bytes[5] = Number(timestamp & 0xffn);

  // Version 7 (0111xxxx) and Variant 10xxxxxx
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `nbc-${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface SubmitRegistrationOptions {
  apiUrl?: string;
  onSubmitPayload?: (
    payload: SubmitsRequestPayload
  ) => void | SubmitsResponse | Promise<void | SubmitsResponse>;
  simulatedDelayMs?: number;
}

export async function submitProductPickerRegistration(
  payload: SubmitsRequestPayload,
  options: SubmitRegistrationOptions = {}
): Promise<SubmitsResponse> {
  const { apiUrl, onSubmitPayload, simulatedDelayMs = 250 } = options;

  if (onSubmitPayload) {
    const callbackResult = await onSubmitPayload(payload);
    if (callbackResult && typeof callbackResult.submission_id === 'string' && callbackResult.submission_id.trim()) {
      return callbackResult;
    }
    return {
      submission_id: generateLocalSubmissionId(),
      form_id: `${payload.submit_type}_${payload.submit_subtype}`,
      status: 'PENDING',
      created_at: new Date().toISOString(),
    };
  }

  const trimmedUrl = apiUrl?.trim();
  if (trimmedUrl) {
    const response = await fetch(trimmedUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      let detail = response.statusText || 'Request failed';
      try {
        const errJson = (await response.json()) as { message?: string };
        if (errJson?.message) detail = errJson.message;
      } catch {
        // Ignore non-JSON error bodies
      }
      throw new Error(`Submission failed (HTTP ${response.status}): ${detail}`);
    }

    const data = (await response.json()) as Partial<SubmitsResponse> & {
      confirmation_number?: string;
    };
    const submissionId = data.submission_id ?? data.confirmation_number;

    return {
      submission_id:
        typeof submissionId === 'string' && submissionId.trim()
          ? submissionId.trim()
          : generateLocalSubmissionId(),
      form_id: data.form_id ?? `${payload.submit_type}_${payload.submit_subtype}`,
      status: data.status ?? 'PENDING',
      created_at: data.created_at ?? new Date().toISOString(),
    };
  }

  // Local standalone mode without backend URL
  console.info('[NBC Product Picker] Backend submission payload:', payload);
  if (simulatedDelayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, simulatedDelayMs));
  }

  return {
    submission_id: generateLocalSubmissionId(),
    form_id: `${payload.submit_type}_${payload.submit_subtype}`,
    status: 'PENDING',
    created_at: new Date().toISOString(),
  };
}
