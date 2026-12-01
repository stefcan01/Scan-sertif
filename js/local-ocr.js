const TESSERACT_CDN = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";

let tesseractPromise = null;

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractPromise) return tesseractPromise;

  tesseractPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TESSERACT_CDN;
    script.async = true;
    script.onload = () => {
      if (window.Tesseract) {
        resolve(window.Tesseract);
      } else {
        tesseractPromise = null;
        reject(new Error("OCR lokal gagal dimuat."));
      }
    };
    script.onerror = () => {
      tesseractPromise = null;
      reject(new Error("Gagal mengunduh library OCR lokal (periksa koneksi internet)."));
    };
    document.head.appendChild(script);
  });

  return tesseractPromise;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Gambar gagal diproses untuk OCR lokal."));
    img.src = src;
  });
}

async function preprocessImageForOcr(imageDataUrl, maxDim = 1800) {
  const img = await loadImage(imageDataUrl);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const scale = Math.max(w, h) > maxDim ? maxDim / Math.max(w, h) : 1;

  const outW = Math.max(1, Math.round(w * scale));
  const outH = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(img, 0, 0, outW, outH);

  const imgData = ctx.getImageData(0, 0, outW, outH);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const gray = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    const boosted = Math.max(0, Math.min(255, ((gray - 128) * 1.35 + 132) | 0));
    d[i] = d[i + 1] = d[i + 2] = boosted;
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL("image/png");
}

const MONTHS = {
  januari: "01", january: "01", jan: "01",
  februari: "02", february: "02", feb: "02",
  maret: "03", march: "03", mar: "03",
  april: "04", apr: "04",
  mei: "05", may: "05",
  juni: "06", june: "06", jun: "06",
  juli: "07", july: "07", jul: "07",
  agustus: "08", august: "08", agust: "08", agu: "08", aug: "08",
  september: "09", sep: "09", sept: "09",
  oktober: "10", october: "10", okt: "10", oct: "10",
  november: "11", nov: "11",
  desember: "12", december: "12", des: "12", dec: "12"
};

const ROLE_PATTERNS = [
  { regex: /\b(peserta|participant|attendee)\b/i, value: "peserta" },
  { regex: /\b(pembicara|speaker|keynote)\b/i, value: "pembicara" },
  { regex: /\b(narasumber|resource\s*person)\b/i, value: "narasumber" },
  { regex: /\b(moderator)\b/i, value: "moderator" },
  { regex: /\b(panitia|committee|organizer)\b/i, value: "panitia" },
  { regex: /\b(instruktur|instructor|trainer|fasilitator|facilitator)\b/i, value: "instruktur" },
  { regex: /\b(juara\s*[123i]+|winner|champion|best\s+presenter)\b/i, value: "juara" }
];

const EVENT_KEYWORDS =
  /\b(acls|atls|bls|perki|idi|ppds|pelatihan|workshop|seminar|webinar|simposium|symposium|kursus|course|training|konferensi|conference|kongres|congress|kuliah|bootcamp|sertifikasi|certification|cardiac|life\s+support)\b/i;

function stripEventPrefixes(str) {
  return String(str || "")
    .replace(
      /^(?:telah\s+mengikuti|mengikuti|atas\s+partisipasinya\s+dalam|dalam\s+kegiatan|sebagai\s+peserta\s+(?:dalam|pada)|has\s+completed|for\s+participating\s+in|in\s+the)\s+/i,
      ""
    )
    .replace(/^[-:.\s"]+|[-:.\s"]+$/g, "")
    .trim();
}

/**
 * Mengekstrak tanggal, tahun, kegiatan, peran, dan nama dari teks mentah sertifikat.
 */
