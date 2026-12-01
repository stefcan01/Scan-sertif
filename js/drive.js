const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
const FOLDER_MIME = "application/vnd.google-apps.folder";

function escapeDriveQuery(value) {
  return String(value || "")
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'");
}

async function driveFetch(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });

  if (!res.ok) {
    let message = `Google Drive API error (${res.status})`;
    try {
      const errData = await res.json();
      if (errData?.error?.message) {
        message = errData.error.message;
      }
    } catch {
      // keep default message
    }
    throw new Error(message);
  }
  return res.json();
}

/**
 * Mengambil daftar Shared Drives yang bisa diakses akun Google user saat ini.
 */
export async function listSharedDrives(token) {
  const params = new URLSearchParams({
    pageSize: "100",
    fields: "drives(id,name)"
  });
  const data = await driveFetch(`${DRIVE_API_BASE}/drives?${params.toString()}`, token);
  return data.drives || [];
}

/**
 * Mengambil daftar folder di dalam Shared Drive, Shared With Me, atau My Drive.
 */
export async function listFolders(token, { source = "sharedDrives", parentId = "", driveId = "" } = {}) {
  let q = "";
  const params = new URLSearchParams({
    pageSize: "100",
    orderBy: "name",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
    fields: "files(id,name,mimeType,driveId,parents)"
  });

  if (source === "sharedDrives") {
    const targetParent = parentId || driveId;
    if (!targetParent) return [];
    q = `'${escapeDriveQuery(targetParent)}' in parents and mimeType='${FOLDER_MIME}' and trashed=false`;
    if (driveId) {
      params.set("corpora", "drive");
      params.set("driveId", driveId);
    }
  } else if (source === "sharedWithMe") {
    if (!parentId) {
      q = `sharedWithMe=true and mimeType='${FOLDER_MIME}' and trashed=false`;
    } else {
      q = `'${escapeDriveQuery(parentId)}' in parents and mimeType='${FOLDER_MIME}' and trashed=false`;
    }
  } else {
    const targetParent = parentId || "root";
    q = `'${escapeDriveQuery(targetParent)}' in parents and mimeType='${FOLDER_MIME}' and trashed=false`;
  }

  params.set("q", q);
  const data = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token);
  return data.files || [];
}

/**
 * Mengekstrak ID folder/drive dari URL Google Drive atau ID mentah.
 */
export function parseDriveUrlOrId(input) {
  const raw = String(input || "").trim();
  if (!raw) return "";

  const folderMatch = raw.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch) return folderMatch[1];

  const driveMatch = raw.match(/\/drive\/u\/\d+\/folders\/([a-zA-Z0-9_-]+)/);
  if (driveMatch) return driveMatch[1];

  const idParamMatch = raw.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch) return idParamMatch[1];

  if (/^[a-zA-Z0-9_-]{10,}$/.test(raw)) {
    return raw;
  }

  return "";
}

/**
 * Mengambil metadata folder atau root Shared Drive berdasarkan ID.
 */
