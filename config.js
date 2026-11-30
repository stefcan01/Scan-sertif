/**
 * CertiScan Drive - Konfigurasi Default Tim / Organisasi
 *
 * Isi nilai di bawah ini jika ingin men-deploy aplikasi untuk satu tim/organisasi
 * agar pengguna tidak perlu mengisi Google Client ID atau folder default satu per satu.
 * Semua pengaturan tetap bisa diubah per-browser melalui menu Pengaturan di aplikasi.
 */
window.APP_CONFIG = {
  // Google OAuth 2.0 Web Client ID (dari Google Cloud Console -> APIs & Services -> Credentials)
  googleClientId: "384887700319-c0arf3t9i46ni2kfgi2lhhg5lvu2ol77.apps.googleusercontent.com",

  // Opsional: ID Shared Drive atau Folder tujuan default
  defaultFolderId: "",
  defaultFolderName: "",
  defaultDriveId: "",

  // Default penamaan: menghasilkan format seperti "2026_acls perki_peserta"
  defaultFormatPreset: "tahun_kegiatan_peran",
  defaultCaseMode: "lower", // "lower" | "original" | "upper"

  // Default output: "both" (JPG + PDF), "pdf", atau "jpg"
  defaultOutputMode: "both",
  defaultPdfPageMode: "fit", // "fit" | "a4"

  // Model Gemini default untuk fitur Auto-Isi AI (opsional)
  defaultGeminiModel: "gemini-2.5-flash"
};
