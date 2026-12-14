export interface EncryptedPayload {
  v: 1;
  iv: string;
  data: string;
}

export class CryptoError extends Error {
  constructor(
    public readonly code: "CRYPTO_UNAVAILABLE" | "ENCRYPT_FAILED" | "DECRYPT_FAILED",
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "CryptoError";
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const DEFAULT_PBKDF2_ITERATIONS = 310_000;
export const SALT_BYTES = 16;
export const IV_BYTES = 12;

function getCrypto(): Crypto {
  if (!globalThis.crypto?.subtle) {
    throw new CryptoError("CRYPTO_UNAVAILABLE", "Web Crypto is not available in this environment.");
  }
  return globalThis.crypto;
}

export function randomSalt(): Uint8Array<ArrayBuffer> {
  return getCrypto().getRandomValues(new Uint8Array(SALT_BYTES));
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export async function deriveKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations = DEFAULT_PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  if (!passphrase) {
    throw new CryptoError("ENCRYPT_FAILED", "Passphrase must not be empty.");
  }
  const crypto = getCrypto();
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptJson<T>(
  key: CryptoKey,
  value: T,
  associatedData?: string,
): Promise<EncryptedPayload> {
  try {
    const crypto = getCrypto();
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const plaintext = encoder.encode(JSON.stringify(value));
    const ciphertext = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv,
        ...(associatedData ? { additionalData: encoder.encode(associatedData) } : {}),
      },
      key,
      plaintext,
    );
    return {
      v: 1,
      iv: bytesToBase64(iv),
      data: bytesToBase64(new Uint8Array(ciphertext)),
    };
  } catch (error) {
    throw new CryptoError("ENCRYPT_FAILED", "Failed to encrypt payload.", { cause: error });
  }
}

export async function decryptJson<T>(
  key: CryptoKey,
  payload: EncryptedPayload,
  associatedData?: string,
): Promise<T> {
  try {
    const crypto = getCrypto();
    const plaintext = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: base64ToBytes(payload.iv),
        ...(associatedData ? { additionalData: encoder.encode(associatedData) } : {}),
      },
      key,
      base64ToBytes(payload.data),
    );
    return JSON.parse(decoder.decode(plaintext)) as T;
  } catch (error) {
    throw new CryptoError("DECRYPT_FAILED", "Failed to decrypt payload.", { cause: error });
  }
}
