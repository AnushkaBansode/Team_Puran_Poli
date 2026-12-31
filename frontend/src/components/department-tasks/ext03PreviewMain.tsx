import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../index.css';
import { LanguageProvider } from '../../context/LanguageContext';
import { ThemeProvider } from '../../context/ThemeContext';
import { Extension03PreviewHarness } from './Extension03PreviewHarness';
import { isExtension03PreviewAllowed } from './departmentTaskPreviewFixtures';

const rootEl = document.getElementById('root');
if (rootEl && isExtension03PreviewAllowed()) {
  createRoot(rootEl).render(
    <StrictMode>
      <ThemeProvider>
        <LanguageProvider>
          <Extension03PreviewHarness />
        </LanguageProvider>
      </ThemeProvider>
    </StrictMode>
  );
}
