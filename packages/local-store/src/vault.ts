import Dexie, { type Table } from "dexie";
import {
  DEFAULT_PBKDF2_ITERATIONS,
  type EncryptedPayload,
  base64ToBytes,
  bytesToBase64,
  decryptJson,
  deriveKey,
  encryptJson,
  randomSalt,
} from "./crypto";

export interface VaultMeta {
  id: "meta";
  salt: string;
  iterations: number;
  verifier: EncryptedPayload;
  createdAt: string;
  updatedAt: string;
}

export interface VaultRecord {
  id: string;
  payload: EncryptedPayload;
  updatedAt: string;
}

export interface VaultRecordView<T> {
  id: string;
  value: T;
  updatedAt: string;
}

export interface VaultBackup {
  version: 1;
  exportedAt: string;
  meta: VaultMeta;
  records: VaultRecord[];
}

export type VaultErrorCode =
  | "VAULT_MISSING"
  | "VAULT_EXISTS"
  | "INVALID_PASSPHRASE"
  | "WEAK_PASSPHRASE"
  | "LOCKED"
  | "INVALID_BACKUP";

export class VaultError extends Error {
  constructor(
    public readonly code: VaultErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "VaultError";
  }
}

class VaultDatabase extends Dexie {
  meta!: Table<VaultMeta, string>;
  records!: Table<VaultRecord, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      meta: "id",
      records: "id, updatedAt",
    });
  }
}

const VERIFIER_AAD = "fitproof:verifier";
const VERIFIER_VALUE = { check: "fitproof", version: 1 } as const;
const MIN_PASSPHRASE_LENGTH = 8;

function recordAad(id: string): string {
  return `record:${id}`;
}

export class EncryptedVault {
  private readonly db: VaultDatabase;
  private key: CryptoKey | null = null;

  constructor(dbName = "fitproof-vault") {
    this.db = new VaultDatabase(dbName);
  }

  get isUnlocked(): boolean {
    return this.key !== null;
  }

  async exists(): Promise<boolean> {
    const meta = await this.db.meta.get("meta");
    return Boolean(meta);
  }

