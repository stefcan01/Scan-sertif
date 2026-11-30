import {
  loadSettings,
  saveSettings,
  getEffectiveClientId,
  loadTheme,
  saveTheme,
  getHistory,
  addHistoryItem,
  clearHistory,
  exportHistoryCsv
} from "./storage.js";
import {
  ROLE_CHIPS,
  FORMAT_PRESETS,
  buildBaseFilename,
  buildPlannedFiles,
  buildSubfolderPath
} from "./naming.js";
import {
  initAuth,
  signIn,
  signOut,
  getAuthState,
  getValidAccessToken
} from "./auth.js";
import {
  listSharedDrives,
  listFolders,
  resolveFolderById,
  createFolder,
  ensureSubfolderPath,
  uploadFileWithProgress
} from "./drive.js";
import {
  FILTER_PRESETS,
  createPageFromFile,
  createPageFromDataUrl,
  renderProcessedPage,
  rotatePageImage,
  createCropperInstance,
  exportCroppedDataUrl,
  buildPdfBlob,
  startLiveCamera,
  stopLiveCamera,
  captureVideoFrame,
  formatBytes
} from "./scanner.js";
import { extractCertificateMetadata } from "./ai-ocr.js";

const $ = (id) => document.getElementById(id);

const state = {
  settings: loadSettings(),
  pages: [],
  activePageIndex: 0,
  cropper: null,
  isCropMode: false,
  liveStream: null,
  facingMode: "environment",
  isUploading: false,
  renderDebounceTimer: null,
  driveNav: {
    source: "sharedDrives",
    driveId: "",
    driveName: "",
    trail: [{ id: "", name: "Shared Drives" }],
    items: []
  }
};

function showToast(message, type = "info") {
  const stack = $("toastStack");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
}

function getActivePage() {
  return state.pages[state.activePageIndex] || null;
}

function getProcessOptions() {
  return {
    maxDimension: Number($("maxDimSelect").value) || state.settings.maxDimension || 2200,
    jpegQuality: (Number($("qualityRange").value) || 86) / 100
  };
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  $("themeToggleBtn").textContent = theme === "dark" ? "☀️" : "🌙";
  saveTheme(theme);
}

function syncSetupBanner() {
  const hasClientId = Boolean(getEffectiveClientId(state.settings));
  $("setupBanner").classList.toggle("hidden", hasClientId);
}

function renderAuthUI(authState) {
  const signedIn = authState?.signedIn;
  $("loginBtn").classList.toggle("hidden", signedIn);
  $("accountPill").classList.toggle("hidden", !signedIn);
  if (signedIn && authState.profile) {
    $("accountName").textContent = authState.profile.name || authState.profile.email;
    $("accountAvatar").src = authState.profile.picture || "./assets/icon.svg";
  }
}

function renderDestinationDisplay() {
  const dest = state.settings.destination;
  if (dest?.folderId) {
    const label = dest.path || dest.folderName || dest.folderId;
    const prefix = dest.driveId ? "Shared Drive: " : "Folder: ";
    $("destDisplayName").textContent = `${prefix}${label}`;
  } else {
    $("destDisplayName").textContent = "Belum dipilih (pilih atau tempel link folder)";
  }
}

function populateStaticSelectors() {
  const presetSelect = $("formatPresetSelect");
  presetSelect.innerHTML = "";
  for (const preset of FORMAT_PRESETS) {
    const opt = document.createElement("option");
    opt.value = preset.id;
    opt.textContent = preset.label;
    presetSelect.appendChild(opt);
  }

  const filterWrap = $("filterPills");
  filterWrap.innerHTML = "";
  for (const f of FILTER_PRESETS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pill-btn";
    btn.dataset.filter = f.id;
    btn.textContent = f.label;
    btn.addEventListener("click", () => handleFilterChange(f.id));
    filterWrap.appendChild(btn);
  }

  const chipsWrap = $("roleChips");
  chipsWrap.innerHTML = "";
  for (const role of ROLE_CHIPS) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.dataset.role = role;
    chip.textContent = role;
    chip.addEventListener("click", () => {
      $("certRoleInput").value = role;
      refreshNamingPreview();
    });
    chipsWrap.appendChild(chip);
  }
}

function applySavedSettingsToForm() {
  const s = state.settings;
  const today = new Date();
  const yyyy = String(today.getFullYear());
  const mm = String(today.getMonth() + 1).padStart(2, "0");
  const dd = String(today.getDate()).padStart(2, "0");

  if (!$("certDateInput").value) {
    $("certDateInput").value = `${yyyy}-${mm}-${dd}`;
  }
  if (!$("certYearInput").value) {
    $("certYearInput").value = yyyy;
  }

  $("certOwnerInput").value = s.ownerName || "";
  $("formatPresetSelect").value = s.formatPreset || "tahun_kegiatan_peran";
  $("customTemplateInput").value = s.customTemplate || "{tahun}_{kegiatan}_{peran}";
  $("caseModeSelect").value = s.caseMode || "lower";
  $("subfolderModeSelect").value = s.subfolderMode || "none";
  $("pdfPageModeSelect").value = s.pdfPageMode || "fit";
  $("overwriteCheckbox").checked = Boolean(s.overwriteExisting);

  const qualPct = Math.round((s.jpegQuality || 0.86) * 100);
  $("qualityRange").value = String(qualPct);
  $("qualityVal").textContent = `${qualPct}%`;
  $("maxDimSelect").value = String(s.maxDimension || 2200);

  updateOutputSegmented(s.outputMode || "both");
  $("customTemplateField").classList.toggle("hidden", $("formatPresetSelect").value !== "custom");
  renderDestinationDisplay();
  syncSetupBanner();
}

