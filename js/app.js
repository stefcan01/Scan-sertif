import {
  loadSettings,
  saveSettings,
  getEffectiveClientId,
  loadTheme,
  saveTheme,
  isFolderPinned,
  togglePinnedFolder,
  removePinnedFolder,
  getHistory,
  addHistoryItem,
  clearHistory,
  exportHistoryCsv
} from "./storage.js?v=26";
import {
  ROLE_CHIPS,
  FORMAT_PRESETS,
  buildBaseFilename,
  buildPlannedFiles,
  buildSubfolderPath
} from "./naming.js?v=26";
import {
  initAuth,
  signIn,
  signOut,
  getAuthState,
  getValidAccessToken
} from "./auth.js?v=26";
import {
  listSharedDrives,
  listFolders,
  listRecentFiles,
  resolveFolderById,
  createFolder,
  ensureSubfolderPath,
  uploadFileWithProgress
} from "./drive.js?v=26";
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
} from "./scanner.js?v=26";
import { createPerspectiveOverlay, warpPerspectiveDataUrl } from "./perspective.js?v=26";
import { renderPdfFileToDataUrls } from "./pdf-import.js?v=26";
import { extractCertificateMetadata, testGeminiConnection } from "./ai-ocr.js?v=26";
import { extractMetadataFromPdfText, extractMetadataOffline } from "./local-ocr.js?v=26";

const $ = (id) => document.getElementById(id);

const SUN_ICON_SVG =
  '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>';
const MOON_ICON_SVG = '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>';

const state = {
  settings: loadSettings(),
  pages: [],
  activePageIndex: 0,
  cropper: null,
  isCropMode: false,
  perspOverlay: null,
  isPerspMode: false,
  liveStream: null,
  facingMode: "environment",
  isUploading: false,
  deferredInstallPrompt: null,
  renderDebounceTimer: null,
  driveNav: {
    source: "sharedDrives",
    driveId: "",
    driveName: "",
    trail: [{ id: "", name: "Shared Drives" }]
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
  $("themeIcon").innerHTML = theme === "dark" ? SUN_ICON_SVG : MOON_ICON_SVG;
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
    $("accountAvatar").src = authState.profile.picture || "./assets/icon-192.png";
  }
}

function renderDestinationDisplay() {
  const dest = state.settings.destination;
  if (dest?.folderId) {
    const label = dest.path || dest.folderName || dest.folderId;
    $("destDisplayName").textContent = label;
  } else {
    $("destDisplayName").textContent = "Belum dipilih";
  }

  const pinned = isFolderPinned(state.settings, dest?.folderId);
  $("pinDestBtn").classList.toggle("btn-pin-active", pinned);
  $("pinDestBtn").disabled = !dest?.folderId;
  $("peekFilesBtn").disabled = !dest?.folderId;
  renderPinnedFolders();
}

