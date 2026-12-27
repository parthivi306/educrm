import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Two separate apps from one codebase. The student page never downloads staff code.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    target: 'es2023',
    // Fonts stay as files, so the content policy needs no data: exception for them.
    assetsInlineLimit: 0,
    rolldownOptions: { input: { staff: 'staff.html', student: 'student.html' } },
  },
});
