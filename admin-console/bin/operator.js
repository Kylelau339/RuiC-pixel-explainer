#!/usr/bin/env node
// Manage operator accounts from the server shell.
//   node bin/operator.js list
//   node bin/operator.js create <username> [owner|operator|viewer]
//   node bin/operator.js reset <username>
//   node bin/operator.js export
//   node bin/operator.js backup
// The password is read from CD_ADMIN_NEW_PASSWORD or the first line of stdin.
import readline from "node:readline";
import { createAuth } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { openStore } from "../src/store.js";

const [cmd, username, role = "owner"] = process.argv.slice(2);
const cfg = loadConfig();
const store = openStore(cfg.dataDir);
const auth = createAuth(store, cfg);

async function readPassword() {
  if (process.env.CD_ADMIN_NEW_PASSWORD) return process.env.CD_ADMIN_NEW_PASSWORD;
  if (process.stdin.isTTY) {
    process.stderr.write("Password: ");
    return new Promise((resolve, reject) => {
      let buf = "";
      const stdin = process.stdin;
      stdin.setRawMode(true);
      stdin.setEncoding("utf8");
      stdin.resume();
      const finish = (err) => {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.off("data", onData);
        process.stderr.write("\n");
        if (err) reject(err); else resolve(buf);
      };
      const onData = (chunk) => {
        for (const ch of chunk) {
          if (ch === "\r" || ch === "\n") return finish();
          if (ch === "\u0003" || ch === "\u0004") return finish(new Error("cancelled"));
          if (ch === "\u007f" || ch === "\b") buf = buf.slice(0, -1);
          else buf += ch;
        }
      };
      stdin.on("data", onData);
    });
  }
  const rl = readline.createInterface({ input: process.stdin });
  for await (const line of rl) {
    rl.close();
    return line;
  }
  return "";
}

try {
  if (cmd === "list") {
    console.table(auth.listOperators().map(({ id, username, role, disabled, totp }) => ({ id, username, role, disabled, totp })));
  } else if (cmd === "create" && username) {
    const op = await auth.createOperator({ username, role, password: await readPassword() });
    store.audit({ operator: "cli", action: "operator.create", target: op.username, detail: { role } });
    console.log(`created ${op.username} (${op.role})`);
  } else if (cmd === "reset" && username) {
    const op = auth.listOperators().find((o) => o.username.toLowerCase() === username.toLowerCase());
    if (!op) throw new Error("operator not found");
    await auth.updateOperator(op.id, { password: await readPassword(), resetTotp: true, disabled: false }, 0);
    store.audit({ operator: "cli", action: "operator.reset", target: op.username });
    console.log(`reset ${op.username}`);
  } else if (cmd === "export") {
    console.log(JSON.stringify({ exportedAt: new Date().toISOString(), docs: store.exportDocs() }, null, 2));
  } else if (cmd === "backup") {
    console.log(store.backup({ manual: true }));
  } else {
    console.error("usage: operator.js list | create <username> [role] | reset <username> | export | backup");
    process.exitCode = 2;
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  store.close();
}
