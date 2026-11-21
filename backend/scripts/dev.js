const { spawn } = require("child_process");

const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const children = [];
let stopping = false;

function stop(exitCode) {
  if (stopping) return;
  stopping = true;
  if (exitCode !== undefined) process.exitCode = exitCode;
  for (const child of children) {
    if (child.exitCode === null) child.kill();
  }
}

for (const script of ["dev:payment", "dev:seat", "dev:booking", "dev:catalog", "dev:notification"]) {
  const child = spawn(npmCommand, ["run", script], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  children.push(child);
  child.on("error", (error) => {
    console.error(`Failed to start ${script}: ${error.message}`);
    stop(1);
  });
  child.on("exit", (code, signal) => {
    if (stopping) return;
    if (signal || code !== 0) {
      console.error(`${script} exited unexpectedly.`);
      stop(code || 1);
    }
  });
}

process.once("SIGINT", () => stop(130));
process.once("SIGTERM", () => stop(143));
