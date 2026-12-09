import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { CropMonitorApp } from './App';
import FieldMonitor from './FieldMonitor';
import { fieldEntry } from './fieldEntry';
import './style.css';

function MonitorEntry() {
  const [entry, setEntry] = useState(() => fieldEntry(location.href,
    window.self !== window.top || /\bminiProgram\b/i.test(navigator.userAgent)));
  useEffect(() => {
    const change = () => {
      // A web-view stays read-only when its fragment changes during the session.
      setEntry(previous => fieldEntry(location.href, previous.embedded));
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  return entry.demo ? <CropMonitorApp /> :
    <FieldMonitor key={entry.admin ? 'admin' : 'viewer'} admin={entry.admin} embedded={entry.embedded} initialView={entry.view} />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MonitorEntry />
  </React.StrictMode>,
);
