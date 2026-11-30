import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ModelProvider } from './state/ModelProvider';
import './styles/global.css';

document.documentElement.dataset.theme = document.documentElement.dataset.theme ?? 'light';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ModelProvider>
      <App />
    </ModelProvider>
  </StrictMode>,
);
