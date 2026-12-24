import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { join } from 'node:path';
import { statSync } from 'node:fs';
import { is } from '@electron-toolkit/utils';
import { openDatabase, Storage } from './modules/storage';
import { registerIpcHandlers } from './ipc';
import { createRequestManager } from './request-manager';
import { McpModule } from './modules/mcp';
import { PermissionModule } from './modules/permissions';
import { UsageModule } from './modules/usage';

let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0b0b10',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url);
    return { action: 'deny' };
  });

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    mainWindow.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }
}

app.whenReady().then(() => {
  const storage = new Storage(openDatabase(join(app.getPath('userData'), 'uac.db')));
  // Запросы, прерванные закрытием приложения в прошлый раз, помечаются явно (T204-04)
  const interrupted = storage.markInterruptedRequests();
  if (interrupted > 0) {
    console.log(`[boot] помечено прерванными: ${interrupted} сообщений`);
  }

  createWindow();

  mainWindow!.webContents.on('did-finish-load', () => {
    const mcp = new McpModule(storage);
    const permissions = new PermissionModule(storage);
    registerIpcHandlers(
      storage,
      createRequestManager(storage, mainWindow!.webContents, mcp, permissions),
      mcp,
      permissions,
      new UsageModule(storage)
    );
  });

  // Явный выбор рабочей папки проекта (агент запускается в ней)
  ipcMain.handle('dialog:pickWorkingDirectory', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Выберите рабочую папку проекта',
      properties: ['openDirectory', 'createDirectory']
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  // Выбор файлов-вложений для сообщения (T205-01)
  ipcMain.handle('dialog:pickFiles', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Прикрепить файлы',
      properties: ['openFile', 'multiSelections']
    });
    if (result.canceled) return [];
    return result.filePaths.map((p) => {
      let size = 0;
      try {
        size = statSync(p).size;
      } catch {
        // файл мог быть удалён между выбором и stat — покажем размер 0
      }
      return { path: p, name: p.split(/[\\/]/).pop() ?? p, size };
    });
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
