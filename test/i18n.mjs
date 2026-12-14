import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bravePath = [
  process.env.BRAVE_PATH,
  "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe"
].filter(Boolean).find((c) => fs.existsSync(c));
if (!bravePath) {
  console.error("Brave bulunamadı.");
  process.exit(1);
}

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

function killTree(pid) {
  return new Promise((r) => execFile("taskkill", ["/PID", String(pid), "/T", "/F"], () => r()));
}

async function probeOnce(profileDir, lang, full) {
  const portFile = path.join(profileDir, "DevToolsActivePort");
  try { fs.rmSync(portFile, { force: true }); } catch {}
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
    if (!worker) throw new Error("eklenti servis çalışanı yok");
    const extId = new URL(worker.url).host;

    const { targetId } = await browser.send("Target.createTarget", { url: `chrome-extension://${extId}/popup.html` });
    await sleep(1500);
    const attached = await browser.send("Target.attachToTarget", { targetId, flatten: true });
    await browser.send("Runtime.enable", {}, attached.sessionId);

    let raw = null;
    for (let i = 0; i < 10 && !raw; i++) {
      const probe = await browser.send("Runtime.evaluate", {
        expression: `(() => {
          try {
            return JSON.stringify({
              uiLang: chrome.i18n.getUILanguage(),
              htmlLang: document.documentElement.lang,
              saveButton: document.querySelector('#saveButton')?.textContent,
              formHeading: document.querySelector('#formHeading')?.textContent,
              disableButton: document.querySelector('#disableButton')?.textContent,
              profilesHeading: document.querySelector('#profilesHeading')?.textContent,
              namePlaceholder: document.querySelector('#name')?.placeholder,
              usernameLabel: document.querySelector('#username')?.closest('label')?.querySelector('[data-i18n]')?.textContent,
              footnote: document.querySelector('.footnote')?.textContent,
              noticeHtml: document.querySelector('#incognitoNotice')?.innerHTML
            });
          } catch (e) { return null; }
        })()`,
        returnByValue: true
      }, attached.sessionId);
      raw = probe.result?.value || null;
      if (!raw) await sleep(500);
    }
    browser.close();
    if (!raw) throw new Error("popup değerlendirilemedi");
    return JSON.parse(raw);
  } finally {
    await killTree(child.pid);
    await sleep(800);
  }
}

async function runLocale(lang, full) {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), `brave-i18n-${lang}-`));
  try {
    return await probeOnce(profileDir, lang, full);
  } finally {
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { console.warn("temp kaldı:", profileDir); }
  }
}

const cases = [
  ["tr", "tr", { saveButton: "Profili kaydet", disableButton: "Proxy'yi kapat", formHeading: "Yeni proxy ekle", namePlaceholder: "Almanya 01", usernameLabel: "Kullanıcı adı", noticeHasStrong: "Gizli modda izin ver", footnote: "Ülke bilgisi proxy host adresiyle otomatik sorgulanır." }],
  ["en", "en-US", { saveButton: "Save profile", disableButton: "Turn off proxy", formHeading: "Add new proxy", namePlaceholder: "Germany 01", usernameLabel: "Username", noticeHasStrong: "Allow in private mode", footnote: "Country is looked up automatically from the proxy host address." }],
  ["de", "de", { saveButton: "Profil speichern", disableButton: "Proxy deaktivieren", formHeading: "Neuen Proxy hinzufügen", namePlaceholder: "Deutschland 01", usernameLabel: "Benutzername", noticeHasStrong: "In privatem Modus erlauben", footnote: "Das Land wird automatisch anhand der Proxy-Hostadresse ermittelt." }],
  ["es", "es", { saveButton: "Guardar perfil", disableButton: "Desactivar proxy", formHeading: "Añadir nuevo proxy", namePlaceholder: "Alemania 01", usernameLabel: "Usuario", noticeHasStrong: "Permitir en modo privado", footnote: "El país se consulta automáticamente a partir de la dirección del host del proxy." }]
];

let failed = 0;
for (const [lang, full, exp] of cases) {
  try {
    const result = await runLocale(lang, full);
    assert.ok(result.uiLang.startsWith(lang), `${lang}: UI dili ${result.uiLang}`);
    assert.equal(result.htmlLang, result.uiLang, `${lang}: html lang`);
    assert.equal(result.saveButton, exp.saveButton, `${lang}: kaydet düğmesi`);
    assert.equal(result.disableButton, exp.disableButton, `${lang}: kapat düğmesi`);
    assert.equal(result.formHeading, exp.formHeading, `${lang}: form başlığı`);
    assert.equal(result.namePlaceholder, exp.namePlaceholder, `${lang}: isim yer tutucusu`);
    assert.equal(result.usernameLabel, exp.usernameLabel, `${lang}: kullanıcı etiketi`);
    assert.ok(result.noticeHtml.includes(exp.noticeHasStrong), `${lang}: gizli uyarısı: ${result.noticeHtml}`);
    assert.equal(result.footnote, exp.footnote, `${lang}: dipnot`);
    console.log(`${lang}: OK (uiLang=${result.uiLang})`, exp.saveButton, "/", exp.formHeading);
  } catch (error) {
    failed++;
    console.error(`${lang}: HATA - ${error.message}`);
  }
}

if (failed) process.exitCode = 1;
else console.log("i18n testi geçti: 4 dil.");
