import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

// The single .env file lives at the repository root.
const envDir = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, 'VITE_');

  return {
    envDir,
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    plugins: [react(), tailwindcss()],
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'msal', test: /node_modules[\\/]@azure[\\/]/, priority: 30 },
              { name: 'fullcalendar', test: /node_modules[\\/]@fullcalendar[\\/]/, priority: 20 },
              { name: 'query', test: /node_modules[\\/]@tanstack[\\/]/, priority: 15 },
              {
                name: 'ui-vendor',
                test: /node_modules[\\/](@radix-ui|vaul|sonner|lucide-react|class-variance-authority|clsx|tailwind-merge)[\\/]/,
                priority: 14,
              },
              {
                name: 'date-vendor',
                test: /node_modules[\\/](date-fns|@date-fns|temporal-polyfill)[\\/]/,
                priority: 13,
              },
              {
                name: 'react-vendor',
                test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/,
                priority: 10,
              },
            ],
          },
        },
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: env.VITE_DEV_API_PROXY_TARGET || 'http://localhost:4000',
          changeOrigin: true,
        },
      },
    },
  };
});
