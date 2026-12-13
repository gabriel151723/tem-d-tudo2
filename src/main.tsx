import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {initGoogleTagManager} from './utils/gtm.ts';

initGoogleTagManager(import.meta.env.VITE_GTM_ID);

createRoot(document.getElementById('root')!).render(<App />);
