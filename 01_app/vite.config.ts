import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The app imports the frozen schemas and the shared ReportSerializer from
// outside 01_app/ (02_orchestrator/...). `vite build` resolves those
// relative imports without restriction; the dev server needs fs.allow for
// the project root. No external URLs, fonts or CDNs are used anywhere.
export default defineConfig({
  plugins: [react()],
  server: {
    fs: {
      allow: ['..'],
    },
  },
});
