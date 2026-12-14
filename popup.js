const state = {
  profiles: [],
  activeProfileId: null,
  incognito: false,
  incognitoAllowed: true,
  incognitoInherited: false,
  editingId: null
};

// i18n: chrome.i18n.getMessage with $1..$n substitution.
function msg(key, substitutions = []) {
  const value = chrome.i18n.getMessage(key, substitutions);
  if (value) return value;
  console.warn(`Missing translation: ${key}`);
  return key;
}

function applyI18n() {
  for (const element of document.querySelectorAll("[data-i18n]")) {
    element.textContent = msg(element.dataset.i18n);
  }
  for (const element of document.querySelectorAll("[data-i18n-html]")) {
    element.innerHTML = msg(element.dataset.i18nHtml);
  }
  for (const element of document.querySelectorAll("[data-i18n-placeholder]")) {
    element.placeholder = msg(element.dataset.i18nPlaceholder);
  }
  document.documentElement.lang = chrome.i18n.getUILanguage();
}

const elements = {
  form: document.querySelector("#profileForm"),
  profileId: document.querySelector("#profileId"),
  name: document.querySelector("#name"),
  host: document.querySelector("#host"),
  port: document.querySelector("#port"),
  username: document.querySelector("#username"),
  password: document.querySelector("#password"),
  saveButton: document.querySelector("#saveButton"),
  cancelEdit: document.querySelector("#cancelEdit"),
  profiles: document.querySelector("#profiles"),
  profileCount: document.querySelector("#profileCount"),
  activeHeading: document.querySelector("#activeHeading"),
  activeDetails: document.querySelector("#activeDetails"),
  disableButton: document.querySelector("#disableButton"),
  status: document.querySelector("#status"),
  modeBadge: document.querySelector("#modeBadge"),
  incognitoNotice: document.querySelector("#incognitoNotice"),
  formHeading: document.querySelector("#formHeading")
};

async function call(action, payload = {}) {
  const response = await chrome.runtime.sendMessage({ action, ...payload });
  if (!response?.ok) throw new Error(response?.error || msg("errFailed"));
  return response;
}

function showStatus(message, error = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle("error", error);
}

function flagEmoji(code) {
  if (!/^[A-Z]{2}$/.test(code || "")) return "🌐";
  return String.fromCodePoint(...code.split("").map((letter) => 127397 + letter.charCodeAt(0)));
}

function formatCountry(profile) {
  return profile.country ? `${flagEmoji(profile.countryCode)} ${profile.country}` : msg("countryNotFound");
}

function setText(element, text) {
  element.textContent = text;
  return element;
}

function renderActive() {
  const profile = state.profiles.find((item) => item.id === state.activeProfileId);
  if (!profile) {
    setText(elements.activeHeading, msg("activeOff"));
    setText(elements.activeDetails, msg("activeOffDetails"));
    elements.disableButton.disabled = true;
    return;
  }

  setText(elements.activeHeading, profile.name);
  setText(
    elements.activeDetails,
    `${state.incognitoInherited ? msg("inheritedPrefix") : ""}${formatCountry(profile)} · ${profile.host}:${profile.port}`
  );
  elements.disableButton.disabled = false;
}

function makeActionButton(label, action, profileId, className = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.action = action;
  button.dataset.profileId = profileId;
  button.className = className;
  button.textContent = label;
  return button;
}

