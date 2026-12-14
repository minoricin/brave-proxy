import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const background = fs.readFileSync(path.join(root, "background.js"), "utf8");
const popup = fs.readFileSync(path.join(root, "popup.js"), "utf8");
const popupHtml = fs.readFileSync(path.join(root, "popup.html"), "utf8");

assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.incognito, "split");
assert.ok(manifest.permissions.includes("proxy"));
assert.ok(manifest.permissions.includes("webRequestAuthProvider"));
assert.equal(manifest.background.service_worker, "background.js");
assert.match(background, /chrome\.webRequest\.onAuthRequired\.addListener/);
assert.match(background, /incognito_persistent/);
assert.match(background, /incognitoProxyDisabled/);
assert.match(popup, /saveProfile/);
assert.match(popup, /applyProfile/);

// i18n
assert.equal(manifest.default_locale, "en");
assert.equal(manifest.name, "__MSG_extName__");
assert.equal(manifest.description, "__MSG_extDescription__");

const locales = ["tr", "en", "de", "es"];
const keysets = locales.map((lang) => {
  const file = path.join(root, "_locales", lang, "messages.json");
  assert.ok(fs.existsSync(file), `missing locale ${lang}`);
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const [key, value] of Object.entries(parsed)) {
    assert.equal(typeof value.message, "string", `${lang}/${key} missing message`);
  }
  return Object.keys(parsed);
});

const base = new Set(keysets[0]);
for (let i = 0; i < locales.length; i++) {
  for (const key of keysets[i]) assert.ok(base.has(key), `${locales[i]} has extra key ${key}`);
  for (const key of base) assert.ok(keysets[i].includes(key), `${locales[i]} missing key ${key}`);
}

const used = new Set();
for (const m of (background + popup).matchAll(/msg\("([a-zA-Z0-9]+)"/g)) used.add(m[1]);
for (const m of popupHtml.matchAll(/data-i18n(?:-html|-placeholder)?="([a-zA-Z0-9]+)"/g)) used.add(m[1]);
used.add("extName");
used.add("extDescription");
for (const key of used) assert.ok(base.has(key), `code uses unknown i18n key ${key}`);
for (const key of base) assert.ok(used.has(key), `locale key ${key} never used`);

// popup.html data-i18n elements must exist
for (const m of popupHtml.matchAll(/data-i18n(?:-html|-placeholder)?="([a-zA-Z0-9]+)"/g)) {
  assert.ok(base.has(m[1]), `popup.html references unknown key ${m[1]}`);
}

console.log("Extension manifest, core flows and i18n look valid.");