  async create(passphrase: string, iterations = DEFAULT_PBKDF2_ITERATIONS): Promise<void> {
    if (await this.exists()) {
      throw new VaultError("VAULT_EXISTS", "A vault already exists for this database.");
    }
    if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
      throw new VaultError(
        "WEAK_PASSPHRASE",
        `Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`,
      );
    }
    const salt = randomSalt();
    const key = await deriveKey(passphrase, salt, iterations);
    const verifier = await encryptJson(key, VERIFIER_VALUE, VERIFIER_AAD);
    const now = new Date().toISOString();
    await this.db.meta.put({
      id: "meta",
      salt: bytesToBase64(salt),
      iterations,
      verifier,
      createdAt: now,
      updatedAt: now,
    });
    this.key = key;
  }

  async unlock(passphrase: string): Promise<void> {
    const meta = await this.db.meta.get("meta");
    if (!meta) {
      throw new VaultError("VAULT_MISSING", "No vault exists for this database.");
    }
    const key = await deriveKey(passphrase, base64ToBytes(meta.salt), meta.iterations);
    try {
      await decryptJson(key, meta.verifier, VERIFIER_AAD);
    } catch (error) {
      throw new VaultError("INVALID_PASSPHRASE", "Incorrect passphrase.", { cause: error });
    }
    this.key = key;
  }

  lock(): void {
    this.key = null;
  }

  private requireKey(): CryptoKey {
    if (!this.key) {
      throw new VaultError("LOCKED", "Vault is locked.");
    }
    return this.key;
  }

  async put<T>(id: string, value: T): Promise<void> {
    const key = this.requireKey();
    const payload = await encryptJson(key, value, recordAad(id));
    await this.db.records.put({
      id,
      payload,
      updatedAt: new Date().toISOString(),
    });
  }

  async get<T>(id: string): Promise<T | null> {
    const key = this.requireKey();
    const record = await this.db.records.get(id);
    if (!record) return null;
    return decryptJson<T>(key, record.payload, recordAad(id));
  }

  async list<T>(): Promise<Array<VaultRecordView<T>>> {
    const key = this.requireKey();
    const records = await this.db.records.toArray();
    return Promise.all(
      records.map(async (record) => ({
        id: record.id,
        value: await decryptJson<T>(key, record.payload, recordAad(record.id)),
        updatedAt: record.updatedAt,
      })),
    );
  }

  async listByPrefix<T>(prefix: string): Promise<Array<VaultRecordView<T>>> {
    const records = await this.list<T>();
    return records.filter((record) => record.id.startsWith(prefix));
  }

  async delete(id: string): Promise<void> {
    this.requireKey();
    await this.db.records.delete(id);
  }

  async clear(): Promise<void> {
    this.lock();
    await this.db.transaction("rw", this.db.meta, this.db.records, async () => {
      await this.db.meta.clear();
      await this.db.records.clear();
    });
  }

  async changePassphrase(currentPassphrase: string, nextPassphrase: string): Promise<void> {
    if (nextPassphrase.length < MIN_PASSPHRASE_LENGTH) {
      throw new VaultError(
        "WEAK_PASSPHRASE",
        `Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`,
      );
    }
    const meta = await this.db.meta.get("meta");
    if (!meta) {
      throw new VaultError("VAULT_MISSING", "No vault exists for this database.");
    }
    const currentKey = await deriveKey(
      currentPassphrase,
      base64ToBytes(meta.salt),
      meta.iterations,
    );
    try {
      await decryptJson(currentKey, meta.verifier, VERIFIER_AAD);
    } catch (error) {
      throw new VaultError("INVALID_PASSPHRASE", "Incorrect passphrase.", { cause: error });
    }

    const records = await this.db.records.toArray();
    const decrypted = await Promise.all(
      records.map(async (record) => ({
        id: record.id,
        value: await decryptJson<unknown>(currentKey, record.payload, recordAad(record.id)),
      })),
    );

    const salt = randomSalt();
    const nextKey = await deriveKey(nextPassphrase, salt, meta.iterations);
    const verifier = await encryptJson(nextKey, VERIFIER_VALUE, VERIFIER_AAD);
    const now = new Date().toISOString();
    const reEncrypted = await Promise.all(
      decrypted.map(async (record) => ({
        id: record.id,
        payload: await encryptJson(nextKey, record.value, recordAad(record.id)),
        updatedAt: now,
      })),
    );

    await this.db.transaction("rw", this.db.meta, this.db.records, async () => {
      await this.db.meta.put({
        ...meta,
        salt: bytesToBase64(salt),
        verifier,
        updatedAt: now,
      });
      await this.db.records.clear();
      if (reEncrypted.length > 0) {
        await this.db.records.bulkPut(reEncrypted);
      }
    });

    this.key = nextKey;
  }

  async exportBackup(): Promise<VaultBackup> {
    const meta = await this.db.meta.get("meta");
    if (!meta) {
      throw new VaultError("VAULT_MISSING", "No vault exists for this database.");
    }
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      meta,
      records: await this.db.records.toArray(),
    };
  }

  async importBackup(passphrase: string, backup: VaultBackup): Promise<void> {
    if (backup.version !== 1 || backup.meta?.id !== "meta" || !Array.isArray(backup.records)) {
      throw new VaultError("INVALID_BACKUP", "Backup format is invalid.");
    }
    const key = await deriveKey(
      passphrase,
      base64ToBytes(backup.meta.salt),
      backup.meta.iterations,
    );
    try {
      await decryptJson(key, backup.meta.verifier, VERIFIER_AAD);
    } catch (error) {
      throw new VaultError("INVALID_PASSPHRASE", "Incorrect passphrase.", { cause: error });
    }

    await this.db.transaction("rw", this.db.meta, this.db.records, async () => {
      await this.db.meta.clear();
      await this.db.records.clear();
      await this.db.meta.put(backup.meta);
      if (backup.records.length > 0) {
        await this.db.records.bulkPut(backup.records);
      }
    });
    this.key = key;
  }
}