function renderPinnedFolders() {
  const bar = $("pinnedFoldersBar");
  const list = state.settings.pinnedFolders || [];
  bar.innerHTML = "";
  bar.classList.toggle("hidden", list.length === 0);

  const activeId = state.settings.destination?.folderId || "";
  for (const fav of list) {
    const pill = document.createElement("div");
    pill.className = `pin-pill ${fav.folderId === activeId ? "active" : ""}`;

    const labelBtn = document.createElement("button");
    labelBtn.type = "button";
    labelBtn.className = "pin-pill-label";
    labelBtn.textContent = fav.folderName || fav.path;
    labelBtn.title = fav.path || fav.folderName;
    labelBtn.addEventListener("click", () => {
      state.settings = saveSettings({
        destination: {
          folderId: fav.folderId,
          folderName: fav.folderName,
          driveId: fav.driveId || "",
          driveName: fav.driveName || "",
          source: fav.source || "",
          path: fav.path || fav.folderName
        }
      });
      renderDestinationDisplay();
      showToast(`Tujuan: ${fav.folderName}`, "info");
    });

    const rmBtn = document.createElement("button");
    rmBtn.type = "button";
    rmBtn.className = "pin-pill-rm";
    rmBtn.textContent = "×";
    rmBtn.title = "Hapus pin";
    rmBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      state.settings = removePinnedFolder(fav.folderId);
      renderDestinationDisplay();
    });

    pill.append(labelBtn, rmBtn);
    bar.appendChild(pill);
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
    subNote.textContent = `Subfolder: /${subfolderPath}/`;
    subNote.classList.remove("hidden");
  } else {
    subNote.textContent = "";
    subNote.classList.add("hidden");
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

/* ==================== STUDIO, CROP & 4-SUDUT PERSPECTIVE ==================== */

function destroyActiveCropper() {
  if (state.cropper) {
    state.cropper.destroy();
    state.cropper = null;
  }
  state.isCropMode = false;
  $("cropTools").classList.add("hidden");
  if (!state.isPerspMode) {
    $("normalTools").classList.remove("hidden");
  }
}

function destroyActivePersp() {
  if (state.perspOverlay) {
    state.perspOverlay.destroy();
    state.perspOverlay = null;
  }
  state.isPerspMode = false;
  $("perspTools").classList.add("hidden");
  if (!state.isCropMode) {
    $("normalTools").classList.remove("hidden");
  }
}

function destroyEditOverlays() {
  destroyActiveCropper();
  destroyActivePersp();
}

function renderStudio() {
  const hasPages = state.pages.length > 0;
  $("dropzone").classList.toggle("hidden", hasPages);
  $("studioWrap").classList.toggle("hidden", !hasPages);
  $("pageCountBadge").textContent = `${state.pages.length} halaman`;

  if (!hasPages) {
    destroyEditOverlays();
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
    if (!state.isCropMode && !state.isPerspMode) {
      $("previewImage").src = active.processedDataUrl || active.originalDataUrl;
    }
    $("pageSizeMeta").textContent = `${active.width}×${active.height} • ${formatBytes(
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
  destroyEditOverlays();
  state.activePageIndex = index;
  renderStudio();
}

function removePage(index) {
  destroyEditOverlays();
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
  destroyEditOverlays();
  const [item] = state.pages.splice(from, 1);
  state.pages.splice(to, 0, item);
  state.activePageIndex = to;
  renderStudio();
}

function isPdfFile(file) {
  return (
    file?.type === "application/pdf" ||
    String(file?.name || "")
      .toLowerCase()
      .endsWith(".pdf")
  );
}

async function addFiles(fileList) {
  const files = Array.from(fileList || []).filter(
    (f) => f.type.startsWith("image/") || isPdfFile(f)
  );
  if (files.length === 0) {
    showToast("Pilih file gambar (JPG/PNG/WebP) atau PDF.", "error");
    return;
  }

  destroyEditOverlays();
  const opts = getProcessOptions();

  for (const file of files) {
    try {
      if (isPdfFile(file)) {
        showToast(`Membaca PDF "${file.name}"...`, "info");
        const { pages: pdfPages, truncated } = await renderPdfFileToDataUrls(file, {
          maxPages: 10,
          maxDim: opts.maxDimension
        });
        for (const item of pdfPages) {
          const page = await createPageFromDataUrl(item.dataUrl, { ...opts, filter: "original" });
          page.pdfText = item.pdfText || "";
          state.pages.push(page);
          state.activePageIndex = state.pages.length - 1;
        }
        if (truncated) {
          showToast("PDF memiliki >10 halaman; hanya 10 halaman pertama yang dimuat.", "info");
        }
      } else {
        const page = await createPageFromFile(file, { ...opts, filter: "magic" });
        state.pages.push(page);
        state.activePageIndex = state.pages.length - 1;
      }
    } catch (err) {
      showToast(err.message, "error");
    }
  }
  renderStudio();
}

async function handleFilterChange(filterId) {
  const active = getActivePage();
  if (!active || state.isCropMode || state.isPerspMode) return;
  active.filter = filterId;
  await renderProcessedPage(active, getProcessOptions());
  renderStudio();
}

function scheduleActivePageRender() {
  clearTimeout(state.renderDebounceTimer);
  state.renderDebounceTimer = setTimeout(async () => {
    const active = getActivePage();
    if (!active || state.isCropMode || state.isPerspMode) return;
    await renderProcessedPage(active, getProcessOptions());
    renderStudio();
  }, 120);
}

function enterCropMode() {
  const active = getActivePage();
  if (!active) return;
  destroyEditOverlays();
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
      destroyEditOverlays();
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
    showToast("Area berhasil di-crop.", "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

function enterPerspMode() {
  const active = getActivePage();
  if (!active) return;
  destroyEditOverlays();
  state.isPerspMode = true;
  $("normalTools").classList.add("hidden");
  $("perspTools").classList.remove("hidden");

  const img = $("previewImage");
  img.src = active.croppedDataUrl || active.originalDataUrl;

  const initOverlay = () => {
    img.onload = null;
    state.perspOverlay = createPerspectiveOverlay($("studioStage"), img);
  };

  if (img.complete && img.naturalWidth > 0) {
    requestAnimationFrame(initOverlay);
  } else {
    img.onload = initOverlay;
  }
}

async function applyPerspMode() {
  const active = getActivePage();
  if (!active || !state.perspOverlay) return;
  const corners = state.perspOverlay.getCorners();
  const btn = $("perspApplyBtn");
  btn.disabled = true;
  btn.textContent = "Memproses...";
  try {
    const srcUrl = active.croppedDataUrl || active.originalDataUrl;
    const warpedUrl = await warpPerspectiveDataUrl(srcUrl, corners, 2400);
    active.croppedDataUrl = warpedUrl;
    destroyActivePersp();
    await renderProcessedPage(active, getProcessOptions());
    renderStudio();
    showToast("Sudut kertas berhasil diluruskan.", "success");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Luruskan";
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
    showToast("Scan atau masukkan sertifikat dulu.", "error");
    return;
  }

  const key = state.settings.geminiApiKey;
  const selectedModel = state.settings.geminiModel || "auto";
  const pdfText = String(active.pdfText || "").trim();
  const hasPdfText = pdfText.length >= 30;
  const useLocalOnly = selectedModel === "local" || !key;

  const btn = $("aiFillBtn");
  const labelSpan = btn.querySelector("span");
  btn.disabled = true;
  if (labelSpan) {
    labelSpan.textContent = useLocalOnly ? (hasPdfText ? "Baca PDF..." : "OCR Lokal...") : "Membaca AI...";
  }

  try {
    const imgUrl = active.processedDataUrl || active.originalDataUrl;
    let result = null;
    let usedFallback = false;
    let fallbackReason = "";

    if (!useLocalOnly) {
      try {
        result = await extractCertificateMetadata(imgUrl, key, selectedModel, { pdfText });
      } catch (err) {
        if (!err?.isTransient) {
          throw err;
        }
        usedFallback = true;
        fallbackReason = err.message;
      }
    } else {
      usedFallback = true;
    }

    if (!result) {
      if (hasPdfText) {
        result = extractMetadataFromPdfText(pdfText);
      } else {
        result = await extractMetadataOffline(imgUrl, (pct) => {
          if (labelSpan) labelSpan.textContent = `OCR ${pct}%`;
        });
      }
    }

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
    if (usedFallback && fallbackReason) {
      showToast(`${fallbackReason} Pakai ${result.usedModel}.`, "info");
    } else {
      showToast(`Detail dibaca (${result.usedModel}).`, "success");
    }
  } catch (err) {
    showToast(`Auto-isi gagal: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
    if (labelSpan) labelSpan.textContent = "Auto-Isi AI";
  }
}

/* ==================== GOOGLE DRIVE BROWSER & PEEK ==================== */

async function ensureAuthTokenOrPrompt() {
  const clientId = getEffectiveClientId(state.settings);
  if (!clientId) {
    openSettingsModal();
    throw new Error("Isi Google OAuth Client ID di Pengaturan dulu.");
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
        ? "Dibagikan"
        : "Drive Saya";
  state.driveNav.trail = [{ id: "", name: rootLabel }];

  document.querySelectorAll("[data-drive-tab]").forEach((btn) => {
    btn.classList.toggle("btn-primary", btn.dataset.driveTab === source);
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
  $("driveCurrentSelectionText").textContent = canSelect ? currentCrumb.name : "";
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
      listEl.innerHTML = `<div class="dest-sub" style="padding:1rem;text-align:center;">Belum ada subfolder.</div>`;
      return;
    }

    for (const item of rows) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "folder-row";
      btn.innerHTML = `
        <span class="folder-row-left">
          <svg class="icon" viewBox="0 0 24 24"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/></svg>
          <span class="folder-row-name"></span>
        </span>
        <span class="dest-sub">›</span>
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
    showToast("Masukkan nama folder baru.", "error");
    return;
  }
  const current = state.driveNav.trail[state.driveNav.trail.length - 1];
  const parentId = current?.id || (state.driveNav.source === "myDrive" ? "root" : "");
  if (!parentId) {
    showToast("Buka Shared Drive dulu.", "error");
    return;
  }

  try {
    const token = await ensureAuthTokenOrPrompt();
    await createFolder(token, name, parentId);
    $("newFolderNameInput").value = "";
    showToast(`Folder "${name}" dibuat.`, "success");
    await loadCurrentDriveFolderList();
  } catch (err) {
    showToast(err.message, "error");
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
  showToast(`Tujuan: ${path}`, "success");
}

async function handleApplyPasteFolder() {
  const raw = $("pasteFolderInput").value.trim();
  if (!raw) {
    showToast("Tempel link atau ID folder Drive.", "error");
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

async function openPeekFilesModal() {
  const dest = state.settings.destination;
  if (!dest?.folderId) {
    showToast("Pilih folder tujuan terlebih dahulu.", "info");
    return;
  }
  $("peekFilesTitle").textContent = `Isi: ${dest.folderName || dest.path || "Folder"}`;
  $("peekFilesModal").classList.remove("hidden");
  await loadPeekFiles();
}

async function loadPeekFiles() {
  const dest = state.settings.destination;
  const listEl = $("peekFilesList");
  listEl.innerHTML = `<div class="dest-sub" style="padding:1rem;text-align:center;">Memuat daftar file...</div>`;

  try {
    const token = await ensureAuthTokenOrPrompt();
    const files = await listRecentFiles(token, {
      parentId: dest.folderId,
      driveId: dest.driveId || "",
      pageSize: 12
    });
    listEl.innerHTML = "";

    if (files.length === 0) {
      listEl.innerHTML = `<div class="dest-sub" style="padding:1rem;text-align:center;">Folder ini masih kosong.</div>`;
      return;
    }

    for (const file of files) {
      const row = document.createElement("div");
      row.className = "recent-file-row";

      const info = document.createElement("div");
      info.className = "recent-file-info";

      const nameEl = document.createElement("div");
      nameEl.className = "recent-file-name";
      nameEl.textContent = file.name;

      const metaEl = document.createElement("div");
      metaEl.className = "dest-sub";
      const mod = file.modifiedTime ? new Date(file.modifiedTime).toLocaleDateString("id-ID") : "";
      const sz = file.size ? formatBytes(Number(file.size)) : "";
      metaEl.textContent = [sz, mod].filter(Boolean).join(" • ");

      info.append(nameEl, metaEl);

      const link = document.createElement("a");
      link.className = "btn btn-sm";
      link.href = file.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Buka";

      row.append(info, link);
      listEl.appendChild(row);
    }
  } catch (err) {
    listEl.innerHTML = `<div class="dest-sub" style="padding:1rem;color:var(--danger);">${err.message}</div>`;
  }
}

/* ==================== BUILD OUTPUTS, UPLOAD & LOCAL DOWNLOAD ==================== */

async function prepareArtifacts() {
  if (state.isCropMode && state.cropper) {
    await applyCropMode();
  }
  if (state.isPerspMode && state.perspOverlay) {
    await applyPerspMode();
  }
  if (state.pages.length === 0) {
    throw new Error("Scan atau pilih minimal 1 halaman terlebih dahulu.");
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
      return { ...plan, blob: pdfData.blob };
    }
    const page = state.pages[plan.pageIndex];
    return { ...plan, blob: page.processedBlob };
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
    showToast(`Menyimpan ${artifacts.length} file...`, "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function handleUploadToDrive() {
  if (state.isUploading) return;
  if (state.pages.length === 0) {
    showToast("Scan atau pilih sertifikat terlebih dahulu.", "error");
    return;
  }

  const dest = state.settings.destination;
  if (!dest?.folderId) {
    showToast("Pilih folder tujuan Shared Drive dulu.", "error");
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
      link.textContent = "Buka ↗";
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

    showToast("Berhasil diupload ke Drive!", "success");
  } catch (err) {
    showToast(`Upload gagal: ${err.message}`, "error");
  } finally {
    state.isUploading = false;
    $("uploadDriveBtn").disabled = false;
    $("mobileUploadBtn").disabled = false;
  }
}

function resetForNextCertificate() {
  destroyEditOverlays();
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
  $("settingGeminiModelSelect").value = state.settings.geminiModel || "auto";
  $("testAiStatus").textContent = "";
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
  showToast("Pengaturan disimpan.", "success");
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
    const when = entry.uploadedAt ? new Date(entry.uploadedAt).toLocaleString("id-ID") : "";
    const top = document.createElement("div");
    top.style.fontWeight = "700";
    top.style.fontSize = "0.85rem";
    top.textContent = entry.baseName || "Sertifikat";

    const meta = document.createElement("div");
    meta.className = "history-meta";
    meta.textContent = `${when} • ${entry.destinationPath || "Drive"}${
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
      a.textContent = f.name;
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

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    $("installPwaBtn").classList.remove("hidden");
  });

  $("installPwaBtn").addEventListener("click", async () => {
    const promptEvt = state.deferredInstallPrompt;
    if (!promptEvt) return;
    promptEvt.prompt();
    await promptEvt.userChoice;
    state.deferredInstallPrompt = null;
    $("installPwaBtn").classList.add("hidden");
  });

  $("loginBtn").addEventListener("click", async () => {
    try {
      const clientId = getEffectiveClientId(state.settings);
      if (!clientId) {
        openSettingsModal();
        showToast("Isi Google Client ID di Pengaturan dulu.", "info");
        return;
      }
      await signIn({ selectAccount: true, clientId });
      showToast("Login Google berhasil.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  $("switchAccountBtn").addEventListener("click", async () => {
    try {
      await signIn({ selectAccount: true, clientId: getEffectiveClientId(state.settings) });
      showToast("Akun diganti.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  $("logoutBtn").addEventListener("click", () => {
    signOut();
    showToast("Keluar dari akun Google.", "info");
  });

  $("bannerOpenSettingsBtn").addEventListener("click", openSettingsModal);
  $("settingsBtn").addEventListener("click", openSettingsModal);
  $("closeSettingsModalBtn").addEventListener("click", closeSettingsModal);
  $("cancelSettingsBtn").addEventListener("click", closeSettingsModal);
  $("saveSettingsBtn").addEventListener("click", handleSaveSettings);

  $("testAiBtn").addEventListener("click", async () => {
    const key = $("settingGeminiKeyInput").value.trim();
    const model = $("settingGeminiModelSelect").value;
    const statusEl = $("testAiStatus");
    if (model === "local") {
      statusEl.textContent = "Mode OCR Lokal aktif (offline, tanpa Gemini).";
      return;
    }
    const btn = $("testAiBtn");
    btn.disabled = true;
    statusEl.textContent = "Menguji koneksi ke Google AI...";
    try {
      const res = await testGeminiConnection(key, model);
      if (res.ok) {
        statusEl.textContent = `OK: ${res.model} (${res.latencyMs} ms)`;
      } else {
        statusEl.textContent = `Gagal: ${res.error}`;
      }
    } finally {
      btn.disabled = false;
    }
  });

  $("copyOriginBtn").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      showToast("Origin disalin.", "success");
    } catch {
      showToast("Salin manual origin yang tampil.", "info");
    }
  });

  $("historyBtn").addEventListener("click", openHistoryModal);
  $("closeHistoryModalBtn").addEventListener("click", closeHistoryModal);
  $("historySearchInput").addEventListener("input", renderHistoryList);
  $("exportHistoryCsvBtn").addEventListener("click", exportHistoryCsv);
  $("clearHistoryBtn").addEventListener("click", () => {
    if (confirm("Hapus semua riwayat upload?")) {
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

  $("enterPerspBtn").addEventListener("click", enterPerspMode);
  $("perspApplyBtn").addEventListener("click", applyPerspMode);
  $("perspCancelBtn").addEventListener("click", () => {
    destroyActivePersp();
    renderStudio();
  });
  $("perspResetBtn").addEventListener("click", () => state.perspOverlay?.reset());

  $("rotateLeftBtn").addEventListener("click", async () => {
    const active = getActivePage();
    if (!active || state.isCropMode || state.isPerspMode) return;
    await rotatePageImage(active, -90, getProcessOptions());
    renderStudio();
  });
  $("rotateRightBtn").addEventListener("click", async () => {
    const active = getActivePage();
    if (!active || state.isCropMode || state.isPerspMode) return;
    await rotatePageImage(active, 90, getProcessOptions());
    renderStudio();
  });
  $("resetPageBtn").addEventListener("click", async () => {
    const active = getActivePage();
    if (!active || state.isCropMode || state.isPerspMode) return;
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
      showToast("Login Google dulu.", "info");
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

  // Drive Browser, Pin & Peek
  $("browseDriveBtn").addEventListener("click", openDriveBrowserModal);
  $("closeDriveModalBtn").addEventListener("click", closeDriveBrowserModal);
  $("cancelDriveModalBtn").addEventListener("click", closeDriveBrowserModal);
  $("selectCurrentFolderBtn").addEventListener("click", commitSelectedFolderFromBrowser);
  $("createDriveFolderBtn").addEventListener("click", handleCreateFolderInBrowser);
  $("applyPasteFolderBtn").addEventListener("click", handleApplyPasteFolder);

  $("pinDestBtn").addEventListener("click", () => {
    const dest = state.settings.destination;
    if (!dest?.folderId) return;
    const wasPinned = isFolderPinned(state.settings, dest.folderId);
    state.settings = togglePinnedFolder(dest);
    renderDestinationDisplay();
    showToast(wasPinned ? "Pin dihapus." : "Folder dipin sebagai favorit.", "info");
  });

  $("peekFilesBtn").addEventListener("click", openPeekFilesModal);
  $("closePeekFilesModalBtn").addEventListener("click", () => $("peekFilesModal").classList.add("hidden"));
  $("refreshPeekFilesBtn").addEventListener("click", loadPeekFiles);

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

  navigator.serviceWorker
    .register("./sw.js?v=26")
    .then((reg) => reg.update().catch(() => {}))
    .catch(() => {});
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
