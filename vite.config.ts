import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'react-vendor',
                test: /node_modules[\\/](react|react-dom|react-router-dom|react-router)[\\/]/,
              },
              {
                name: 'query-http',
                test: /node_modules[\\/](@tanstack[\\/]react-query|@tanstack[\\/]query-core|axios)[\\/]/,
              },
              {
                name: 'forms-zod',
                test: /node_modules[\\/](react-hook-form|@hookform[\\/]resolvers|zod)[\\/]/,
              },
              {
                name: 'charts',
                test: /node_modules[\\/](recharts|redux|es-toolkit|d3-.*|victory-vendor|react-is)[\\/]/,
              },
              {
                name: 'icons',
                test: /node_modules[\\/]lucide-react[\\/]/,
              },
            ],
          },
        },
      },
    },
    server: {
      port: 3000,
      proxy: {
        '/api': {
          target: 'http://localhost:8000',
          changeOrigin: true,
          secure: false,
        },
      },
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