function updateOutputSegmented(mode) {
  state.settings = saveSettings({ outputMode: mode });
  document.querySelectorAll("#outputModeSeg .seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.output === mode);
  });
  refreshNamingPreview();
}

function getNamingInputs() {
  const date = $("certDateInput").value;
  const year = $("certYearInput").value.trim() || (date ? date.slice(0, 4) : "");
  const event = $("certEventInput").value;
  const role = $("certRoleInput").value;
  const owner = $("certOwnerInput").value;
  const preset = $("formatPresetSelect").value;
  const customTemplate = $("customTemplateInput").value;
  const caseMode = $("caseModeSelect").value;
  const subfolderMode = $("subfolderModeSelect").value;
  const outputMode = state.settings.outputMode || "both";

  const baseName = buildBaseFilename({
    date,
    year,
    event,
    role,
    owner,
    preset,
    customTemplate,
    caseMode
  });

  const subfolderPath = buildSubfolderPath({
    subfolderMode,
    year,
    owner,
    role,
    caseMode
  });

  const plannedFiles = buildPlannedFiles(baseName, outputMode, state.pages.length || 1);

  return {
    date,
    year,
    event,
    role,
    owner,
    baseName,
    subfolderPath,
    plannedFiles
  };
}

function refreshNamingPreview() {
  const { role, subfolderPath, plannedFiles } = getNamingInputs();

  document.querySelectorAll("#roleChips .chip").forEach((chip) => {
    chip.classList.toggle("active", chip.dataset.role === role.trim().toLowerCase());
  });

  const subNote = $("subfolderPreviewNote");
  if (subfolderPath) {
    subNote.textContent = `Subfolder otomatis: /${subfolderPath}/`;
  } else {
    subNote.textContent = "Disimpan langsung di folder tujuan";
  }

  const list = $("plannedFilesList");
  list.innerHTML = "";
  for (const item of plannedFiles) {
    const row = document.createElement("div");
    row.className = "file-tag";
    const nameSpan = document.createElement("span");
    nameSpan.textContent = item.fileName;
    const badge = document.createElement("span");
    badge.className = `ext-badge ${item.kind === "pdf" ? "ext-pdf" : "ext-jpg"}`;
    badge.textContent = item.kind.toUpperCase();
    row.append(nameSpan, badge);
    list.appendChild(row);
  }
}

/* ==================== STUDIO & CROP ==================== */

function destroyActiveCropper() {
  if (state.cropper) {
    state.cropper.destroy();
    state.cropper = null;
  }
  state.isCropMode = false;
  $("normalTools").classList.remove("hidden");
  $("cropTools").classList.add("hidden");
}

function renderStudio() {
  const hasPages = state.pages.length > 0;
  $("dropzone").classList.toggle("hidden", hasPages);
  $("studioWrap").classList.toggle("hidden", !hasPages);
  $("pageCountBadge").textContent = `${state.pages.length} halaman`;

  if (!hasPages) {
    destroyActiveCropper();
    refreshNamingPreview();
    return;
  }

  if (state.activePageIndex >= state.pages.length) {
    state.activePageIndex = state.pages.length - 1;
  }

  const strip = $("pageStrip");
  strip.innerHTML = "";
  state.pages.forEach((pg, idx) => {
    const thumb = document.createElement("div");
    thumb.className = `page-thumb ${idx === state.activePageIndex ? "active" : ""}`;
    const img = document.createElement("img");
    img.src = pg.processedDataUrl || pg.originalDataUrl;
    img.alt = `Halaman ${idx + 1}`;
    const num = document.createElement("span");
    num.className = "page-thumb-num";
    num.textContent = String(idx + 1);
    const del = document.createElement("button");
    del.type = "button";
    del.className = "page-thumb-del";
    del.textContent = "×";
    del.title = "Hapus halaman";
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      removePage(idx);
    });
    thumb.addEventListener("click", () => selectPage(idx));
    thumb.append(img, num, del);
    strip.appendChild(thumb);
  });

  const active = getActivePage();
  if (active) {
    if (!state.isCropMode) {
      $("previewImage").src = active.processedDataUrl || active.originalDataUrl;
    }
    $("pageSizeMeta").textContent = `${active.width}×${active.height} px • ${formatBytes(
      active.sizeBytes
    )}`;
    $("brightnessRange").value = String(active.brightness || 0);
    $("brightnessVal").textContent = String(active.brightness || 0);
    $("contrastRange").value = String(active.contrast || 0);
    $("contrastVal").textContent = String(active.contrast || 0);

    document.querySelectorAll("#filterPills .pill-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.filter === active.filter);
    });
  }

  refreshNamingPreview();
}

