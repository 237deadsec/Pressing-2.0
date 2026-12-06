'use strict';
/* ══════════════════════════════════════════════════════════════════
   Light Pressing — application Windows (caisse / gestion).

   L'application n'embarque PAS le code de la caisse : elle ouvre
   l'application en ligne (Vercel + Supabase), comme un navigateur dédié.
   Conséquences :
   • chaque mise à jour de l'app web arrive aussitôt (mécanisme habituel
     /api/version + service worker, y compris le mode hors ligne) ;
   • l'enveloppe elle-même (ce fichier) se met à jour via GitHub Releases
     (electron-updater) : téléchargement en arrière-plan, puis proposition
     de redémarrer.
   ══════════════════════════════════════════════════════════════════ */
const { app, BrowserWindow, shell, dialog, Menu, session } = require('electron');
const path = require('path');
const { autoUpdater } = require('electron-updater');

const APP_URL = process.env.LP_URL || 'https://pressing-light.vercel.app/';
const ORIGIN = new URL(APP_URL).origin;
const UPDATE_EVERY_MS = 6 * 60 * 60 * 1000;

let win = null;

function isInternal(url) {
  try { return new URL(url).origin === ORIGIN; } catch { return false; }
}

// Liens externes (WhatsApp, téléphone, e-mail, sites tiers) : navigateur / appli du système.
function openOutside(url) {
  if (/^(https?|mailto|tel|whatsapp):/i.test(url)) shell.openExternal(url);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1366, height: 820, minWidth: 900, minHeight: 600,
    show: false,
    title: 'Light Pressing',
    icon: path.join(__dirname, 'build', 'icon.png'),
    backgroundColor: '#eef1f7',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });

  const wc = win.webContents;
  // Signale l'application Windows au serveur (statistiques / affichage), sans changer le reste.
  wc.setUserAgent(`${wc.getUserAgent()} LightPressingDesktop/${app.getVersion()}`);


  // Aucun accès Internet ET l'application jamais ouverte sur ce PC : page d'attente locale.
  // (Une fois ouverte une première fois, le service worker de l'app prend le relais hors ligne.)
  wc.on('did-fail-load', (_ev, code, _desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* annulé */) return;
    win.loadFile(path.join(__dirname, 'offline.html'), { query: { url: url || APP_URL } });
  });

  wc.on('before-input-event', (ev, input) => {
    if (input.type !== 'keyDown') return;
    const k = input.key;
    if (k === 'F5' || (input.control && k.toLowerCase() === 'r')) { ev.preventDefault(); wc.reload(); }
    else if (k === 'F11') { ev.preventDefault(); win.setFullScreen(!win.isFullScreen()); }
    else if (input.control && input.shift && k.toLowerCase() === 'i') { ev.preventDefault(); wc.toggleDevTools(); }
    else if (input.alt && k === 'ArrowLeft' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
  });

  win.loadURL(APP_URL);
  win.on('closed', () => { win = null; });
}

/* ── Mises à jour de l'application Windows ───────────────────────── */
function setupUpdates() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', (e) => console.error('[maj]', e && e.message));
  autoUpdater.on('update-downloaded', async (info) => {
    const { response } = await dialog.showMessageBox(win, {
      type: 'info',
      buttons: ['Redémarrer maintenant', 'Plus tard'],
      defaultId: 0, cancelId: 1,
      title: 'Mise à jour Light Pressing',
      message: `La version ${info.version} de l'application est prête.`,
      detail: "Redémarrez pour l'installer (sinon elle s'installera à la prochaine fermeture). Terminez d'abord la commande en cours.",
    });
    if (response === 0) autoUpdater.quitAndInstall();
  });
  const check = () => autoUpdater.checkForUpdates().catch((e) => console.error('[maj]', e && e.message));
  check();
  setInterval(check, UPDATE_EVERY_MS);
}

// Toutes les fenêtres (principale et fenêtres d'impression) : seule l'app du pressing
// s'affiche ici ; tout autre lien part dans le navigateur ou l'appli du système.
app.on('web-contents-created', (_ev, wc) => {
  wc.setWindowOpenHandler(({ url }) => {
    // about:blank = fenêtre d'impression ouverte par l'app (rapports, récapitulatifs).
    if (url === 'about:blank' || url === '' || isInternal(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: path.join(__dirname, 'build', 'icon.png') } };
    }
    openOutside(url);
    return { action: 'deny' };
  });
  const guard = (ev, url) => { if (!isInternal(url)) { ev.preventDefault(); openOutside(url); } };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);
  wc.on('will-attach-webview', (ev) => ev.preventDefault());
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    // L'app web ne demande que les notifications ; tout le reste est refusé.
    session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => {
      cb(perm === 'notifications' || perm === 'clipboard-sanitized-write');
    });
    createWindow();
    setupUpdates();
  });
  app.on('window-all-closed', () => app.quit());
}
