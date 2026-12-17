'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kidsCam', {
  getState: () => ipcRenderer.invoke('app:get-state'),
  saveCamera: (input) => ipcRenderer.invoke('camera:save', input),
  start: () => ipcRenderer.invoke('gateway:start'),
  stop: () => ipcRenderer.invoke('gateway:stop'),
  setAutoStart: (enabled) => ipcRenderer.invoke('gateway:set-auto-start', enabled),
  forget: () => ipcRenderer.invoke('camera:forget'),
  onStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('gateway:status', listener);
    return () => ipcRenderer.removeListener('gateway:status', listener);
  },
  onViewerUrl: (callback) => {
    const listener = (_event, url) => callback(url);
    ipcRenderer.on('gateway:viewer-url', listener);
    return () => ipcRenderer.removeListener('gateway:viewer-url', listener);
  }
});