function renderProfiles() {
  elements.profiles.replaceChildren();
  elements.profileCount.textContent = String(state.profiles.length);

  if (!state.profiles.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = msg("emptyProfiles");
    elements.profiles.append(empty);
    return;
  }

  for (const profile of state.profiles) {
    const card = document.createElement("article");
    card.className = `profile${profile.id === state.activeProfileId ? " active" : ""}`;

    const head = document.createElement("div");
    head.className = "profile-head";
    const name = document.createElement("strong");
    name.className = "profile-name";
    name.textContent = profile.name;
    const country = document.createElement("span");
    country.className = "country";
    country.textContent = formatCountry(profile);
    head.append(name, country);

    const endpoint = document.createElement("p");
    endpoint.className = "profile-endpoint";
    endpoint.textContent = `${profile.host}:${profile.port}`;

    const meta = document.createElement("div");
    meta.className = "profile-meta";
    const auth = document.createElement("span");
    auth.className = "profile-auth";
    auth.textContent = profile.username ? msg("authYes") : msg("authNo");
    meta.append(auth);

    const actions = document.createElement("div");
    actions.className = "profile-actions";
    if (profile.id !== state.activeProfileId) {
      actions.append(makeActionButton(msg("btnUse"), "apply", profile.id, "apply"));
    } else {
      const active = document.createElement("span");
      active.className = "profile-auth";
      active.textContent = msg("activeHere");
      actions.append(active);
    }
    actions.append(makeActionButton(msg("btnEdit"), "edit", profile.id));
    actions.append(makeActionButton(msg("btnDelete"), "delete", profile.id, "delete"));

    card.append(head, endpoint, meta, actions);
    elements.profiles.append(card);
  }
}

function renderMode() {
  setText(elements.modeBadge, state.incognito ? msg("modeIncognito") : msg("modeRegular"));
  elements.incognitoNotice.hidden = state.incognitoAllowed;
}

function render() {
  renderMode();
  renderActive();
  renderProfiles();
}

function clearForm() {
  elements.form.reset();
  elements.profileId.value = "";
  state.editingId = null;
  setText(elements.formHeading, msg("formNew"));
  setText(elements.saveButton, msg("saveNew"));
  elements.cancelEdit.hidden = true;
}

function editProfile(profile) {
  state.editingId = profile.id;
  elements.profileId.value = profile.id;
  elements.name.value = profile.name;
  elements.host.value = profile.host;
  elements.port.value = profile.port;
  elements.username.value = profile.username || "";
  elements.password.value = profile.password || "";
  setText(elements.formHeading, msg("formEdit"));
  setText(elements.saveButton, msg("saveEdit"));
  elements.cancelEdit.hidden = false;
  elements.name.focus();
}

async function refresh() {
  const next = await call("getState");
  state.profiles = next.profiles;
  state.activeProfileId = next.activeProfileId;
  state.incognito = next.incognito;
  state.incognitoAllowed = next.incognitoAllowed;
  state.incognitoInherited = Boolean(next.incognitoInherited);
  render();
}

elements.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  elements.saveButton.disabled = true;
  showStatus(msg("saving"));

  try {
    const response = await call("saveProfile", {
      profile: {
        id: elements.profileId.value || undefined,
        name: elements.name.value,
        host: elements.host.value,
        port: elements.port.value,
        username: elements.username.value,
        password: elements.password.value
      }
    });
    await refresh();
    clearForm();
    showStatus(response.countryLookupFailed ? msg("savedNoCountry") : msg("savedOk"));
  } catch (error) {
    showStatus(error.message, true);
  } finally {
    elements.saveButton.disabled = false;
  }
});

elements.cancelEdit.addEventListener("click", () => {
  clearForm();
  showStatus("");
});

elements.disableButton.addEventListener("click", async () => {
  elements.disableButton.disabled = true;
  try {
    await call("disableProxy");
    await refresh();
    showStatus(msg("proxyOff"));
  } catch (error) {
    showStatus(error.message, true);
    elements.disableButton.disabled = false;
  }
});

elements.profiles.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;

  const profile = state.profiles.find((item) => item.id === button.dataset.profileId);
  if (!profile) return;

  if (button.dataset.action === "edit") {
    editProfile(profile);
    return;
  }

  if (button.dataset.action === "delete") {
    if (!confirm(msg("confirmDelete", [profile.name]))) return;
    try {
      await call("deleteProfile", { profileId: profile.id });
      await refresh();
      showStatus(msg("deleted"));
    } catch (error) {
      showStatus(error.message, true);
    }
    return;
  }

  if (button.dataset.action === "apply") {
    button.disabled = true;
    try {
      await call("applyProfile", { profileId: profile.id });
      await refresh();
      showStatus(msg("activated", [profile.name]));
    } catch (error) {
      showStatus(error.message, true);
      button.disabled = false;
    }
  }
});

applyI18n();
refresh().catch((error) => showStatus(error.message, true));
