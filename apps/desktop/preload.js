'use strict';
// Seule information exposée à la page : on est dans l'application Windows.
const { contextBridge } = require('electron');
contextBridge.exposeInMainWorld('lpDesktop', { platform: 'windows' });
