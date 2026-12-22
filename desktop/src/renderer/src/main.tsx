import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CommandBar } from './screens/CommandBar';
import './style.css';

const view = location.hash.slice(1);
createRoot(document.getElementById('root')!).render(
  <StrictMode>{view === 'bar' ? <CommandBar /> : <App />}</StrictMode>,
);
