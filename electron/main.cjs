const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const path = require('path');
const fs = require('fs/promises');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#090C0B',
    title: 'Flowgo',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'src', 'index.html'));

  // Minimal native menu preserving standard shortcuts without UI clutter
  const menuTemplate = [
    {
      label: 'File',
      submenu: [
        {
          label: 'New Flow',
          accelerator: 'CmdOrCtrl+N',
          click: () => mainWindow?.webContents.send('menu-action', 'new'),
        },
        {
          label: 'Open (.flow)...',
          accelerator: 'CmdOrCtrl+O',
          click: () => mainWindow?.webContents.send('menu-action', 'open'),
        },
        {
          label: 'Save (.flow)',
          accelerator: 'CmdOrCtrl+S',
          click: () => mainWindow?.webContents.send('menu-action', 'save'),
        },
        {
          label: 'Save As (.flow)...',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => mainWindow?.webContents.send('menu-action', 'save-as'),
        },
        { type: 'separator' },
        {
          label: 'Export PNG...',
          accelerator: 'CmdOrCtrl+E',
          click: () => mainWindow?.webContents.send('menu-action', 'export-png'),
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          click: () => mainWindow?.webContents.send('menu-action', 'undo'),
        },
        {
          label: 'Redo',
          accelerator: 'CmdOrCtrl+Y',
          click: () => mainWindow?.webContents.send('menu-action', 'redo'),
        },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Zoom to Fit',
          accelerator: 'CmdOrCtrl+0',
          click: () => mainWindow?.webContents.send('menu-action', 'zoom-fit'),
        },
        { role: 'toggleDevTools' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('flow:open-dialog', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Flowgo Project',
    filters: [
      { name: 'Flowgo Project (*.flow)', extensions: ['flow'] },
      { name: 'JSON Files (*.json)', extensions: ['json'] },
    ],
    properties: ['openFile'],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }
  const filePath = result.filePaths[0];
  const content = await fs.readFile(filePath, 'utf8');
  return { canceled: false, filePath, content };
});

ipcMain.handle('flow:save-dialog', async (_event, { content, defaultName, filePath }) => {
  let targetPath = filePath;
  if (!targetPath) {
    const safeName = (defaultName || 'untitled-flow')
      .replace(/[<>:"/\\|?*]+/g, '-')
      .replace(/\s+/g, '-')
      .toLowerCase();
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Flowgo Project',
      defaultPath: safeName.endsWith('.flow') ? safeName : `${safeName}.flow`,
      filters: [{ name: 'Flowgo Project (*.flow)', extensions: ['flow'] }],
    });
    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }
    targetPath = result.filePath;
  }
  await fs.writeFile(targetPath, content, 'utf8');
  return { canceled: false, filePath: targetPath };
});

ipcMain.handle('flow:export-png', async (_event, { dataUrl, defaultName }) => {
  const safeName = (defaultName || 'flowgo-diagram')
    .replace(/[<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, '-')
    .toLowerCase();
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Flowchart as PNG',
    defaultPath: safeName.endsWith('.png') ? safeName : `${safeName}.png`,
    filters: [{ name: 'PNG Image (*.png)', extensions: ['png'] }],
  });
  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }
  const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  await fs.writeFile(result.filePath, Buffer.from(base64, 'base64'));
  return { canceled: false, filePath: result.filePath };
});

ipcMain.handle('flow:export-zip', async (_event, { zipBytes, defaultName }) => {
  const safeName = (defaultName || 'flowgo-diagrams')
    .replace(/[<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, '-')
    .toLowerCase();
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Separate PNGs as ZIP',
    defaultPath: safeName.endsWith('.zip') ? safeName : `${safeName}-pngs.zip`,
    filters: [{ name: 'ZIP Archive (*.zip)', extensions: ['zip'] }],
  });
  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }
  await fs.writeFile(result.filePath, Buffer.from(zipBytes));
  return { canceled: false, filePath: result.filePath };
});

ipcMain.handle('flow:set-title', (_event, title) => {
  if (mainWindow) {
    mainWindow.setTitle(title ? `${title} — Flowgo` : 'Flowgo');
  }
});

app.whenReady().then(() => {
  createWindow();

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
