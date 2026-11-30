export const FILTER_PRESETS = [
  { id: "magic", label: "Magic Scan" },
  { id: "original", label: "Asli" },
  { id: "bright", label: "Dokumen Cerah" },
  { id: "grayscale", label: "Abu-abu" },
  { id: "bw", label: "Hitam Putih" }
];

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(
        new Error(
          "Gambar gagal dibaca browser. Jika dari iPhone (HEIC), coba ubah format ke JPG/PNG atau ambil via kamera."
        )
      );
    img.src = src;
  });
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Gagal membaca file gambar."));
    reader.readAsDataURL(file);
  });
}

function canvasToBlob(canvas, mimeType = "image/jpeg", quality = 0.86) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Gagal mengonversi gambar ke JPEG."));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality
    );
  });
}

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

/**
 * Konvolusi sharpen 3x3 ringan untuk memperjelas teks sertifikat pada mode Magic Scan.
 */
function applyUnsharpMask(imageData, amount = 0.28) {
  const { width, height, data } = imageData;
  const copy = new Uint8ClampedArray(data);
  const w4 = width * 4;

  for (let y = 1; y < height - 1; y += 1) {
    const rowOffset = y * w4;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = rowOffset + x * 4;
      for (let c = 0; c < 3; c += 1) {
        const center = copy[idx + c];
        const neighbors =
          (copy[idx - 4 + c] +
            copy[idx + 4 + c] +
            copy[idx - w4 + c] +
            copy[idx + w4 + c]) *
          0.25;
        data[idx + c] = clampByte(center + (center - neighbors) * amount);
      }
    }
  }
}

/**
 * Menerapkan filter scan dokumen + penyesuaian brightness/contrast ke ImageData.
 */
function processImagePixels(ctx, width, height, { filter, brightness, contrast }) {
  const needsPixelPass =
    filter !== "original" || Number(brightness) !== 0 || Number(contrast) !== 0;

  if (!needsPixelPass) return;

  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  // Hitung percentile stretch otomatis untuk Magic Scan & Bright
  let low = 0;
  let high = 255;
  if (filter === "magic" || filter === "bright") {
    const hist = new Uint32Array(256);
    const step = Math.max(1, Math.floor((width * height) / 35000));
    let sampled = 0;
    for (let i = 0; i < data.length; i += 4 * step) {
      const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      hist[lum] += 1;
      sampled += 1;
    }
    const lowTarget = Math.floor(sampled * (filter === "magic" ? 0.015 : 0.01));
    const highTarget = Math.floor(sampled * (filter === "magic" ? 0.98 : 0.94));
    let acc = 0;
    for (let b = 0; b < 256; b += 1) {
      acc += hist[b];
      if (acc >= lowTarget) {
        low = b;
        break;
      }
    }
    acc = 0;
    for (let b = 0; b < 256; b += 1) {
      acc += hist[b];
      if (acc >= highTarget) {
        high = b;
        break;
      }
    }
    if (high - low < 40) {
      low = 0;
      high = 255;
    }
  }

  const rangeScale = high > low ? 255 / (high - low) : 1;
  const bOffset = Number(brightness) * 1.4;
  const cVal = Number(contrast) * 1.5;
  const cFactor = (259 * (cVal + 255)) / (255 * (259 - cVal));

  for (let i = 0; i < data.length; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    if (filter === "magic") {
      r = clampByte((r - low) * rangeScale);
      g = clampByte((g - low) * rangeScale);
      b = clampByte((b - low) * rangeScale);
      // Sedikit angkat area kertas terang tanpa memudarkan stempel/tanda tangan
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      if (lum > 185) {
        const boost = (lum - 185) * 0.35;
        r = clampByte(r + boost);
        g = clampByte(g + boost);
        b = clampByte(b + boost);
      }
    } else if (filter === "bright") {
      r = clampByte((r - low) * rangeScale + 10);
      g = clampByte((g - low) * rangeScale + 10);
      b = clampByte((b - low) * rangeScale + 10);
    } else if (filter === "grayscale") {
      let gray = (r * 77 + g * 150 + b * 29) >> 8;
      gray = clampByte((gray - 128) * 1.15 + 132);
      r = g = b = gray;
    } else if (filter === "bw") {
      const gray = (r * 77 + g * 150 + b * 29) >> 8;
      // Soft S-curve threshold dokumen agar tulisan tajam tanpa bergerigi parah
      let bwVal = (gray - 135) * 3.1 + 128;
      if (bwVal > 215) bwVal = 255;
      if (bwVal < 35) bwVal = 0;
      r = g = b = clampByte(bwVal);
    }

    if (bOffset !== 0) {
      r = clampByte(r + bOffset);
      g = clampByte(g + bOffset);
      b = clampByte(b + bOffset);
    }

    if (cVal !== 0) {
      r = clampByte(cFactor * (r - 128) + 128);
      g = clampByte(cFactor * (g - 128) + 128);
      b = clampByte(bFactorSafe(cFactor, b));
    }

    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }

  if (filter === "magic" && width * height <= 6_500_000) {
    applyUnsharpMask(imgData, 0.28);
  }

  ctx.putImageData(imgData, 0, 0);
}

