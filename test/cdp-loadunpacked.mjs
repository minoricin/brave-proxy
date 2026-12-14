import { spawn, execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const bravePath = "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe";
const extPath = process.argv[2];
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "loadunpacked-test-"));
const child = spawn(bravePath, [
  "--headless=new",
  "--disable-gpu",
  "--no-first-run",
  "--no-default-browser-check",
  "--remote-debugging-port=0",
  "--enable-unsafe-extension-debugging",
  `--user-data-dir=${profileDir}`,
  "about:blank"
], { stdio: "ignore", windowsHide: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const pending = new Map();
    let nextId = 0;
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      const entry = message.id && pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
      else entry.resolve(message.result);
    };
    socket.onerror = () => reject(new Error("CDP connect failed"));
    socket.onopen = () => resolve({
      send(method, params = {}, sessionId) {
        const id = ++nextId;
        const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
        return new Promise((res, rej) => {
          pending.set(id, { resolve: res, reject: rej });
          socket.send(JSON.stringify(payload));
        });
      },
      close: () => socket.close()
    });
  });
}

let browser;
try {
  const portFile = path.join(profileDir, "DevToolsActivePort");
  for (let i = 0; i < 60 && !fs.existsSync(portFile); i++) await sleep(250);
  const lines = fs.readFileSync(portFile, "utf8").trim().split("\n");
  browser = await connect(`ws://127.0.0.1:${lines[0]}${lines[1]}`);

  const result = await browser.send("Extensions.loadUnpacked", { path: extPath });
  console.log("loadUnpacked result:", JSON.stringify(result));

  await sleep(1500);
  const { targetInfos } = await browser.send("Target.getTargets");
  const worker = targetInfos.find((t) => t.type === "service_worker" && t.url.startsWith("chrome-extension://"));
  console.log("worker:", worker ? worker.url : "none");

  const prefsFile = path.join(profileDir, "Default", "Preferences");
  const prefs = JSON.parse(fs.readFileSync(prefsFile, "utf8"));
  for (const [id, v] of Object.entries(prefs?.extensions?.settings || {})) {
    if (v.manifest?.name === "Brave Proxy") {
      console.log("prefs entry:", JSON.stringify({ id, location: v.location, state: v.state, disable_reasons: v.disable_reasons, path: v.path }));
    }
  }
} catch (error) {
  console.error("FAILED:", error.message);
  process.exitCode = 1;
} finally {
  browser?.close();
  await new Promise((resolve) => execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], () => resolve()));
  await sleep(800);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { console.warn("temp dir left:", profileDir); }
}
