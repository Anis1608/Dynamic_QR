module.exports = {
  apps: [
    {
      name: "dynamic-qr",
      script: "./server.js",
      cwd: __dirname,
      instances: 1,        // IMPORTANT: Keep 1 (fork mode) so links.json & rotate index stay in sync
      exec_mode: "fork",
      autorestart: true,
      watch: false,        // IMPORTANT: Don't watch links.json or server restarts on every scan
      max_memory_restart: "200M",
      env: {
        NODE_ENV: "production",
        HOST: "127.0.0.1", // Behind Nginx; change to "0.0.0.0" only if accessing IP:3000 directly
        PORT: 3000,
        ADMIN_KEY: "CHANGE_THIS_STRONG_SECRET_KEY"
      }
    }
  ]
};
