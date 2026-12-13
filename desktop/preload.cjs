const { contextBridge, ipcRenderer } = require('electron');

const methods = ['chooseFolder', 'load', 'pickImages', 'addImage', 'readImage', 'save',
  'exportBackup', 'restoreBackup', 'aiStatus', 'setApiKey', 'editImage', 'pasteImage',
  'exportPng', 'exportFitting', 'savePreferences', 'deleteRecord', 'deleteImageVersion', 'openProductLink',
  'createFittingModel', 'createFittingBackground', 'generateFitting', 'reviseFitting', 'splitHair'];
contextBridge.exposeInMainWorld('outfitDesigner', {
  ...Object.fromEntries(methods.map(method => [method, (...args) => ipcRenderer.invoke('outfit:' + method, ...args)])),
  onSaveAll(callback) {
    const listener = () => callback();
    ipcRenderer.on('outfit:save-all', listener);
    return () => ipcRenderer.removeListener('outfit:save-all', listener);
  }
});