function bFactorSafe(cFactor, b) {
  return clampByte(cFactor * (b - 128) + 128);
}

/**
 * Mengonversi gambar sumber (original atau hasil crop) ke canvas terkompresi + filter.
 */
export async function renderProcessedPage(
  page,
  { maxDimension = 2200, jpegQuality = 0.86 } = {}
) {
  const sourceUrl = page.croppedDataUrl || page.originalDataUrl;
  const img = await loadImage(sourceUrl);

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const maxSide = Math.max(srcW, srcH);
  const scale = maxSide > maxDimension ? maxDimension / maxSide : 1;

  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(img, 0, 0, outW, outH);

  processImagePixels(ctx, outW, outH, {
    filter: page.filter || "magic",
    brightness: page.brightness || 0,
    contrast: page.contrast || 0
  });

  const blob = await canvasToBlob(canvas, "image/jpeg", jpegQuality);
  const processedDataUrl = canvas.toDataURL("image/jpeg", jpegQuality);

  page.processedBlob = blob;
  page.processedDataUrl = processedDataUrl;
  page.width = outW;
  page.height = outH;
  page.sizeBytes = blob.size;

  return page;
}

export async function createPageFromFile(file, options = {}) {
  if (!file || !file.type.startsWith("image/")) {
    throw new Error("Pilih file gambar (JPG, PNG, WebP) atau ambil foto dari kamera.");
  }
  const originalDataUrl = await fileToDataUrl(file);
  return createPageFromDataUrl(originalDataUrl, options);
}