export function parseCertificateText(rawText) {
  const text = String(rawText || "");
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length >= 2);

  // 1. Tanggal & Tahun
  let tanggal = "";
  let tahun = "";

  const dmyWordMatch = text.match(
    /\b(\d{1,2})\s+(januari|january|jan|februari|february|feb|maret|march|mar|april|apr|mei|may|juni|june|jun|juli|july|jul|agustus|august|agust|agu|aug|september|sept|sep|oktober|october|okt|oct|november|nov|desember|december|des|dec)[,\s]+(20\d{2})\b/i
  );
  if (dmyWordMatch) {
    const dd = dmyWordMatch[1].padStart(2, "0");
    const mm = MONTHS[dmyWordMatch[2].toLowerCase()] || "";
    const yyyy = dmyWordMatch[3];
    if (mm) tanggal = `${yyyy}-${mm}-${dd}`;
    tahun = yyyy;
  } else {
    const mdyWordMatch = text.match(
      /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\s+(\d{1,2})[,\s]+(20\d{2})\b/i
    );
    if (mdyWordMatch) {
      const mm = MONTHS[mdyWordMatch[1].toLowerCase()] || "";
      const dd = mdyWordMatch[2].padStart(2, "0");
      const yyyy = mdyWordMatch[3];
      if (mm) tanggal = `${yyyy}-${mm}-${dd}`;
      tahun = yyyy;
    } else {
      const isoMatch = text.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])\b/);
      if (isoMatch) {
        tanggal = `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`;
        tahun = isoMatch[1];
      } else {
        const dmyNum = text.match(/\b(0?[1-9]|[12]\d|3[01])[-/](0?[1-9]|1[0-2])[-/](20\d{2})\b/);
        if (dmyNum) {
          tanggal = `${dmyNum[3]}-${dmyNum[2].padStart(2, "0")}-${dmyNum[1].padStart(2, "0")}`;
          tahun = dmyNum[3];
        }
      }
    }
  }

  if (!tahun) {
    const yearMatches = text.match(/\b(20[1-3]\d)\b/g);
    if (yearMatches && yearMatches.length > 0) {
      tahun = yearMatches[yearMatches.length - 1];
    }
  }

  // 2. Peran
  let peran = "";
  for (const rule of ROLE_PATTERNS) {
    if (rule.regex.test(text)) {
      peran = rule.value;
      break;
    }
  }

  // 3. Nama Pemilik
  let nama = "";
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const inlineMatch = line.match(
      /(?:diberikan\s+kepada|kepada|awarded\s+to|presented\s+to|certify\s+that)\s*:?\s*(.+)$/i
    );
    if (inlineMatch && inlineMatch[1].trim().length >= 3) {
      nama = inlineMatch[1].trim();
      break;
    }
    if (/(?:diberikan\s+kepada|kepada|awarded\s+to|presented\s+to|certify\s+that)\s*:?$/i.test(line)) {
      if (lines[i + 1]) {
        nama = lines[i + 1];
        break;
      }
    }
  }
  if (!nama) {
    const titleLine = lines.find((l) => /\b(dr\.|drg\.|ns\.|apt\.|prof\.)\s+[a-z]/i.test(l));
    if (titleLine) nama = titleLine;
  }

  // 4. Nama Kegiatan (termasuk menggabungkan baris judul + penyelenggara singkat bila berurutan)
  let kegiatan = "";
  let bestScore = -1;
  let bestIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (nama && line === nama) continue;
    if (/^(sertifikat|certificate|piagam|nomor|no\.|skp|kementerian)/i.test(line) && line.length < 28) {
      continue;
    }

    let score = 0;
    if (EVENT_KEYWORDS.test(line)) score += 5;
    if (i > 0 && /(?:mengikuti|dalam\s+kegiatan|attended|completion\s+of|on)\s*:?$/i.test(lines[i - 1])) {
      score += 4;
    }
    if (line.length >= 5 && line.length <= 75) score += 1;

    if (score > bestScore && score >= 4) {
      bestScore = score;
      bestIdx = i;
      kegiatan = line;
    }
  }

  if (bestIdx >= 0 && lines[bestIdx + 1]) {
    const nextLine = lines[bestIdx + 1];
    if (
      nextLine.length >= 3 &&
      nextLine.length <= 28 &&
      (EVENT_KEYWORDS.test(nextLine) || /^[A-Z0-9\s.&/-]{3,28}$/.test(nextLine)) &&
      !/\b20\d{2}\b/.test(nextLine) &&
      !ROLE_PATTERNS.some((r) => r.regex.test(nextLine))
    ) {
      kegiatan = `${kegiatan} ${nextLine}`;
    }
  }

  return {
    tahun,
    tanggal,
    kegiatan: stripEventPrefixes(kegiatan).slice(0, 90),
    peran,
    nama: nama.replace(/^[-:.\s]+|[-:.\s]+$/g, "").slice(0, 70)
  };
}

export function extractMetadataFromPdfText(pdfText) {
  const parsed = parseCertificateText(pdfText);
  return {
    ...parsed,
    usedModel: "Teks PDF (Instan)"
  };
}

/**
 * Menjalankan OCR offline langsung di browser memakai Tesseract.js (tanpa API cloud).
 */
export async function extractMetadataOffline(imageDataUrl, onProgress) {
  if (!imageDataUrl) {
    throw new Error("Scan atau pilih foto sertifikat terlebih dahulu.");
  }

  const [Tesseract, ocrInputUrl] = await Promise.all([
    loadTesseract(),
    preprocessImageForOcr(imageDataUrl, 1800)
  ]);

  const logger = (m) => {
    if (m?.status === "recognizing text" && typeof onProgress === "function") {
      onProgress(Math.round((m.progress || 0) * 100));
    }
  };

  let result;
  try {
    result = await Tesseract.recognize(ocrInputUrl, "ind+eng", { logger });
  } catch {
    result = await Tesseract.recognize(ocrInputUrl, "eng", { logger });
  }

  const parsed = parseCertificateText(result?.data?.text || "");
  return {
    ...parsed,
    usedModel: "OCR Lokal"
  };
}
