// Шифрование секретов MCP через safeStorage (ST-301): ключи ОС (DPAPI на Windows).
// Вне Electron (спайки, tsx) — открытый fallback с явным маркером.
import { createRequire } from 'node:module';

const PLAIN_PREFIX = Buffer.from('plain:', 'utf-8');

interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

function loadSafeStorage(): SafeStorageLike | null {
  try {
    const req = createRequire(import.meta.url);
    const electron = req('electron') as { safeStorage?: SafeStorageLike };
    return electron.safeStorage ?? null;
  } catch {
    return null;
  }
}

const safeStorage = loadSafeStorage();

export function encryptSecret(plain: string): Buffer {
  if (safeStorage?.isEncryptionAvailable()) {
    return safeStorage.encryptString(plain);
  }
  return Buffer.concat([PLAIN_PREFIX, Buffer.from(plain, 'utf-8')]);
}

export function decryptSecret(encrypted: Buffer): string {
  if (encrypted.subarray(0, PLAIN_PREFIX.length).equals(PLAIN_PREFIX)) {
    return encrypted.subarray(PLAIN_PREFIX.length).toString('utf-8');
  }
  return safeStorage?.decryptString(encrypted) ?? '';
}
