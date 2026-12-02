/**
 * Entry point of the renderer process (the UI inside the window).
 * Vite loads it from index.html and mounts the React app into <div id="root">.
 *
 * Node.js integration is disabled here: to access native features,
 * expose functions from preload.ts via contextBridge.
 * https://electronjs.org/docs/tutorial/process-model
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