export async function createPageFromDataUrl(originalDataUrl, options = {}) {
  const page = {
    id: `pg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    originalDataUrl,
    croppedDataUrl: "",
    filter: options.filter || "magic",
    brightness: 0,
    contrast: 0,
    processedDataUrl: "",
    processedBlob: null,
    width: 0,
    height: 0,
    sizeBytes: 0
  };
  await renderProcessedPage(page, options);
  return page;
}

/**
 * Memutar gambar 90 derajat (kiri/kanan) pada source aktif (cropped jika ada, atau original).
 */
export async function rotatePageImage(page, degrees = 90, options = {}) {
  const sourceUrl = page.croppedDataUrl || page.originalDataUrl;
  const img = await loadImage(sourceUrl);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;

  const rad = ((degrees % 360) * Math.PI) / 180;
  const swap = Math.abs(degrees % 180) === 90;

  const canvas = document.createElement("canvas");
  canvas.width = swap ? h : w;
  canvas.height = swap ? w : h;

  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(rad);
  ctx.drawImage(img, -w / 2, -h / 2);

  const rotatedUrl = canvas.toDataURL("image/jpeg", 0.94);
  if (page.croppedDataUrl) {
    page.croppedDataUrl = rotatedUrl;
  } else {
    page.originalDataUrl = rotatedUrl;
  }

  await renderProcessedPage(page, options);
  return page;
}

/**
 * Wrapper aman untuk Cropper.js v1.6.x.
 */
export function createCropperInstance(imgElement, aspectRatio = NaN) {
  if (!window.Cropper) {
    throw new Error("Library Cropper.js belum termuat. Periksa koneksi internet Anda.");
  }
  return new window.Cropper(imgElement, {
    viewMode: 1,
    dragMode: "move",
    autoCropArea: 0.92,
    responsive: true,
    restore: false,
    guides: true,
    center: true,
    highlight: false,
    background: false,
    aspectRatio
  });
}

export async function exportCroppedDataUrl(cropperInstance) {
  if (!cropperInstance) {
    throw new Error("Mode crop belum aktif.");
  }
  const canvas = cropperInstance.getCroppedCanvas({
    maxWidth: 3200,
    maxHeight: 3200,
    fillColor: "#ffffff",
    imageSmoothingEnabled: true,
    imageSmoothingQuality: "high"
  });
  if (!canvas) {
    throw new Error("Area crop tidak valid.");
  }
  return canvas.toDataURL("image/jpeg", 0.95);
}

/**
 * Menggabungkan seluruh halaman menjadi 1 file PDF menggunakan jsPDF.
 */
export async function buildPdfBlob(pages, pdfPageMode = "fit") {
  if (!pages || pages.length === 0) {
    throw new Error("Belum ada halaman sertifikat untuk dibuat PDF.");
  }
  const jsPDF = window.jspdf?.jsPDF;
  if (!jsPDF) {
    throw new Error("Library jsPDF belum termuat. Periksa koneksi internet Anda.");
  }

  let doc = null;

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    const dataUrl = page.processedDataUrl || page.originalDataUrl;
    const wPx = page.width || 1600;
    const hPx = page.height || 1200;
    const isLandscape = wPx >= hPx;
    const orientation = isLandscape ? "landscape" : "portrait";

    if (pdfPageMode === "a4") {
      const pageW = isLandscape ? 297 : 210;
      const pageH = isLandscape ? 210 : 297;
      const margin = 6;
      const availW = pageW - margin * 2;
      const availH = pageH - margin * 2;
      const ratio = Math.min(availW / wPx, availH / hPx);
      const drawW = wPx * ratio;
      const drawH = hPx * ratio;
      const x = (pageW - drawW) / 2;
      const y = (pageH - drawH) / 2;

      if (i === 0) {
        doc = new jsPDF({ orientation, unit: "mm", format: "a4", compress: true });
      } else {
        doc.addPage("a4", orientation);
      }
      doc.addImage(dataUrl, "JPEG", x, y, drawW, drawH, undefined, "FAST");
    } else {
      // Mode "fit": ukuran halaman PDF mengikuti rasio asli sertifikat (sisi terpanjang 297mm)
      const longSideMm = 297;
      const scaleMm = longSideMm / Math.max(wPx, hPx);
      const pageW = Math.max(60, Math.round(wPx * scaleMm * 10) / 10);
      const pageH = Math.max(60, Math.round(hPx * scaleMm * 10) / 10);

      if (i === 0) {
        doc = new jsPDF({
          orientation,
          unit: "mm",
          format: [pageW, pageH],
          compress: true
        });
      } else {
        doc.addPage([pageW, pageH], orientation);
      }
      doc.addImage(dataUrl, "JPEG", 0, 0, pageW, pageH, undefined, "FAST");
    }
  }

  const blob = doc.output("blob");
  return {
    blob,
    sizeBytes: blob.size
  };
}

/**
 * Controller Kamera Live WebRTC (memerlukan HTTPS atau localhost).
 */
export async function startLiveCamera(videoEl, facingMode = "environment") {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      "Kamera Live membutuhkan HTTPS (atau localhost). Gunakan tombol 'Kamera HP' atau buka web via HTTPS."
    );
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: 1920 },
      height: { ideal: 1080 }
    },
    audio: false
  });
  videoEl.srcObject = stream;
  await videoEl.play();
  return stream;
}

export function stopLiveCamera(stream) {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

export function captureVideoFrame(videoEl) {
  const w = videoEl.videoWidth || 1280;
  const h = videoEl.videoHeight || 720;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(videoEl, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", 0.94);
}

export function formatBytes(bytes) {
  const num = Number(bytes) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${Math.round(num / 1024)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}
