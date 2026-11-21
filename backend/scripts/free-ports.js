const { execSync } = require("child_process");

const PORTS = [4001, 4002, 4003, 4004, 4005, 4006, 4007];

for (const port of PORTS) {
  try {
    if (process.platform === "win32") {
      const out = execSync(`netstat -ano | findstr LISTENING | findstr :${port}`, {
        encoding: "utf8",
        timeout: 2000,
      });
      const pids = new Set(
        out
          .split(/\r?\n/)
          .map((line) => line.trim().split(/\s+/).pop())
          .filter((pid) => pid && /^\d+$/.test(pid) && pid !== "0")
      );
      for (const pid of pids) {
        try {
          execSync(`taskkill /PID ${pid} /F`, { stdio: "ignore", timeout: 2000 });
        } catch (_e) {}
      }
    } else {
      const pids = execSync(`lsof -n -P -tiTCP:${port} -sTCP:LISTEN`, {
        encoding: "utf8",
        timeout: 2000,
      })
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      for (const pid of pids) {
        if (Number(pid) === process.pid) continue;
        try {
          process.kill(Number(pid), "SIGKILL");
        } catch (_e) {}
      }
    }
  } catch (_e) {
    // Port is already free
  }
}
