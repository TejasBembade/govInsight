import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { createConfig } from "./config.js";

const config = createConfig();
const ports = {
  BACKEND_PORT: config.port,
  FRONTEND_PORT: Number(process.env.FRONTEND_PORT || 5173),
};

async function checkPort(label, port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`${label} must be an integer from 1024 to 65535.`);
  }
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", (error) =>
      reject(
        new Error(
          error.code === "EADDRINUSE"
            ? `Port ${port} is occupied. Stop its process or change ${label} in .env.`
            : `Cannot open local port ${port}: ${error.code}.`,
        ),
      ),
    );
    probe.listen(port, "127.0.0.1", () => probe.close(resolve));
  });
}

try {
  if (ports.BACKEND_PORT === ports.FRONTEND_PORT)
    throw new Error("Backend and frontend must use different ports.");
  for (const [label, port] of Object.entries(ports))
    await checkPort(label, port);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children)
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGTERM");
  const timeout = setTimeout(() => {
    for (const child of children)
      if (child.exitCode === null && child.signalCode === null)
        child.kill("SIGKILL");
  }, 4000);
  timeout.unref();
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop(0));

const env = {
  ...process.env,
  ...Object.fromEntries(
    Object.entries(ports).map(([key, value]) => [key, String(value)]),
  ),
};
for (const [name, entry, cwd, args] of [
  ["API", "backend/src/server.js", config.root, []],
  [
    "Frontend",
    "node_modules/vite/bin/vite.js",
    path.join(config.root, "frontend"),
    [
      "--host",
      "127.0.0.1",
      "--port",
      String(ports.FRONTEND_PORT),
      "--strictPort",
    ],
  ],
]) {
  const child = spawn(process.execPath, [entry, ...args], {
    cwd,
    env,
    stdio: "inherit",
  });
  children.push(child);
  child.on("error", (error) => {
    console.error(`${name} failed to start: ${error.message}`);
    stop(1);
  });
  child.on("exit", (code, signal) => {
    if (!stopping) {
      console.error(`${name} stopped (${signal || code}).`);
      stop(1);
    }
  });
}
console.log(
  `GovInsight: http://localhost:${ports.FRONTEND_PORT} | API: http://127.0.0.1:${ports.BACKEND_PORT}/api/health`,
);
console.log(
  "Press Ctrl+C to stop both services. Built-in examples are synthetic.",
);