function selectPage(index) {
  if (index < 0 || index >= state.pages.length) return;
  destroyActiveCropper();
  state.activePageIndex = index;
  renderStudio();
}

function removePage(index) {
  destroyActiveCropper();
  state.pages.splice(index, 1);
  if (state.activePageIndex >= state.pages.length) {
    state.activePageIndex = Math.max(0, state.pages.length - 1);
  }
  renderStudio();
}

function moveActivePage(delta) {
  const from = state.activePageIndex;
  const to = from + delta;
  if (to < 0 || to >= state.pages.length) return;
  destroyActiveCropper();
  const [item] = state.pages.splice(from, 1);
  state.pages.splice(to, 0, item);
  state.activePageIndex = to;
  renderStudio();
}

async function addFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/"));
  if (files.length === 0) {
    showToast("Pilih file gambar (JPG, PNG, WebP).", "error");
    return;
  }

  destroyActiveCropper();
  const opts = getProcessOptions();
  for (const file of files) {
    try {
      const page = await createPageFromFile(file, { ...opts, filter: "magic" });
      state.pages.push(page);
      state.activePageIndex = state.pages.length - 1;
    } catch (err) {
      showToast(err.message, "error");
    }
  }
  renderStudio();
}

async function handleFilterChange(filterId) {
  const active = getActivePage();
  if (!active || state.isCropMode) return;
  active.filter = filterId;
  await renderProcessedPage(active, getProcessOptions());
  renderStudio();
}

function scheduleActivePageRender() {
  clearTimeout(state.renderDebounceTimer);
  state.renderDebounceTimer = setTimeout(async () => {
    const active = getActivePage();
    if (!active || state.isCropMode) return;
    await renderProcessedPage(active, getProcessOptions());
    renderStudio();
  }, 120);
}

function enterCropMode() {
  const active = getActivePage();
  if (!active) return;
  destroyActiveCropper();
  state.isCropMode = true;
  $("normalTools").classList.add("hidden");
  $("cropTools").classList.remove("hidden");

  const img = $("previewImage");
  img.src = active.croppedDataUrl || active.originalDataUrl;
  img.onload = () => {
    img.onload = null;
    try {
      state.cropper = createCropperInstance(img, NaN);
    } catch (err) {
      showToast(err.message, "error");
      destroyActiveCropper();
      renderStudio();
    }
  };
}

