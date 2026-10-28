// PM2 process file. Build first (`npm run build`), then:
//   pm2 start ecosystem.config.cjs --env production
//   pm2 save
// Settings (DATABASE_URL, Entra ID, SMTP, ...) come from the repo-root `.env`,
// which the API loads itself. The web app is a static bundle (apps/web/dist)
// to be served by a reverse proxy that also forwards /api to the API.
module.exports = {
  apps: [
    {
      name: 'rx-shift-api',
      cwd: './apps/api',
      script: 'dist/server.js',
      node_args: '--enable-source-maps',
      // Single instance: node-cron jobs (reminders, swap expiry) would
      // otherwise run once per process. To scale out, use exec_mode
      // 'cluster' with instances > 1 and set CRON_ENABLED=false on all but one.
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '512M',
      min_uptime: '10s',
      max_restarts: 10,
      restart_delay: 3000,
      kill_timeout: 10000, // let the server close and Prisma disconnect on SIGTERM
      time: true,
      merge_logs: true,
      out_file: './logs/api-out.log',
      error_file: './logs/api-error.log',
      env: {
        NODE_ENV: 'development',
      },
      env_production: {
        NODE_ENV: 'production',
      },
    },
  ],
};
