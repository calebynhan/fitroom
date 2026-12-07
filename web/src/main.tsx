import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { startAnalytics } from './analytics';
import { App } from './App';
import { RACK_ON } from './rack/flag';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

startAnalytics();

const RackApp = lazy(() => import('./rack/RackApp'));

createRoot(root).render(
  <StrictMode>
    {RACK_ON ? (
      <Suspense fallback={null}>
        <RackApp />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
