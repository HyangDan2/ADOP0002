import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { MlProvider } from './state/MlProvider';
import './styles/global.css';
import './styles/ml.css';
import './styles/workspace.css';

document.documentElement.dataset.theme = document.documentElement.dataset.theme ?? 'light';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MlProvider>
      <App />
    </MlProvider>
  </StrictMode>,
);
