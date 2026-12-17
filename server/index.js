// Starts the attendance server: `npm start` (or `node server/index.js`) after `npm run build`.
// Settings come from the environment and from the .env file next to package.json (the environment wins).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, readEnvFile } from "./config.js";
import { createServer } from "./app.js";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let config;
try {
    config = loadConfig({ ...readEnvFile(path.join(appRoot, ".env")), ...process.env });
} catch (err) {
    console.error(`[server] cannot start: ${err.message}`);
    process.exit(1);
}

const server = createServer(config);
server.listen(config.port, config.host, () => {
    console.log(`[server] attendance app on http://${config.host}:${config.port} (Directus ${config.directusUrl}, ERP_SERVER ${config.erpServerUrl})`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => server.close(() => process.exit(0)));
}
