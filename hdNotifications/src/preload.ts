// See the Electron documentation for details on how to use preload scripts:
// https://www.electronjs.org/docs/latest/tutorial/process-model#preload-scripts
import { contextBridge, ipcRenderer } from 'electron';
import type { HdApi } from './types';

const api: HdApi = {
  getMyself: () => ipcRenderer.invoke('jira:getMyself'),
};

contextBridge.exposeInMainWorld('api', api);
