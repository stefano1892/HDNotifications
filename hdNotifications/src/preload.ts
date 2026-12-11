// See the Electron documentation for details on how to use preload scripts:
// https://www.electronjs.org/docs/latest/tutorial/process-model#preload-scripts
import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { HdApi, PollState } from './types';

const api: HdApi = {
  getMyself: () => ipcRenderer.invoke('jira:getMyself'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  getPollState: () => ipcRenderer.invoke('poll:getState'),
  pollNow: () => ipcRenderer.invoke('poll:now'),
  markRead: (issueKey) => ipcRenderer.invoke('poll:markRead', issueKey),
  openInJira: (issueKey) => ipcRenderer.invoke('jira:openIssue', issueKey),
  setBadge: (count, image) => ipcRenderer.send('app:setBadge', count, image),
  onPollState: (callback) => {
    const listener = (_e: IpcRendererEvent, state: PollState) =>
      callback(state);
    ipcRenderer.on('poll:state', listener);
    return () => ipcRenderer.removeListener('poll:state', listener);
  },
  onSelectIssue: (callback) => {
    const listener = (_e: IpcRendererEvent, key: string) => callback(key);
    ipcRenderer.on('poll:select', listener);
    return () => ipcRenderer.removeListener('poll:select', listener);
  },
  getCredentials: () => ipcRenderer.invoke('credentials:get'),
  saveCredentials: (input) => ipcRenderer.invoke('credentials:save', input),
  onShowBackoffice: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('app:showBackoffice', listener);
    return () => ipcRenderer.removeListener('app:showBackoffice', listener);
  },
};

contextBridge.exposeInMainWorld('api', api);
