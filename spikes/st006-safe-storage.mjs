// ST-006 spike: защищённое хранение ключей через Electron safeStorage (Windows DPAPI).
// Запуск: npx electron spikes/st006-safe-storage.mjs
import { app, safeStorage } from 'electron';

app.whenReady().then(() => {
  const available = safeStorage.isEncryptionAvailable();
  console.log('encryption available:', available);
  if (available) {
    const secret = 'sk-test-key-12345';
    const encrypted = safeStorage.encryptString(secret);
    const decrypted = safeStorage.decryptString(encrypted);
    console.log('roundtrip ok:', decrypted === secret, '| encrypted length:', encrypted.length);
    app.exit(decrypted === secret ? 0 : 1);
  } else {
    console.log('SAFE STORAGE SPIKE: шифрование недоступно, нужен fallback');
    app.exit(1);
  }
});
