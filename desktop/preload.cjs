const { contextBridge, ipcRenderer } = require('electron');

const methods = ['chooseFolder', 'load', 'pickImages', 'addImage', 'readImage', 'save',
  'exportBackup', 'restoreBackup', 'aiStatus', 'setApiKey', 'editImage', 'pasteImage',
  'exportPng', 'savePreferences', 'deleteRecord', 'openProductLink', 'createFittingModel', 'generateFitting', 'reviseFitting', 'splitHair'];
contextBridge.exposeInMainWorld('outfitDesigner', Object.fromEntries(
  methods.map(method => [method, (...args) => ipcRenderer.invoke('outfit:' + method, ...args)])
));