async function applyCropMode() {
  const active = getActivePage();
  if (!active || !state.cropper) return;
  try {
    active.croppedDataUrl = await exportCroppedDataUrl(state.cropper);
    destroyActiveCropper();
    await renderProcessedPage(active, getProcessOptions());
    renderStudio();
    showToast("Area sertifikat berhasil di-crop.", "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

/* ==================== LIVE CAMERA ==================== */

async function openLiveCamera() {
  $("cameraModal").classList.remove("hidden");
  try {
    stopLiveCamera(state.liveStream);
    state.liveStream = await startLiveCamera($("cameraVideo"), state.facingMode);
  } catch (err) {
    closeLiveCamera();
    showToast(err.message, "error");
  }
}

function closeLiveCamera() {
  stopLiveCamera(state.liveStream);
  state.liveStream = null;
  $("cameraVideo").srcObject = null;
  $("cameraModal").classList.add("hidden");
}

/* ==================== GEMINI AI AUTO-FILL ==================== */

async function handleAiAutoFill() {
  const active = getActivePage();
  if (!active) {
    showToast("Scan atau masukkan foto sertifikat dulu sebelum Auto-Isi AI.", "error");
    return;
  }
  const key = state.settings.geminiApiKey;
  if (!key) {
    showToast("Isi Gemini API Key dulu di menu Pengaturan.", "error");
    openSettingsModal();
    return;
  }

  const btn = $("aiFillBtn");
  const prevText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "⏳ Membaca AI...";

  try {
    const imgUrl = active.processedDataUrl || active.originalDataUrl;
    const result = await extractCertificateMetadata(imgUrl, key, state.settings.geminiModel);

    if (result.tanggal) {
      $("certDateInput").value = result.tanggal;
      $("certYearInput").value = result.tanggal.slice(0, 4);
    } else if (result.tahun) {
      $("certYearInput").value = result.tahun;
    }
    if (result.kegiatan) $("certEventInput").value = result.kegiatan;
    if (result.peran) $("certRoleInput").value = result.peran;
    if (result.nama && !$("certOwnerInput").value.trim()) {
      $("certOwnerInput").value = result.nama;
      state.settings = saveSettings({ ownerName: result.nama });
    }

    refreshNamingPreview();
    showToast("Detail sertifikat berhasil dibaca AI! Periksa kembali sebelum upload.", "success");
  } catch (err) {
    showToast(`AI Auto-Isi gagal: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = prevText;
  }
}

/* ==================== GOOGLE DRIVE / SHARED DRIVE BROWSER ==================== */

async function ensureAuthTokenOrPrompt() {
  const clientId = getEffectiveClientId(state.settings);
  if (!clientId) {
    openSettingsModal();
    throw new Error("Isi Google OAuth Client ID di Pengaturan terlebih dahulu.");
  }
  return getValidAccessToken(clientId);
}

async function openDriveBrowserModal() {
  try {
    await ensureAuthTokenOrPrompt();
  } catch (err) {
    showToast(err.message, "error");
    return;
  }

  $("driveModal").classList.remove("hidden");
  await switchDriveTab("sharedDrives");
}

function closeDriveBrowserModal() {
  $("driveModal").classList.add("hidden");
}

async function switchDriveTab(source) {
  state.driveNav.source = source;
  state.driveNav.driveId = "";
  state.driveNav.driveName = "";
  const rootLabel =
    source === "sharedDrives"
      ? "Shared Drives"
      : source === "sharedWithMe"
        ? "Dibagikan ke Saya"
        : "Drive Saya";
  state.driveNav.trail = [{ id: "", name: rootLabel }];

  document.querySelectorAll("[data-drive-tab]").forEach((btn) => {
    const active = btn.dataset.driveTab === source;
    btn.classList.toggle("btn-primary", active);
  });

  await loadCurrentDriveFolderList();
}

function renderDriveBreadcrumbs() {
  const box = $("driveBreadcrumbs");
  box.innerHTML = "";
  state.driveNav.trail.forEach((crumb, index) => {
    if (index > 0) {
      const sep = document.createElement("span");
      sep.textContent = "›";
      box.appendChild(sep);
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "crumb-btn";
    btn.textContent = crumb.name;
    btn.addEventListener("click", async () => {
      state.driveNav.trail = state.driveNav.trail.slice(0, index + 1);
      if (index === 0 && state.driveNav.source === "sharedDrives") {
        state.driveNav.driveId = "";
        state.driveNav.driveName = "";
      }
      await loadCurrentDriveFolderList();
    });
    box.appendChild(btn);
  });

  const currentCrumb = state.driveNav.trail[state.driveNav.trail.length - 1];
  const canSelect =
    state.driveNav.source === "myDrive" ||
    (state.driveNav.source === "sharedDrives" && Boolean(state.driveNav.driveId)) ||
    (state.driveNav.source === "sharedWithMe" && Boolean(currentCrumb?.id));

  $("selectCurrentFolderBtn").disabled = !canSelect;
  $("createDriveFolderBtn").disabled = !canSelect;
  $("driveCurrentSelectionText").textContent = canSelect
    ? `Dipilih: ${currentCrumb.name}`
    : "Pilih Shared Drive atau buka folder dulu";
}

async function loadCurrentDriveFolderList() {
  renderDriveBreadcrumbs();
  const listEl = $("driveFolderList");
  listEl.innerHTML = `<div class="dest-sub" style="padding:1rem;text-align:center;">Memuat folder...</div>`;

  try {
    const token = await ensureAuthTokenOrPrompt();
    const { source, driveId, trail } = state.driveNav;
    const current = trail[trail.length - 1];
    let rows = [];

    if (source === "sharedDrives" && !driveId) {
      const drives = await listSharedDrives(token);
      rows = drives.map((d) => ({ id: d.id, name: d.name, isSharedDriveRoot: true, driveId: d.id }));
    } else {
      const folders = await listFolders(token, {
        source,
        parentId: current.id,
        driveId
      });
      rows = folders.map((f) => ({
        id: f.id,
        name: f.name,
        driveId: f.driveId || driveId
      }));
    }

    listEl.innerHTML = "";
    if (rows.length === 0) {
      listEl.innerHTML = `<div class="dest-sub" style="padding:1rem;text-align:center;">Belum ada subfolder di sini. Klik "Pilih Folder Ini" atau buat folder baru di bawah.</div>`;
      return;
    }

    for (const item of rows) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "folder-row";
      btn.innerHTML = `
        <span class="folder-row-left">
          <span>${item.isSharedDriveRoot ? "🏢" : "📁"}</span>
          <span class="folder-row-name"></span>
        </span>
        <span class="dest-sub">Buka ›</span>
      `;
      btn.querySelector(".folder-row-name").textContent = item.name;
      btn.addEventListener("click", async () => {
        if (item.isSharedDriveRoot) {
          state.driveNav.driveId = item.id;
          state.driveNav.driveName = item.name;
        } else if (item.driveId) {
          state.driveNav.driveId = item.driveId;
        }
        state.driveNav.trail.push({ id: item.id, name: item.name });
        await loadCurrentDriveFolderList();
      });
      listEl.appendChild(btn);
    }
  } catch (err) {
    listEl.innerHTML = `<div class="dest-sub" style="padding:1rem;color:var(--danger);">${err.message}</div>`;
  }
}

async function handleCreateFolderInBrowser() {
  const name = $("newFolderNameInput").value.trim();
  if (!name) {
    showToast("Masukkan nama folder baru terlebih dahulu.", "error");
    return;
  }
  const current = state.driveNav.trail[state.driveNav.trail.length - 1];
  const parentId = current?.id || (state.driveNav.source === "myDrive" ? "root" : "");
  if (!parentId) {
    showToast("Buka Shared Drive dulu sebelum membuat folder.", "error");
    return;
  }

  try {
    const token = await ensureAuthTokenOrPrompt();
    await createFolder(token, name, parentId);
    $("newFolderNameInput").value = "";
    showToast(`Folder "${name}" berhasil dibuat.`, "success");
    await loadCurrentDriveFolderList();
  } catch (err) {
    showToast(`Gagal membuat folder: ${err.message}`, "error");
  }
}

function commitSelectedFolderFromBrowser() {
  const trail = state.driveNav.trail;
  const current = trail[trail.length - 1];
  const folderId = current?.id || (state.driveNav.source === "myDrive" ? "root" : "");
  if (!folderId) return;

  const path = trail
    .slice(state.driveNav.source === "sharedDrives" ? 1 : 0)
    .map((t) => t.name)
    .join(" / ");

  state.settings = saveSettings({
    destination: {
      folderId,
      folderName: current.name,
      driveId: state.driveNav.driveId || "",
      driveName: state.driveNav.driveName || "",
      source: state.driveNav.source,
      path
    }
  });
  renderDestinationDisplay();
  closeDriveBrowserModal();
  showToast(`Tujuan disimpan: ${path}`, "success");
}

async function handleApplyPasteFolder() {
  const raw = $("pasteFolderInput").value.trim();
  if (!raw) {
    showToast("Tempel link atau ID folder Shared Drive dulu.", "error");
    return;
  }
  try {
    const token = await ensureAuthTokenOrPrompt();
    const resolved = await resolveFolderById(token, raw);
    state.settings = saveSettings({
      destination: {
        folderId: resolved.folderId,
        folderName: resolved.folderName,
        driveId: resolved.driveId,
        driveName: resolved.driveId ? resolved.folderName : "",
        source: resolved.source,
        path: resolved.folderName
      }
    });
    $("pasteFolderInput").value = "";
    renderDestinationDisplay();
    showToast(`Folder ditemukan: ${resolved.folderName}`, "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

/* ==================== BUILD OUTPUTS, UPLOAD & LOCAL DOWNLOAD ==================== */

async function prepareArtifacts() {
  if (state.isCropMode && state.cropper) {
    await applyCropMode();
  }
  if (state.pages.length === 0) {
    throw new Error("Scan atau pilih minimal 1 foto sertifikat terlebih dahulu.");
  }

  const opts = getProcessOptions();
  for (const page of state.pages) {
    if (!page.processedBlob) {
      await renderProcessedPage(page, opts);
    }
  }

  const naming = getNamingInputs();
  const outputMode = state.settings.outputMode || "both";
  const pdfPageMode = $("pdfPageModeSelect").value || "fit";

  let pdfData = null;
  if (outputMode === "both" || outputMode === "pdf") {
    pdfData = await buildPdfBlob(state.pages, pdfPageMode);
  }

  const artifacts = naming.plannedFiles.map((plan) => {
    if (plan.kind === "pdf") {
      return {
        ...plan,
        blob: pdfData.blob
      };
    }
    const page = state.pages[plan.pageIndex];
    return {
      ...plan,
      blob: page.processedBlob
    };
  });

  return { naming, artifacts };
}

function triggerBlobDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function handleLocalDownload() {
  try {
    const { artifacts } = await prepareArtifacts();
    artifacts.forEach((item, idx) => {
      setTimeout(() => triggerBlobDownload(item.blob, item.fileName), idx * 220);
    });
    showToast(`Menyimpan ${artifacts.length} file ke perangkat...`, "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function handleUploadToDrive() {
  if (state.isUploading) return;
  if (state.pages.length === 0) {
    showToast("Scan atau pilih foto sertifikat terlebih dahulu.", "error");
    return;
  }

  const dest = state.settings.destination;
  if (!dest?.folderId) {
    showToast("Pilih folder tujuan Shared Drive terlebih dahulu.", "error");
    await openDriveBrowserModal();
    return;
  }

  state.isUploading = true;
  $("uploadDriveBtn").disabled = true;
  $("mobileUploadBtn").disabled = true;
  $("uploadResultCard").classList.add("hidden");

  const progressList = $("uploadProgressList");
  progressList.innerHTML = "";
  progressList.classList.remove("hidden");

  try {
    const token = await ensureAuthTokenOrPrompt();
    const { naming, artifacts } = await prepareArtifacts();

    let targetFolderId = dest.folderId;
    if (naming.subfolderPath) {
      targetFolderId = await ensureSubfolderPath(
        token,
        dest.folderId,
        naming.subfolderPath,
        dest.driveId || ""
      );
    }

    const overwrite = $("overwriteCheckbox").checked;
    const uploadedResults = [];

    for (const item of artifacts) {
      const row = document.createElement("div");
      row.className = "progress-item";
      row.innerHTML = `
        <div class="progress-head">
          <span class="progress-name"></span>
          <span class="progress-pct">0%</span>
        </div>
        <div class="progress-track"><div class="progress-fill"></div></div>
      `;
      row.querySelector(".progress-name").textContent = item.fileName;
      const pctEl = row.querySelector(".progress-pct");
      const fillEl = row.querySelector(".progress-fill");
      progressList.appendChild(row);

      const res = await uploadFileWithProgress(token, {
        blob: item.blob,
        fileName: item.fileName,
        mimeType: item.mimeType,
        parentId: targetFolderId,
        driveId: dest.driveId || "",
        overwrite,
        onProgress: (pct) => {
          pctEl.textContent = `${pct}%`;
          fillEl.style.width = `${pct}%`;
        }
      });

      uploadedResults.push({
        id: res.id,
        name: res.name || item.fileName,
        webViewLink:
          res.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(res.id)}/view`,
        replaced: Boolean(res.replaced)
      });
    }

    const linksBox = $("uploadResultLinks");
    linksBox.innerHTML = "";
    for (const file of uploadedResults) {
      const itemEl = document.createElement("div");
      itemEl.className = "result-link-item";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = file.replaced ? `${file.name} (diperbarui)` : file.name;
      const link = document.createElement("a");
      link.href = file.webViewLink;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Buka di Drive ↗";
      itemEl.append(nameSpan, link);
      linksBox.appendChild(itemEl);
    }
    $("uploadResultCard").classList.remove("hidden");

    const authProfile = getAuthState().profile;
    addHistoryItem({
      baseName: naming.baseName,
      year: naming.year,
      date: naming.date,
      event: naming.event,
      role: naming.role,
      owner: naming.owner,
      destinationPath: naming.subfolderPath
        ? `${dest.path || dest.folderName}/${naming.subfolderPath}`
        : dest.path || dest.folderName,
      userEmail: authProfile?.email || "",
      files: uploadedResults
    });

    showToast("Sertifikat berhasil diupload ke Shared Drive!", "success");
  } catch (err) {
    showToast(`Upload gagal: ${err.message}`, "error");
  } finally {
    state.isUploading = false;
    $("uploadDriveBtn").disabled = false;
    $("mobileUploadBtn").disabled = false;
  }
}

function resetForNextCertificate() {
  destroyActiveCropper();
  state.pages = [];
  state.activePageIndex = 0;
  $("certEventInput").value = "";
  $("uploadProgressList").classList.add("hidden");
  $("uploadProgressList").innerHTML = "";
  $("uploadResultCard").classList.add("hidden");
  renderStudio();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* ==================== SETTINGS & HISTORY MODALS ==================== */

function openSettingsModal() {
  $("settingClientIdInput").value = state.settings.googleClientId || "";
  $("settingGeminiKeyInput").value = state.settings.geminiApiKey || "";
  $("settingGeminiModelSelect").value = state.settings.geminiModel || "gemini-2.5-flash";
  $("currentOriginCode").textContent = window.location.origin;
  $("settingsModal").classList.remove("hidden");
}

function closeSettingsModal() {
  $("settingsModal").classList.add("hidden");
}

function handleSaveSettings() {
  const clientId = $("settingClientIdInput").value.trim();
  const geminiApiKey = $("settingGeminiKeyInput").value.trim();
  const geminiModel = $("settingGeminiModelSelect").value;

  state.settings = saveSettings({
    googleClientId: clientId,
    geminiApiKey,
    geminiModel
  });

  initAuth(getEffectiveClientId(state.settings), renderAuthUI);
  syncSetupBanner();
  closeSettingsModal();
  showToast("Pengaturan berhasil disimpan.", "success");
}

function renderHistoryList() {
  const query = $("historySearchInput").value.trim().toLowerCase();
  const all = getHistory();
  const filtered = query
    ? all.filter((item) =>
        [item.baseName, item.event, item.role, item.owner, item.year, item.destinationPath]
          .join(" ")
          .toLowerCase()
          .includes(query)
      )
    : all;

  const box = $("historyList");
  box.innerHTML = "";
  if (filtered.length === 0) {
    box.innerHTML = `<div class="dest-sub" style="padding:1rem;text-align:center;">Belum ada riwayat upload.</div>`;
    return;
  }

  for (const entry of filtered) {
    const card = document.createElement("div");
    card.className = "history-item";
    const when = entry.uploadedAt
      ? new Date(entry.uploadedAt).toLocaleString("id-ID")
      : "";
    const top = document.createElement("div");
    top.style.fontWeight = "700";
    top.style.fontSize = "0.86rem";
    top.textContent = entry.baseName || "Sertifikat";

    const meta = document.createElement("div");
    meta.className = "history-meta";
    meta.textContent = `${when} • ${entry.destinationPath || "Shared Drive"}${
      entry.userEmail ? ` • ${entry.userEmail}` : ""
    }`;

    const links = document.createElement("div");
    links.className = "chips-row";
    for (const f of entry.files || []) {
      const a = document.createElement("a");
      a.className = "btn btn-sm";
      a.href = f.webViewLink || "#";
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = `📄 ${f.name}`;
      links.appendChild(a);
    }

    card.append(top, meta, links);
    box.appendChild(card);
  }
}

function openHistoryModal() {
  renderHistoryList();
  $("historyModal").classList.remove("hidden");
}

function closeHistoryModal() {
  $("historyModal").classList.add("hidden");
}

/* ==================== WIRING EVENTS & INIT ==================== */

function bindEvents() {
  $("themeToggleBtn").addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "dark" ? "light" : "dark");
  });

  $("loginBtn").addEventListener("click", async () => {
    try {
      const clientId = getEffectiveClientId(state.settings);
      if (!clientId) {
        openSettingsModal();
        showToast("Isi Google Client ID di Pengaturan terlebih dahulu.", "info");
        return;
      }
      await signIn({ selectAccount: true, clientId });
      showToast("Login Google berhasil!", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  $("switchAccountBtn").addEventListener("click", async () => {
    try {
      await signIn({ selectAccount: true, clientId: getEffectiveClientId(state.settings) });
      showToast("Akun Google berhasil diganti.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  $("logoutBtn").addEventListener("click", () => {
    signOut();
    showToast("Berhasil keluar dari akun Google.", "info");
  });

  $("bannerOpenSettingsBtn").addEventListener("click", openSettingsModal);
  $("settingsBtn").addEventListener("click", openSettingsModal);
  $("closeSettingsModalBtn").addEventListener("click", closeSettingsModal);
  $("cancelSettingsBtn").addEventListener("click", closeSettingsModal);
  $("saveSettingsBtn").addEventListener("click", handleSaveSettings);

  $("copyOriginBtn").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      showToast("Origin berhasil disalin!", "success");
    } catch {
      showToast("Salin manual teks origin yang tampil.", "info");
    }
  });

  $("historyBtn").addEventListener("click", openHistoryModal);
  $("closeHistoryModalBtn").addEventListener("click", closeHistoryModal);
  $("historySearchInput").addEventListener("input", renderHistoryList);
  $("exportHistoryCsvBtn").addEventListener("click", exportHistoryCsv);
  $("clearHistoryBtn").addEventListener("click", () => {
    if (confirm("Hapus semua riwayat upload di browser ini?")) {
      clearHistory();
      renderHistoryList();
      showToast("Riwayat dihapus.", "info");
    }
  });

  // Capture inputs
  $("nativeCamBtn").addEventListener("click", () => $("nativeCamInput").click());
  $("galleryBtn").addEventListener("click", () => $("galleryInput").click());
  $("addMorePageBtn").addEventListener("click", () => $("galleryInput").click());
  $("liveCamBtn").addEventListener("click", openLiveCamera);

  $("nativeCamInput").addEventListener("change", (e) => {
    addFiles(e.target.files);
    e.target.value = "";
  });
  $("galleryInput").addEventListener("change", (e) => {
    addFiles(e.target.files);
    e.target.value = "";
  });

  const dropzone = $("dropzone");
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("drag-over");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag-over"));
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("drag-over");
    addFiles(e.dataTransfer?.files);
  });

  // Live Camera Modal
  $("closeCameraModalBtn").addEventListener("click", closeLiveCamera);
  $("switchCameraBtn").addEventListener("click", async () => {
    state.facingMode = state.facingMode === "environment" ? "user" : "environment";
    await openLiveCamera();
  });
  $("capturePhotoBtn").addEventListener("click", async () => {
    const dataUrl = captureVideoFrame($("cameraVideo"));
    closeLiveCamera();
    const page = await createPageFromDataUrl(dataUrl, {
      ...getProcessOptions(),
      filter: "magic"
    });
    state.pages.push(page);
    state.activePageIndex = state.pages.length - 1;
    renderStudio();
  });

  // Page & Studio tools
  $("moveLeftBtn").addEventListener("click", () => moveActivePage(-1));
  $("moveRightBtn").addEventListener("click", () => moveActivePage(1));
  $("enterCropBtn").addEventListener("click", enterCropMode);
  $("cropApplyBtn").addEventListener("click", applyCropMode);
  $("cropCancelBtn").addEventListener("click", () => {
    destroyActiveCropper();
    renderStudio();
  });
  $("cropFreeBtn").addEventListener("click", () => state.cropper?.setAspectRatio(NaN));
  $("cropLandscapeBtn").addEventListener("click", () => state.cropper?.setAspectRatio(297 / 210));
  $("cropPortraitBtn").addEventListener("click", () => state.cropper?.setAspectRatio(210 / 297));

  $("rotateLeftBtn").addEventListener("click", async () => {
    const active = getActivePage();
    if (!active || state.isCropMode) return;
    await rotatePageImage(active, -90, getProcessOptions());
    renderStudio();
  });
  $("rotateRightBtn").addEventListener("click", async () => {
    const active = getActivePage();
    if (!active || state.isCropMode) return;
    await rotatePageImage(active, 90, getProcessOptions());
    renderStudio();
  });
  $("resetPageBtn").addEventListener("click", async () => {
    const active = getActivePage();
    if (!active || state.isCropMode) return;
    active.croppedDataUrl = "";
    active.filter = "magic";
    active.brightness = 0;
    active.contrast = 0;
    await renderProcessedPage(active, getProcessOptions());
    renderStudio();
  });

  $("brightnessRange").addEventListener("input", (e) => {
    const active = getActivePage();
    if (!active) return;
    active.brightness = Number(e.target.value);
    $("brightnessVal").textContent = e.target.value;
    scheduleActivePageRender();
  });
  $("contrastRange").addEventListener("input", (e) => {
    const active = getActivePage();
    if (!active) return;
    active.contrast = Number(e.target.value);
    $("contrastVal").textContent = e.target.value;
    scheduleActivePageRender();
  });
  $("qualityRange").addEventListener("input", (e) => {
    const val = Number(e.target.value);
    $("qualityVal").textContent = `${val}%`;
    state.settings = saveSettings({ jpegQuality: val / 100 });
    scheduleActivePageRender();
  });
  $("maxDimSelect").addEventListener("change", (e) => {
    state.settings = saveSettings({ maxDimension: Number(e.target.value) });
    scheduleActivePageRender();
  });

  // Naming & metadata form
  $("certDateInput").addEventListener("change", (e) => {
    if (e.target.value) {
      $("certYearInput").value = e.target.value.slice(0, 4);
    }
    refreshNamingPreview();
  });
  $("certYearInput").addEventListener("input", refreshNamingPreview);
  $("certEventInput").addEventListener("input", refreshNamingPreview);
  $("certRoleInput").addEventListener("input", refreshNamingPreview);
  $("certOwnerInput").addEventListener("input", (e) => {
    state.settings = saveSettings({ ownerName: e.target.value });
    refreshNamingPreview();
  });

  $("useGoogleNameBtn").addEventListener("click", () => {
    const profile = getAuthState().profile;
    if (!profile?.name) {
      showToast("Login Google dulu untuk mengambil nama akun.", "info");
      return;
    }
    $("certOwnerInput").value = profile.name;
    state.settings = saveSettings({ ownerName: profile.name });
    refreshNamingPreview();
  });

  $("formatPresetSelect").addEventListener("change", (e) => {
    const val = e.target.value;
    state.settings = saveSettings({ formatPreset: val });
    $("customTemplateField").classList.toggle("hidden", val !== "custom");
    refreshNamingPreview();
  });
  $("customTemplateInput").addEventListener("input", (e) => {
    state.settings = saveSettings({ customTemplate: e.target.value });
    refreshNamingPreview();
  });
  $("caseModeSelect").addEventListener("change", (e) => {
    state.settings = saveSettings({ caseMode: e.target.value });
    refreshNamingPreview();
  });
  $("subfolderModeSelect").addEventListener("change", (e) => {
    state.settings = saveSettings({ subfolderMode: e.target.value });
    refreshNamingPreview();
  });
  $("pdfPageModeSelect").addEventListener("change", (e) => {
    state.settings = saveSettings({ pdfPageMode: e.target.value });
  });
  $("overwriteCheckbox").addEventListener("change", (e) => {
    state.settings = saveSettings({ overwriteExisting: e.target.checked });
  });

  document.querySelectorAll("#outputModeSeg .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => updateOutputSegmented(btn.dataset.output));
  });

  // AI OCR
  $("aiFillBtn").addEventListener("click", handleAiAutoFill);

  // Drive Browser
  $("browseDriveBtn").addEventListener("click", openDriveBrowserModal);
  $("closeDriveModalBtn").addEventListener("click", closeDriveBrowserModal);
  $("cancelDriveModalBtn").addEventListener("click", closeDriveBrowserModal);
  $("selectCurrentFolderBtn").addEventListener("click", commitSelectedFolderFromBrowser);
  $("createDriveFolderBtn").addEventListener("click", handleCreateFolderInBrowser);
  $("applyPasteFolderBtn").addEventListener("click", handleApplyPasteFolder);

  document.querySelectorAll("[data-drive-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchDriveTab(btn.dataset.driveTab));
  });

  // Actions
  $("uploadDriveBtn").addEventListener("click", handleUploadToDrive);
  $("mobileUploadBtn").addEventListener("click", handleUploadToDrive);
  $("downloadLocalBtn").addEventListener("click", handleLocalDownload);
  $("mobileDownloadBtn").addEventListener("click", handleLocalDownload);
  $("scanNextBtn").addEventListener("click", resetForNextCertificate);
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  const isSecure =
    window.location.protocol === "https:" ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1";
  if (!isSecure) return;

  navigator.serviceWorker.register("./sw.js").catch(() => {
    // Silent fallback if SW registration fails
  });
}

function bootstrap() {
  applyTheme(loadTheme());
  populateStaticSelectors();
  applySavedSettingsToForm();
  initAuth(getEffectiveClientId(state.settings), renderAuthUI);
  bindEvents();
  renderStudio();
  registerServiceWorker();
}

bootstrap();
