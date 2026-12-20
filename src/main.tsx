import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ownAddress } from './lib/appAddress';
import './styles/global.css';
// Sets data-theme on <html> before the first render, so there is no flash of the other theme.
import './theme/theme';

const address = ownAddress(import.meta.env.VITE_APP_URL, window.location);
if (address) {
  window.location.replace(address);
} else {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
