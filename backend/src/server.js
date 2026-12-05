import { createApp } from "./app.js";
const app = createApp();
const port = app.locals.config.port;
const server = app.listen(port, "127.0.0.1", () =>
  console.log(`GovInsight API: http://127.0.0.1:${port} (Express + SQLite)`),
);
server.on("error", (error) => {
  console.error(
    error.code === "EADDRINUSE"
      ? `Port ${port} is occupied. Change BACKEND_PORT or stop the existing server.`
      : error.message,
  );
  process.exitCode = 1;
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () =>
    server.close(() => {
      app.locals.store.close();
      process.exit(0);
    }),
  );
