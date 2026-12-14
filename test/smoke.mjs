import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bravePath = [
  process.env.BRAVE_PATH,
  "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe",
  "C:/Program Files (x86)/BraveSoftware/Brave-Browser/Application/brave.exe",
  path.join(process.env.LOCALAPPDATA || "", "BraveSoftware/Brave-Browser/Application/brave.exe")
].filter(Boolean).find((candidate) => fs.existsSync(candidate));

if (!bravePath) {
  console.error("Brave bulunamadı. BRAVE_PATH ortam değişkeniyle yol verin.");
  process.exit(1);
}

const proxy = process.env.PROXY_HOST
  ? {
      name: "Smoke Test",
      host: process.env.PROXY_HOST,
      port: Number(process.env.PROXY_PORT || 0),
      username: process.env.PROXY_USER || "",
      password: process.env.PROXY_PASS || ""
    }
  : null;

const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "brave-proxy-smoke-"));
const child = spawn(
  bravePath,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDir}`,
    `--load-extension=${root}`,
    `--disable-extensions-except=${root}`,
    "about:blank"
  ],
  { stdio: "ignore", windowsHide: true }
);

function waitFor(check, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(async () => {
      try {
        const value = await check();
        if (value) {
          clearInterval(timer);
          resolve(value);
        } else if (Date.now() - started > timeoutMs) {
          clearInterval(timer);
          reject(new Error(`${label}: zaman aşımı.`));
        }
      } catch (error) {
        clearInterval(timer);
        reject(error);
      }
    }, 250);
  });
}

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
      if (message.error) entry.reject(new Error(message.error.message));
      else entry.resolve(message.result);
    };
    socket.onerror = () => reject(new Error("CDP bağlantısı kurulamadı."));
    socket.onopen = () =>
      resolve({
        send(method, params = {}, sessionId) {
          const id = ++nextId;
          const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
          return new Promise((resolveCall, rejectCall) => {
            pending.set(id, { resolve: resolveCall, reject: rejectCall });
            socket.send(JSON.stringify(payload));
          });
        },
        close() {
          socket.close();
        }
      });
  });
}

async function evaluate(browser, sessionId, expression) {
  const result = await browser.send(
    "Runtime.evaluate",
    { expression, awaitPromise: true, returnByValue: true },
    sessionId
  );
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result.value;
}

async function closeBrowser() {
  await new Promise((resolve) => {
    execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], () => resolve());
  });
  await new Promise((resolve) => setTimeout(resolve, 800));
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  console.warn("Geçici profil silinemedi:", profileDir);
}

let browser = null;
try {
  const portFile = path.join(profileDir, "DevToolsActivePort");
  const lines = await waitFor(
    () => (fs.existsSync(portFile) ? fs.readFileSync(portFile, "utf8").trim().split("\n") : null),
    20000,
    "Brave başlatma"
  );
  browser = await connect(`ws://127.0.0.1:${lines[0]}${lines[1]}`);
  console.log("Brave açıldı:", bravePath);

  const extensionTarget = await waitFor(async () => {
    const { targetInfos } = await browser.send("Target.getTargets");
    return targetInfos.find(
      (target) => target.type === "service_worker" && target.url.startsWith("chrome-extension://")
    );
  }, 20000, "Eklenti servis çalışanı");
  console.log("Eklenti yüklendi:", extensionTarget.url);

  const { sessionId } = await browser.send("Target.attachToTarget", {
    targetId: extensionTarget.targetId,
    flatten: true
  });
  await browser.send("Runtime.enable", {}, sessionId);

  const api = JSON.parse(
    await evaluate(
      browser,
      sessionId,
      "JSON.stringify({ proxy: !!chrome.proxy?.settings, storage: !!chrome.storage?.local, auth: !!chrome.webRequest?.onAuthRequired })"
    )
  );
  assert.equal(api.proxy, true);
  assert.equal(api.storage, true);
  assert.equal(api.auth, true);

  const state = JSON.parse(await evaluate(browser, sessionId, 'handleMessage({ action: "getState" }, {}).then(JSON.stringify)'));
  assert.deepEqual(state.profiles, []);

  if (!proxy) {
    console.log("PROXY_HOST verilmedi; yükleme ve API kontrolü ile sınırlı test geçti.");
  } else {
    const saved = JSON.parse(
      await evaluate(
        browser,
        sessionId,
        `handleMessage({ action: "saveProfile", profile: ${JSON.stringify(proxy)} }, {}).then(JSON.stringify)`
      )
    );
    assert.equal(saved.profile.host, proxy.host);
    assert.ok(saved.profile.country, "Ülke bilgisi alınamadı.");
    console.log("Profil kaydedildi, ülke:", saved.profile.country, saved.profile.countryCode);

    await evaluate(
      browser,
      sessionId,
      `handleMessage({ action: "applyProfile", profileId: ${JSON.stringify(saved.profile.id)} }, {})`
    );
    const config = JSON.parse(
      await evaluate(
        browser,
        sessionId,
        'chrome.proxy.settings.get({ incognito: false }).then((c) => JSON.stringify(c.value))'
      )
    );
    assert.equal(config.mode, "fixed_servers");
    assert.equal(config.rules.singleProxy.host, proxy.host);
    console.log("Proxy ayarı uygulandı:", config.rules.singleProxy.host + ":" + config.rules.singleProxy.port);

    const { targetId: pageId } = await browser.send("Target.createTarget", { url: "about:blank" });
    const page = await browser.send("Target.attachToTarget", { targetId: pageId, flatten: true });
    await browser.send("Runtime.enable", {}, page.sessionId);
    const body = await evaluate(
      browser,
      page.sessionId,
      'fetch("https://api.ipify.org?format=json", { cache: "no-store" }).then((r) => r.text())'
    );
    const seenIp = JSON.parse(body).ip;
    console.log("Sayfadan görünen dış IP:", seenIp);
    assert.equal(seenIp, proxy.host, "Trafik proxy üzerinden gitmedi.");
  }

  console.log("Smoke test geçti.");
} catch (error) {
  console.error("Smoke test başarısız:", error.message);
  process.exitCode = 1;
} finally {
  browser?.close();
  await closeBrowser();
}
