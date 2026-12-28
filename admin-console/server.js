import { createApp } from "./src/app.js";
import { loadConfig } from "./src/config.js";

const cfg = loadConfig();
const app = createApp(cfg);

app.server.listen(cfg.port, cfg.host, () => {
  console.log(JSON.stringify({ msg: "admin-console listening", host: cfg.host, port: cfg.port, writes: cfg.writes, operators: app.auth.hasOperators() }));
  app.startJobs();
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    app.close();
    process.exit(0);
  });
}
