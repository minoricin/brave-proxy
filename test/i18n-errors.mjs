import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bravePath = "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const pending = new Map();
    let nextId = 0;
    socket.onmessage = (event) => {
      const m = JSON.parse(event.data);
      const e = m.id && pending.get(m.id);
      if (!e) return;
      pending.delete(m.id);
      m.error ? e.reject(new Error(JSON.stringify(m.error))) : e.resolve(m.result);
    };
    socket.onerror = () => reject(new Error("cdp fail"));
    socket.onopen = () => resolve({
      send(method, params = {}, sessionId) {
        const id = ++nextId;
        const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
        return new Promise((res, rej) => { pending.set(id, { resolve: res, reject: rej }); socket.send(JSON.stringify(payload)); });
      },
      close: () => socket.close()
    });
  });
}

async function runErrorLocale(full, invalidProfile) {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), `brave-err-${full}-`));
  const portFile = path.join(profileDir, "DevToolsActivePort");
  const child = spawn(bravePath, [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    `--lang=${full}`,
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDir}`,
    `--load-extension=${root}`,
    `--disable-extensions-except=${root}`,
    "about:blank"
  ], { stdio: "ignore", windowsHide: true });
  try {
    for (let i = 0; i < 120 && !fs.existsSync(portFile); i++) await sleep(250);
    const lines = fs.readFileSync(portFile, "utf8").trim().split("\n");
    const browser = await connect(`ws://127.0.0.1:${lines[0]}${lines[1]}`);

    let worker = null;
    for (let i = 0; i < 40 && !worker; i++) {
      const { targetInfos } = await browser.send("Target.getTargets");
      worker = targetInfos.find((t) => t.type === "service_worker" && t.url.startsWith("chrome-extension://"));
      if (!worker) await sleep(500);
    }
    assert.ok(worker, "worker yok");
    const attached = await browser.send("Target.attachToTarget", { targetId: worker.targetId, flatten: true });
    await browser.send("Runtime.enable", {}, attached.sessionId);
    const probe = await browser.send("Runtime.evaluate", {
      expression: `handleMessage({ action: "saveProfile", profile: ${JSON.stringify(invalidProfile)} }, {}).then((r) => JSON.stringify(r)).catch((e) => JSON.stringify({ thrown: e.message }))`,
      awaitPromise: true,
      returnByValue: true
    }, attached.sessionId);
    browser.close();
    return probe.result.value;
  } finally {
    await new Promise((r) => execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], () => r()));
    await sleep(700);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
}

const badProfile = { name: "x", host: "!!!", port: 3128, username: "", password: "" };

// handleMessage hata firlatir; onMessage wrapper degil dogrudan cagrildigi icin throw yakalanir.
const trRaw = await runErrorLocale("tr", badProfile);
const trResult = JSON.parse(trRaw);
const trError = trResult.ok === false ? trResult.error : trResult.thrown;
assert.equal(trError, "Geçerli bir proxy IP adresi veya alan adı girin.", `tr hata metni: ${trError}`);

const enRaw = await runErrorLocale("en-US", badProfile);
const enResult = JSON.parse(enRaw);
const enError = enResult.ok === false ? enResult.error : enResult.thrown;
assert.equal(enError, "Enter a valid proxy IP address or domain name.", `en hata metni: ${enError}`);

console.log("Hata mesajları yerelleşmesi doğrulandı (tr + en).");
