const DEPRECATED_MODELS = new Set([
  "gemini-2.0-flash",
  "gemini-1.5-flash",
  "gemini-1.5-pro"
]);

const PREFERRED_FLASH_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-3.8-flash"
];

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Gambar gagal diproses untuk AI OCR."));
    img.src = src;
  });
}

async function downscaleForAi(dataUrl, maxDim = 1024) {
  const img = await loadImage(dataUrl);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const scale = Math.max(w, h) > maxDim ? maxDim / Math.max(w, h) : 1;

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const jpegUrl = canvas.toDataURL("image/jpeg", 0.82);
  return jpegUrl.split(",")[1];
}

function shouldTryNextModel(status, message) {
  return (
    status === 404 ||
    status === 429 ||
    status === 500 ||
    status === 503 ||
    /no longer available|not found|deprecated|not supported|high demand|overloaded|unavailable|try again later|rate limit|quota|resource exhausted/i.test(
      String(message || "")
    )
  );
}

function isHighDemandError(status, message) {
  return (
    status === 429 ||
    status === 503 ||
    /high demand|overloaded|unavailable|try again later|rate limit|quota|resource exhausted/i.test(
      String(message || "")
    )
  );
}

function isRateLimitError(status, message) {
  return status === 429 || /rate limit|quota|resource exhausted/i.test(String(message || ""));
}

async function discoverFlashModels(apiKey) {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
    );
    if (!res.ok) return [];
    const data = await res.json();
    const models = Array.isArray(data?.models) ? data.models : [];

    const valid = models.filter((m) => {
      const methods = m.supportedGenerationMethods || [];
      const name = String(m.name || "").toLowerCase();
      return (
        methods.includes("generateContent") &&
        name.includes("flash") &&
        !/(tts|audio|live|image|embedding|thinking-exp)/i.test(name)
      );
    });

    return valid
      .map((m) => String(m.name || "").replace(/^models\//, ""))
      .sort((a, b) => {
        const aFlash = a.includes("flash") ? 0 : 1;
        const bFlash = b.includes("flash") ? 0 : 1;
        if (aFlash !== bFlash) return aFlash - bFlash;
        return b.localeCompare(a, undefined, { numeric: true });
      });
  } catch {
    return [];
  }
}

async function requestGemini(modelName, bodyJson, apiKey) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelName
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: bodyJson
  });

  if (!res.ok) {
    let errMsg = `Gemini API error (${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) errMsg = errJson.error.message;
    } catch {
      // keep default message
    }
    const err = new Error(errMsg);
    err.status = res.status;
    throw err;
  }

  return res.json();
}

/**
 * Membaca sertifikat dengan Gemini Vision API untuk Auto-Isi Tahun, Tanggal, Kegiatan, Peran, dan Nama.
 */
export async function extractCertificateMetadata(
  imageDataUrl,
  apiKey,
  model = "auto"
) {
  const key = String(apiKey || "").trim();
  if (!key) {
    throw new Error(
      "Gemini API Key belum diisi. Buka Pengaturan untuk memasukkan API Key gratis dari Google AI Studio."
    );
  }
  if (!imageDataUrl) {
    throw new Error("Scan atau pilih foto sertifikat terlebih dahulu.");
  }

  const base64Jpeg = await downscaleForAi(imageDataUrl, 1024);
  const prompt = `Analisis gambar sertifikat ini (bisa berbahasa Indonesia atau Inggris).
Ekstrak informasi berikut ke dalam JSON murni:
{
  "tahun": "4 digit tahun pelaksanaan/terbit, misal 2026 (kosongkan string jika tidak ada)",
  "tanggal": "Format YYYY-MM-DD jika tanggal lengkap terbaca, atau kosongkan string jika hanya ada tahun/bulan",
  "kegiatan": "Nama acara/pelatihan/workshop/sertifikasi yang ringkas dan jelas, misal: ACLS PERKI, Webinar Kardiologi, Panitia Dies Natalis",
  "peran": "Peran penerima dalam huruf kecil ringkas jika terbaca, misal: peserta, pembicara, moderator, panitia, instruktur, narasumber, juara",
  "nama": "Nama lengkap penerima sertifikat tanpa gelar berlebihan jika jelas terbaca, atau kosongkan string jika tidak terbaca"
}
Jawab HANYA dengan JSON valid tanpa markdown.`;

  const bodyJson = JSON.stringify({
    contents: [
      {
        parts: [
          { text: prompt },
          {
            inline_data: {
              mime_type: "image/jpeg",
              data: base64Jpeg
            }
          }
        ]
      }
    ],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.1
    }
  });

  const requested = String(model || "").trim();
  const rawList =
    !requested || requested === "auto" || DEPRECATED_MODELS.has(requested)
      ? [...PREFERRED_FLASH_MODELS]
      : [requested, ...PREFERRED_FLASH_MODELS];
  const candidates = [...new Set(rawList)];

  let payload = null;
  let usedModel = candidates[0];
  let lastError = null;
  const tried = new Set();
  const attemptNotes = [];

  for (const candidate of candidates) {
    tried.add(candidate);
    try {
      payload = await requestGemini(candidate, bodyJson, key);
      usedModel = candidate;
      break;
    } catch (err) {
      lastError = err;
      attemptNotes.push(`${candidate} (${err.status || "net"})`);
      if (!shouldTryNextModel(err.status, err.message)) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  if (!payload) {
    const discovered = (await discoverFlashModels(key)).filter((m) => !tried.has(m)).slice(0, 4);
    for (const candidate of discovered) {
      tried.add(candidate);
      try {
        payload = await requestGemini(candidate, bodyJson, key);
        usedModel = candidate;
        break;
      } catch (err) {
        lastError = err;
        attemptNotes.push(`${candidate} (${err.status || "net"})`);
        if (!shouldTryNextModel(err.status, err.message)) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }

  if (!payload) {
    const summary = attemptNotes.join(", ");
    if (lastError && isRateLimitError(lastError.status, lastError.message)) {
      const err = new Error(`Limit/kuota free tier Gemini tercapai [${summary}].`);
      err.isTransient = true;
      throw err;
    }
    if (lastError && isHighDemandError(lastError.status, lastError.message)) {
      const err = new Error(`Server Gemini sedang padat [${summary}].`);
      err.isTransient = true;
      throw err;
    }
    const err = new Error(lastError?.message || `Tidak ada model Gemini tersedia [${summary}].`);
    err.isTransient = true;
    throw err;
  }

  const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  if (!rawText) {
    throw new Error("Gemini tidak mengembalikan hasil pembacaan.");
  }

  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error("Format respons AI tidak dapat dibaca sebagai JSON.");
  }

  return {
    tahun: String(parsed.tahun || "").replace(/\D/g, "").slice(0, 4),
    tanggal: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.tanggal || ""))
      ? String(parsed.tanggal)
      : "",
    kegiatan: String(parsed.kegiatan || "").trim(),
    peran: String(parsed.peran || "").trim().toLowerCase(),
    nama: String(parsed.nama || "").trim(),
    usedModel
  };
}
