export const ROLE_CHIPS = [
  "peserta",
  "pembicara",
  "moderator",
  "panitia",
  "instruktur",
  "narasumber",
  "juara"
];

export const FORMAT_PRESETS = [
  {
    id: "tahun_kegiatan_peran",
    label: "{tahun}_{kegiatan}_{peran} (Contoh: 2026_acls perki_peserta)",
    template: "{tahun}_{kegiatan}_{peran}"
  },
  {
    id: "tanggal_kegiatan_peran",
    label: "{tanggal}_{kegiatan}_{peran} (Contoh: 2026-11-30_acls perki_peserta)",
    template: "{tanggal}_{kegiatan}_{peran}"
  },
  {
    id: "tahun_nama_kegiatan_peran",
    label: "{tahun}_{nama}_{kegiatan}_{peran}",
    template: "{tahun}_{nama}_{kegiatan}_{peran}"
  },
  {
    id: "tanggal_nama_kegiatan_peran",
    label: "{tanggal}_{nama}_{kegiatan}_{peran}",
    template: "{tanggal}_{nama}_{kegiatan}_{peran}"
  },
  {
    id: "custom",
    label: "Format Custom...",
    template: ""
  }
];

/**
 * Membersihkan karakter ilegal pada nama file/folder lintas OS & Google Drive.
 */
export function sanitizeSegment(str) {
  return String(str || "")
    .replace(/[/\\:*?"<>|]/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function applyCase(str, mode = "lower") {
  const value = String(str || "");
  if (mode === "lower") return value.toLowerCase();
  if (mode === "upper") return value.toUpperCase();
  return value;
}

/**
 * Merapikan separator kosong (misal segmen kosong agar tidak menghasilkan "__" atau "_di_akhir_").
 */
function cleanSeparators(raw) {
  return raw
    .replace(/_+/g, "_")
    .replace(/-+/g, "-")
    .replace(/^[_.\-\s]+|[_.\-\s]+$/g, "")
    .replace(/\s+_/g, "_")
    .replace(/_\s+/g, "_")
    .trim();
}

export function buildBaseFilename({
  date,
  year,
  event,
  role,
  owner,
  preset = "tahun_kegiatan_peran",
  customTemplate = "{tahun}_{kegiatan}_{peran}",
  caseMode = "lower"
}) {
  const safeYear = sanitizeSegment(year) || (date ? String(date).slice(0, 4) : "");
  const safeDate = sanitizeSegment(date);
  const safeEvent = sanitizeSegment(event);
  const safeRole = sanitizeSegment(role);
  const safeOwner = sanitizeSegment(owner);

  const presetObj = FORMAT_PRESETS.find((p) => p.id === preset);
  const template =
    preset === "custom"
      ? customTemplate || "{tahun}_{kegiatan}_{peran}"
      : presetObj?.template || "{tahun}_{kegiatan}_{peran}";

  const tokens = {
    "{tahun}": safeYear,
    "{tanggal}": safeDate,
    "{kegiatan}": safeEvent,
    "{peran}": safeRole,
    "{nama}": safeOwner
  };

  let replaced = template;
  for (const [token, val] of Object.entries(tokens)) {
    replaced = replaced.split(token).join(val);
  }

  let cleaned = cleanSeparators(replaced);
  if (!cleaned) {
    cleaned = `sertifikat_${safeDate || new Date().toISOString().slice(0, 10)}`;
  }

  return applyCase(cleaned, caseMode);
}

/**
 * Menghasilkan daftar nama file final berdasarkan outputMode dan jumlah halaman.
 */
export function buildPlannedFiles(baseName, outputMode = "both", pageCount = 1) {
  const base = sanitizeSegment(baseName) || "sertifikat";
  const count = Math.max(1, Number(pageCount) || 1);
  const files = [];

  if (outputMode === "both" || outputMode === "jpg") {
    if (count === 1) {
      files.push({
        kind: "jpg",
        pageIndex: 0,
        fileName: `${base}.jpg`,
        mimeType: "image/jpeg"
      });
    } else {
      for (let i = 0; i < count; i += 1) {
        files.push({
          kind: "jpg",
          pageIndex: i,
          fileName: `${base}_${i + 1}.jpg`,
          mimeType: "image/jpeg"
        });
      }
    }
  }

  if (outputMode === "both" || outputMode === "pdf") {
    files.push({
      kind: "pdf",
      pageIndex: -1,
      fileName: `${base}.pdf`,
      mimeType: "application/pdf"
    });
  }

  return files;
}

export function buildSubfolderPath({
  subfolderMode = "none",
  year = "",
  owner = "",
  role = "",
  caseMode = "lower"
}) {
  const y = sanitizeSegment(year);
  const o = applyCase(sanitizeSegment(owner), caseMode);
  const r = applyCase(sanitizeSegment(role), caseMode);

  let parts = [];
  switch (subfolderMode) {
    case "year":
      parts = [y];
      break;
    case "owner":
      parts = [o];
      break;
    case "year_role":
      parts = [y, r];
      break;
    case "year_owner":
      parts = [y, o];
      break;
    default:
      parts = [];
      break;
  }

  return parts.filter(Boolean).join("/");
}