export async function resolveFolderById(token, folderOrDriveId) {
  const id = parseDriveUrlOrId(folderOrDriveId);
  if (!id) {
    throw new Error("Link atau ID folder Google Drive tidak valid.");
  }

  try {
    const params = new URLSearchParams({
      supportsAllDrives: "true",
      fields: "id,name,mimeType,driveId"
    });
    const file = await driveFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(id)}?${params.toString()}`, token);
    if (file.mimeType !== FOLDER_MIME) {
      throw new Error("ID tersebut bukan folder Google Drive.");
    }
    return {
      folderId: file.id,
      folderName: file.name,
      driveId: file.driveId || "",
      source: file.driveId ? "sharedDrives" : "myDrive"
    };
  } catch (err) {
    // Jika ID adalah root dari Shared Drive, endpoint /files/{id} kadang tidak mengembalikan metadata lengkap;
    // coba cek endpoint /drives/{id}
    try {
      const drive = await driveFetch(
        `${DRIVE_API_BASE}/drives/${encodeURIComponent(id)}?fields=id,name`,
        token
      );
      return {
        folderId: drive.id,
        folderName: drive.name,
        driveId: drive.id,
        source: "sharedDrives"
      };
    } catch {
      throw err;
    }
  }
}

export async function createFolder(token, name, parentId) {
  const cleanName = String(name || "").trim();
  if (!cleanName) {
    throw new Error("Nama folder tidak boleh kosong.");
  }
  const params = new URLSearchParams({
    supportsAllDrives: "true",
    fields: "id,name,driveId,webViewLink"
  });

  return driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      name: cleanName,
      mimeType: FOLDER_MIME,
      parents: [parentId]
    })
  });
}

async function findChildFolder(token, name, parentId, driveId = "") {
  const params = new URLSearchParams({
    pageSize: "10",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
    fields: "files(id,name,driveId)",
    q: `'${escapeDriveQuery(parentId)}' in parents and name='${escapeDriveQuery(name)}' and mimeType='${FOLDER_MIME}' and trashed=false`
  });

  if (driveId) {
    params.set("corpora", "drive");
    params.set("driveId", driveId);
  }

  const data = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token);
  return (data.files && data.files[0]) || null;
}

/**
 * Memastikan subfolder bersarang (mis. "2026/peserta") ada di dalam rootFolderId, lalu return ID folder akhir.
 */
export async function ensureSubfolderPath(token, rootFolderId, pathString, driveId = "") {
  const segments = String(pathString || "")
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);

  let currentParentId = rootFolderId;
  for (const segment of segments) {
    const existing = await findChildFolder(token, segment, currentParentId, driveId);
    if (existing) {
      currentParentId = existing.id;
    } else {
      const created = await createFolder(token, segment, currentParentId);
      currentParentId = created.id;
    }
  }

  return currentParentId;
}

export async function findExistingFile(token, fileName, parentId, driveId = "") {
  const params = new URLSearchParams({
    pageSize: "10",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
    fields: "files(id,name,webViewLink)",
    q: `'${escapeDriveQuery(parentId)}' in parents and name='${escapeDriveQuery(fileName)}' and mimeType!='${FOLDER_MIME}' and trashed=false`
  });

  if (driveId) {
    params.set("corpora", "drive");
    params.set("driveId", driveId);
  }

  const data = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token);
  return (data.files && data.files[0]) || null;
}

/**
 * Mengambil daftar file terbaru di dalam folder tujuan (untuk cek cepat agar tidak upload ganda).
 */
export async function listRecentFiles(token, { parentId, driveId = "", pageSize = 10 } = {}) {
  if (!parentId) return [];
  const params = new URLSearchParams({
    pageSize: String(pageSize),
    orderBy: "modifiedTime desc",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
    fields: "files(id,name,mimeType,size,modifiedTime,webViewLink)",
    q: `'${escapeDriveQuery(parentId)}' in parents and mimeType!='${FOLDER_MIME}' and trashed=false`
  });

  if (driveId) {
    params.set("corpora", "drive");
    params.set("driveId", driveId);
  }

  const data = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token);
  return data.files || [];
}

/**
 * Upload Blob ke Google Drive / Shared Drive via multipart/related + XMLHttpRequest agar ada progress bar.
 */
export async function uploadFileWithProgress(
  token,
  { blob, fileName, mimeType, parentId, driveId = "", overwrite = false, onProgress }
) {
  let existingFile = null;
  if (overwrite) {
    existingFile = await findExistingFile(token, fileName, parentId, driveId);
  }

  const boundary = `-------certiscan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metadata = existingFile
    ? { name: fileName }
    : { name: fileName, parents: [parentId] };

  const headerPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n`;

  const footerPart = `\r\n--${boundary}--`;
  const multipartBody = new Blob([headerPart, blob, footerPart], {
    type: `multipart/related; boundary="${boundary}"`
  });

  const query = new URLSearchParams({
    uploadType: "multipart",
    supportsAllDrives: "true",
    fields: "id,name,webViewLink,size,parents"
  });

  const isPatch = Boolean(existingFile?.id);
  const endpoint = isPatch
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(existingFile.id)}?${query.toString()}`
    : `${DRIVE_UPLOAD_BASE}/files?${query.toString()}`;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(isPatch ? "PATCH" : "POST", endpoint, true);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Content-Type", `multipart/related; boundary="${boundary}"`);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && typeof onProgress === "function") {
        const pct = Math.min(99, Math.round((evt.loaded / evt.total) * 100));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        if (typeof onProgress === "function") onProgress(100);
        try {
          const result = JSON.parse(xhr.responseText);
          resolve({ ...result, replaced: isPatch });
        } catch {
          reject(new Error("Respons upload dari Google Drive tidak valid."));
        }
      } else {
        let msg = `Upload gagal (${xhr.status})`;
        try {
          const err = JSON.parse(xhr.responseText);
          if (err?.error?.message) msg = err.error.message;
        } catch {
          // keep default
        }
        reject(new Error(msg));
      }
    };

    xhr.onerror = () => {
      reject(new Error("Koneksi jaringan gagal saat upload ke Google Drive."));
    };

    xhr.send(multipartBody);
  });
}
