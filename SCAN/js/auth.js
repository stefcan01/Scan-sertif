import { loadAuthSession, saveAuthSession } from "./storage.js";

const DRIVE_SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/userinfo.email"
].join(" ");

let currentClientId = "";
let tokenClient = null;
let authListener = null;
let pendingTokenPromise = null;

function getStoredSession() {
  return loadAuthSession();
}

function notifyAuthChange() {
  if (typeof authListener === "function") {
    authListener(getAuthState());
  }
}

async function fetchGoogleUserProfile(accessToken) {
  const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  });
  if (!res.ok) {
    throw new Error("Gagal mengambil profil akun Google.");
  }
  const data = await res.json();
  return {
    name: data.name || data.given_name || "Pengguna Google",
    email: data.email || "",
    picture: data.picture || ""
  };
}

function waitForGis(timeoutMs = 8000) {
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve(window.google.accounts.oauth2);
  }
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (window.google?.accounts?.oauth2) {
        clearInterval(timer);
        resolve(window.google.accounts.oauth2);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(
          new Error(
            "Google Identity Services belum termuat. Periksa koneksi internet Anda lalu muat ulang halaman."
          )
        );
      }
    }, 150);
  });
}

function ensureTokenClient(oauth2, clientId) {
  if (!clientId) {
    throw new Error(
      "Google Client ID belum diisi. Buka Pengaturan untuk memasukkan OAuth Client ID."
    );
  }
  if (!tokenClient || currentClientId !== clientId) {
    currentClientId = clientId;
    tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPES,
      callback: () => {}
    });
  }
  return tokenClient;
}

export function initAuth(clientId, onChange) {
  currentClientId = (clientId || "").trim();
  authListener = onChange;
  tokenClient = null;
  notifyAuthChange();
}

export function isTokenFresh(session) {
  if (!session?.accessToken || !session?.expiresAt) return false;
  return Date.now() < session.expiresAt - 60_000;
}

export function getAuthState() {
  const session = getStoredSession();
  return {
    signedIn: Boolean(session?.accessToken && session?.profile),
    tokenFresh: isTokenFresh(session),
    profile: session?.profile || null,
    expiresAt: session?.expiresAt || 0
  };
}

export function getUserProfile() {
  return getStoredSession()?.profile || null;
}

export function isSignedIn() {
  return Boolean(getStoredSession()?.accessToken);
}

export async function signIn({ selectAccount = true, clientId } = {}) {
  const effectiveId = (clientId ?? currentClientId).trim();
  const oauth2 = await waitForGis();
  const client = ensureTokenClient(oauth2, effectiveId);

  if (pendingTokenPromise) {
    return pendingTokenPromise;
  }

  pendingTokenPromise = new Promise((resolve, reject) => {
    client.callback = async (resp) => {
      pendingTokenPromise = null;
      if (resp?.error) {
        reject(new Error(resp.error_description || resp.error || "Login Google dibatalkan."));
        return;
      }
      try {
        const expiresInSec = Number(resp.expires_in) || 3500;
        const expiresAt = Date.now() + expiresInSec * 1000;
        const profile = await fetchGoogleUserProfile(resp.access_token);
        const session = {
          accessToken: resp.access_token,
          expiresAt,
          profile
        };
        saveAuthSession(session);
        notifyAuthChange();
        resolve(session);
      } catch (err) {
        reject(err);
      }
    };

    client.error_callback = (err) => {
      pendingTokenPromise = null;
      reject(
        new Error(
          err?.message ||
            "Popup login Google ditutup atau diblokir browser. Pastikan popup diizinkan."
        )
      );
    };

    const existingEmail = getStoredSession()?.profile?.email;
    const requestOpts = selectAccount
      ? { prompt: "select_account" }
      : existingEmail
        ? { prompt: "", login_hint: existingEmail }
        : { prompt: "consent" };

    client.requestAccessToken(requestOpts);
  });

  return pendingTokenPromise;
}

export async function getValidAccessToken(clientId) {
  const session = getStoredSession();
  if (isTokenFresh(session)) {
    return session.accessToken;
  }
  const refreshed = await signIn({
    selectAccount: !session?.profile?.email,
    clientId: clientId ?? currentClientId
  });
  return refreshed.accessToken;
}

export function signOut() {
  const session = getStoredSession();
  const token = session?.accessToken;
  saveAuthSession(null);
  notifyAuthChange();

  if (token && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(token, () => {});
    } catch {
      // Ignore revoke error
    }
  }
}
