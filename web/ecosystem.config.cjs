// Restart policy (launch ops): PM2 used to give up after 10 unstable
// restarts and leave the process down. Now each app restarts with
// exponential backoff (100 ms doubling to ~15 s, reset after 30 s of stable
// uptime) and max_restarts is set high enough that PM2 never stops trying;
// an external uptime monitor pages a human instead (see
// docs/runbooks/uptime-monitoring.md). exp_backoff_restart_delay replaces
// the old fixed 5 s restart_delay.
const NEVER_GIVE_UP = 1_000_000;

module.exports = {
  apps: [
    {
      name: 'codebase-backend',
      cwd: './backend',
      script: 'server.js',
      env: {
        NODE_ENV: 'production'
      },
      watch: false,
      instances: 1,
      autorestart: true,
      max_restarts: NEVER_GIVE_UP,
      exp_backoff_restart_delay: 100,
      // A leak should cost one restart, not the host: the box also runs
      // Convex, Redis and up to 5 build + 8 preview containers at 2 GB each.
      max_memory_restart: '3G',
      // server.js gives in-flight work 10 s to shut down before forcing exit;
      // PM2's default 1.6 s SIGKILL would cut that short.
      kill_timeout: 15000
    },
    {
      name: 'codebase-frontend',
      cwd: './',
      script: 'node_modules/next/dist/bin/next',
      args: 'start --hostname 0.0.0.0 -p 3002',
      env: {
        BACKEND_HTTP_BASE: 'http://127.0.0.1:3001',
        NODE_ENV: 'production',
        PORT: 3002
      },
      watch: false,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: NEVER_GIVE_UP,
      exp_backoff_restart_delay: 100
    }
  ]
};
