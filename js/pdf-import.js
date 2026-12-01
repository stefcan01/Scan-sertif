const PDF_WORKER_URL =
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";

/**
 * Mengonversi file PDF e-sertifikat menjadi array gambar JPEG data URL (maks 10 halaman)
 * agar bisa diedit, di-crop, dan diupload sebagai JPG + PDF rapi.
 */
export async function renderPdfFileToDataUrls(
  file,
  { maxPages = 10, maxDim = 2200, onPageProgress } = {}
) {
  const pdfjsLib = window.pdfjsLib;
  if (!pdfjsLib) {
    throw new Error("Library PDF.js belum termuat. Periksa koneksi internet lalu muat ulang halaman.");
  }

  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;
  }

  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  const pdf = await loadingTask.promise;

  const totalPages = pdf.numPages || 0;
  const limit = Math.min(totalPages, maxPages);
  const dataUrls = [];

  for (let pageNum = 1; pageNum <= limit; pageNum += 1) {
    if (typeof onPageProgress === "function") {
      onPageProgress(pageNum, limit);
    }

    const page = await pdf.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const longestSide = Math.max(baseViewport.width, baseViewport.height, 1);
    const scale = Math.min(3.5, Math.max(1.5, maxDim / longestSide));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);

    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;
    dataUrls.push(canvas.toDataURL("image/jpeg", 0.94));
  }

  return {
    dataUrls,
    totalPages,
    truncated: totalPages > maxPages
  };
}
