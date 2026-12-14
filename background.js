const DEFAULT_STATE = {
  profiles: [],
  activeProfileId: null,
  activeProfileIdIncognito: null,
  incognitoProxyDisabled: false
};

const COUNTRY_ENDPOINT = "https://ipwho.is/";
const authAttempts = new Map();

function msg(key, substitutions = []) {
  return chrome.i18n.getMessage(key, substitutions) || key;
}

function activeKey(incognito) {
  return incognito ? "activeProfileIdIncognito" : "activeProfileId";
}

function proxyScope(incognito) {
  return incognito ? "incognito_persistent" : "regular";
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizeHost(host) {
  return String(host || "").trim().replace(/^\[|\]$/g, "").toLowerCase();
}

function isValidHost(host) {
  return /^(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?|\[[0-9a-f:.]+\])$/i.test(host);
}

function validateProfile(input) {
  const profile = {
    id: typeof input?.id === "string" && input.id ? input.id : makeId(),
    name: String(input?.name || "").trim(),
    host: String(input?.host || "").trim(),
    port: Number(input?.port),
    username: String(input?.username || ""),
    password: String(input?.password || "")
  };

  if (!profile.name || profile.name.length > 80) {
    throw new Error(msg("errName"));
  }
  if (!isValidHost(profile.host) || profile.host.length > 253) {
    throw new Error(msg("errHost"));
  }
  if (!Number.isInteger(profile.port) || profile.port < 1 || profile.port > 65535) {
    throw new Error(msg("errPort"));
  }
  if (profile.username.length > 512 || profile.password.length > 2048) {
    throw new Error(msg("errTooLong"));
  }

  return profile;
}

async function readState() {
  const state = await chrome.storage.local.get(DEFAULT_STATE);
  return {
    profiles: Array.isArray(state.profiles) ? state.profiles : [],
    activeProfileId: typeof state.activeProfileId === "string" ? state.activeProfileId : null,
    activeProfileIdIncognito:
      typeof state.activeProfileIdIncognito === "string" ? state.activeProfileIdIncognito : null,
    incognitoProxyDisabled: Boolean(state.incognitoProxyDisabled)
  };
}

function effectiveProfileId(state, incognito) {
  if (!incognito) return state.activeProfileId;
  if (state.incognitoProxyDisabled) return null;
  return state.activeProfileIdIncognito || state.activeProfileId;
}

async function isIncognitoAllowed() {
  if (!chrome.extension?.isAllowedIncognitoAccess) return true;
  return Boolean(await chrome.extension.isAllowedIncognitoAccess());
}

async function fetchCountry(host) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(`${COUNTRY_ENDPOINT}${encodeURIComponent(normalizeHost(host))}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal
    });
    if (!response.ok) throw new Error(msg("errCountryHttp", [String(response.status)]));

    const data = await response.json();
    if (data.success === false || !data.country) {
      throw new Error(typeof data.message === "string" && data.message ? data.message : msg("errCountryMissing"));
    }

    return {
      name: String(data.country),
      code: typeof data.country_code === "string" ? data.country_code.toUpperCase() : null
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function setProxy(profile, incognito) {
  if (incognito && !(await isIncognitoAllowed())) {
    throw new Error(msg("errIncognito"));
  }

  await chrome.proxy.settings.set({
    value: {
      mode: "fixed_servers",
      rules: {
        singleProxy: {
          scheme: "http",
          host: profile.host,
          port: profile.port
        },
        bypassList: ["<local>"]
      }
    },
    scope: proxyScope(incognito)
  });
}

async function clearProxy(incognito) {
  await chrome.proxy.settings.clear({ scope: proxyScope(incognito) });
}

async function setDirectProxy(incognito) {
  if (incognito && !(await isIncognitoAllowed())) {
    throw new Error(msg("errIncognito"));
  }
  await chrome.proxy.settings.set({
    value: { mode: "direct" },
    scope: proxyScope(incognito)
  });
}

async function saveProfile(input) {
  const state = await readState();
  const profile = validateProfile(input);
  const previous = state.profiles.find((item) => item.id === profile.id);
  let country = null;
  let countryLookupFailed = false;

  if (previous && normalizeHost(previous.host) === normalizeHost(profile.host)) {
    country = {
      name: previous.country || null,
      code: previous.countryCode || null
    };
  }

  if (!country?.name) {
    try {
      country = await fetchCountry(profile.host);
    } catch {
      countryLookupFailed = true;
    }
  }

  const savedProfile = {
    ...profile,
    country: country?.name || null,
    countryCode: country?.code || null,
    updatedAt: new Date().toISOString()
  };
  const latest = await readState();
  const profiles = [...latest.profiles];
  const index = profiles.findIndex((item) => item.id === savedProfile.id);
  if (index === -1) profiles.push(savedProfile);
  else profiles[index] = savedProfile;

  await chrome.storage.local.set({ profiles });

  const updated = { ...latest, profiles };
  if (effectiveProfileId(updated, false) === savedProfile.id) {
    await setProxy(savedProfile, false);
  }
  if (latest.activeProfileIdIncognito === savedProfile.id && (await isIncognitoAllowed())) {
    await setProxy(savedProfile, true);
  }
  return { profile: savedProfile, countryLookupFailed };
}

async function applyProfile(profileId, incognito) {
  const state = await readState();
  const profile = state.profiles.find((item) => item.id === profileId);
  if (!profile) throw new Error(msg("errProfileNotFound"));

  await setProxy(profile, incognito);
  await chrome.storage.local.set({
    [activeKey(incognito)]: profile.id,
    ...(incognito ? { incognitoProxyDisabled: false } : {})
  });
  return profile;
}

async function disableProxy(incognito) {
  if (incognito) {
    await setDirectProxy(true);
    await chrome.storage.local.set({
      activeProfileIdIncognito: null,
      incognitoProxyDisabled: true
    });
    return;
  }

  await clearProxy(false);
  await chrome.storage.local.set({ activeProfileId: null });
}

async function deleteProfile(profileId) {
  const state = await readState();
  const profiles = state.profiles.filter((profile) => profile.id !== profileId);
  if (profiles.length === state.profiles.length) throw new Error(msg("errProfileNotFound"));

  const wasActiveRegular = state.activeProfileId === profileId;
  const wasActiveIncognito = state.activeProfileIdIncognito === profileId;
  if (wasActiveRegular) await clearProxy(false);
  if (wasActiveIncognito && (await isIncognitoAllowed())) await clearProxy(true);

  await chrome.storage.local.set({
    profiles,
    activeProfileId: wasActiveRegular ? null : state.activeProfileId,
    activeProfileIdIncognito: wasActiveIncognito ? null : state.activeProfileIdIncognito,
    incognitoProxyDisabled: wasActiveIncognito ? false : state.incognitoProxyDisabled
  });
}

async function restoreProxy(incognito) {
  try {
    const state = await readState();
    if (incognito && state.incognitoProxyDisabled) {
      await setDirectProxy(true);
      return;
    }
    if (incognito && !state.activeProfileIdIncognito) return;
    const profile = state.profiles.find((item) => item.id === state[activeKey(incognito)]);
    if (profile) await setProxy(profile, incognito);
  } catch {
    // Brave may start before an incognito profile is available.
  }
}

async function handleMessage(message, sender) {
  const incognito = Boolean(chrome.extension.inIncognitoContext);

  switch (message?.action) {
    case "getState": {
      const state = await readState();
      return {
        profiles: state.profiles,
        activeProfileId: effectiveProfileId(state, incognito),
        incognitoInherited:
          incognito && !state.incognitoProxyDisabled && !state.activeProfileIdIncognito && Boolean(state.activeProfileId),
        incognito,
        incognitoAllowed: await isIncognitoAllowed()
      };
    }
    case "saveProfile":
      return saveProfile(message.profile);
    case "applyProfile":
      return { profile: await applyProfile(message.profileId, incognito) };
    case "disableProxy":
      await disableProxy(incognito);
      return {};
    case "deleteProfile":
      await deleteProfile(message.profileId);
      return {};
    default:
      throw new Error(msg("errUnknownAction"));
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((error) => sendResponse({ ok: false, error: error.message || msg("errFailed") }));
  return true;
});

async function provideProxyAuth(details, callback) {
  if (!details.isProxy || !details.challenger?.host) {
    callback({});
    return;
  }

  try {
    const state = await readState();
    const profile = state.profiles.find(
      (item) => item.id === effectiveProfileId(state, Boolean(chrome.extension.inIncognitoContext))
    );
    const challengerHost = normalizeHost(details.challenger.host);
    const profileHost = normalizeHost(profile?.host);
    const challengerPort = Number(details.challenger.port);

    if (
      !profile ||
      !profile.username ||
      !profile.password ||
      challengerHost !== profileHost ||
      challengerPort !== profile.port
    ) {
      callback({});
      return;
    }

    const requestKey = details.requestId;
    const attempt = (authAttempts.get(requestKey) || 0) + 1;
    if (attempt > 2) {
      authAttempts.delete(requestKey);
      callback({ cancel: true });
      return;
    }

    authAttempts.set(requestKey, attempt);
    callback({
      authCredentials: {
        username: profile.username,
        password: profile.password
      }
    });
  } catch {
    callback({});
  }
}

chrome.webRequest.onAuthRequired.addListener(
  provideProxyAuth,
  { urls: ["<all_urls>"] },
  ["asyncBlocking"]
);

function clearAuthAttempt(details) {
  authAttempts.delete(details.requestId);
}

chrome.webRequest.onCompleted.addListener(clearAuthAttempt, { urls: ["<all_urls>"] });
chrome.webRequest.onErrorOccurred.addListener(clearAuthAttempt, { urls: ["<all_urls>"] });

chrome.runtime.onStartup.addListener(() => {
  restoreProxy(false);
  restoreProxy(true);
});

chrome.runtime.onInstalled.addListener(() => {
  restoreProxy(false);
  restoreProxy(true);
});
