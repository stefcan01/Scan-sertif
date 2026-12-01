const SETTINGS_KEY = "certiscan_settings_v1";
const HISTORY_KEY = "certiscan_history_v1";
const THEME_KEY = "certiscan_theme_v1";
const AUTH_SESSION_KEY = "certiscan_auth_v1";

function getAppConfig() {
  return window.APP_CONFIG || {};
}

export function getDefaultSettings() {
  const cfg = getAppConfig();
  return {
    googleClientId: cfg.googleClientId || "",
    geminiApiKey: "",
    geminiModel: cfg.defaultGeminiModel || "auto",
    ownerName: "",
    formatPreset: cfg.defaultFormatPreset || "tahun_kegiatan_peran",
    customTemplate: "{tahun}_{kegiatan}_{peran}",
    caseMode: cfg.defaultCaseMode || "lower",
    subfolderMode: "none",
    outputMode: cfg.defaultOutputMode || "both",
    pdfPageMode: cfg.defaultPdfPageMode || "fit",
    overwriteExisting: false,
    jpegQuality: 0.86,
    maxDimension: 2200,
    pinnedFolders: [],
    destination: {
      folderId: cfg.defaultFolderId || "",
      folderName: cfg.defaultFolderName || "",
      driveId: cfg.defaultDriveId || "",
      driveName: "",
      source: cfg.defaultDriveId ? "sharedDrives" : "",
      path: cfg.defaultFolderName || ""
    }
  };
}

export function loadSettings() {
  const defaults = getDefaultSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    const migratedModel =
      !parsed.geminiModel || parsed.geminiModel === "gemini-2.0-flash"
        ? defaults.geminiModel
        : parsed.geminiModel;
    return {
      ...defaults,
      ...parsed,
      geminiModel: migratedModel,
      pinnedFolders: Array.isArray(parsed.pinnedFolders) ? parsed.pinnedFolders : [],
      destination: {
        ...defaults.destination,
        ...(parsed.destination || {})
      }
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(partial) {
  const current = loadSettings();
  const next = {
    ...current,
    ...partial,
    pinnedFolders: Array.isArray(partial.pinnedFolders)
      ? partial.pinnedFolders
      : current.pinnedFolders || [],
    destination: {
      ...current.destination,
      ...(partial.destination || {})
    }
  };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

export function isFolderPinned(settings, folderId) {
  if (!folderId) return false;
  return (settings?.pinnedFolders || []).some((f) => f.folderId === folderId);
}

export function togglePinnedFolder(destination) {
  if (!destination?.folderId) return loadSettings();
  const current = loadSettings();
  const list = Array.isArray(current.pinnedFolders) ? [...current.pinnedFolders] : [];
  const existingIdx = list.findIndex((f) => f.folderId === destination.folderId);
  if (existingIdx >= 0) {
    list.splice(existingIdx, 1);
  } else {
    list.unshift({
      folderId: destination.folderId,
      folderName: destination.folderName || destination.path || "Folder",
      driveId: destination.driveId || "",
      driveName: destination.driveName || "",
      source: destination.source || "",
      path: destination.path || destination.folderName || "Folder"
    });
  }
  return saveSettings({ pinnedFolders: list.slice(0, 8) });
}

export function removePinnedFolder(folderId) {
  const current = loadSettings();
  const list = (current.pinnedFolders || []).filter((f) => f.folderId !== folderId);
  return saveSettings({ pinnedFolders: list });
}

export function getEffectiveClientId(settings) {
  const s = settings || loadSettings();
  return (s.googleClientId || getAppConfig().googleClientId || "").trim();
}

export function loadTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") return saved;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  } catch {
    return "light";
  }
}

export function saveTheme(theme) {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore storage quota errors
  }
}

export function loadAuthSession() {
  try {
    const raw = sessionStorage.getItem(AUTH_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveAuthSession(session) {
  try {
    if (!session) {
      sessionStorage.removeItem(AUTH_SESSION_KEY);
      return;
    }
    sessionStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore sessionStorage errors
  }
}

export function getHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function addHistoryItem(item) {
  const list = getHistory();
  const entry = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    uploadedAt: new Date().toISOString(),
    ...item
  };
  const updated = [entry, ...list].slice(0, 200);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
  return updated;
}

export function clearHistory() {
  localStorage.removeItem(HISTORY_KEY);
}

function escapeCsvCell(value) {
  const str = String(value ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportHistoryCsv() {
  const rows = getHistory();
  const headers = [
    "Waktu Upload",
    "Nama Dasar",
    "Tahun",
    "Tanggal",
    "Kegiatan",
    "Peran",
    "Nama Pemilik",
    "Folder Tujuan",
    "Akun Pengupload",
    "File Terupload",
    "Link Drive"
  ];
  const lines = [headers.map(escapeCsvCell).join(",")];

  for (const row of rows) {
    const fileNames = (row.files || []).map((f) => f.name).join(" | ");
    const links = (row.files || []).map((f) => f.webViewLink || "").filter(Boolean).join(" | ");
    lines.push(
      [
        row.uploadedAt || "",
        row.baseName || "",
        row.year || "",
        row.date || "",
        row.event || "",
        row.role || "",
        row.owner || "",
        row.destinationPath || "",
        row.userEmail || "",
        fileNames,
        links
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }

  // UTF-8 BOM so Excel opens Indonesian characters cleanly
  const csvContent = "\uFEFF" + lines.join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `riwayat-sertifikat-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
