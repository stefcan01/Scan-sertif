const DEPRECATED_MODELS = new Set([
  "gemini-2.0-flash",
  "gemini-1.5-flash",
  "gemini-1.5-pro"
]);

const PREFERRED_FLASH_MODELS = [
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-3.8-flash"
];

const discoveredModelsCache = new Map();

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

  const jpegUrl = canvas.toDataURL("image/jpeg", 0.8);
  return jpegUrl.split(",")[1];
}

function shouldTryNextModel(status, message) {
  return (
    status === 404 ||
    status === 408 ||
    status === 429 ||
    status === 500 ||
    status === 503 ||
    /no longer available|not found|deprecated|not supported|high demand|overloaded|unavailable|try again later|rate limit|quota|resource exhausted|timeout/i.test(
      String(message || "")
    )
  );
}

function isRateLimitError(status, message) {
  return status === 429 || /rate limit|quota|resource exhausted/i.test(String(message || ""));
}

function isHighDemandError(status, message) {
  return (
    status === 503 ||
    status === 408 ||
    /high demand|overloaded|unavailable|try again later|timeout/i.test(String(message || ""))
  );
}

export async function discoverFlashModels(apiKey) {
  const cached = discoveredModelsCache.get(apiKey);
  if (cached && Date.now() - cached.at < 10 * 60_000) {
    return cached.models;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      { signal: controller.signal }
    );
    if (!res.ok) return [];
    const data = await res.json();
    const models = Array.isArray(data?.models) ? data.models : [];

    const list = models
      .filter((m) => {
        const methods = m.supportedGenerationMethods || [];
        const name = String(m.name || "").toLowerCase();
        return (
          methods.includes("generateContent") &&
          name.includes("flash") &&
          !/(tts|audio|live|image|embedding|thinking-exp|2\.0-flash)/i.test(name)
        );
      })
      .map((m) => String(m.name || "").replace(/^models\//, ""))
      .sort((a, b) => {
        const ia = PREFERRED_FLASH_MODELS.indexOf(a);
        const ib = PREFERRED_FLASH_MODELS.indexOf(b);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return b.localeCompare(a, undefined, { numeric: true });
      });

    discoveredModelsCache.set(apiKey, { at: Date.now(), models: list });
    return list;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function requestGemini(modelName, bodyJson, apiKey, timeoutMs = 10000) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelName
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: bodyJson,
      signal: controller.signal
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

    return await res.json();
  } catch (err) {
    if (err?.name === "AbortError") {
      const timeoutErr = new Error("Timeout 10 detik (server sibuk).");
      timeoutErr.status = 408;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function buildCandidateList(apiKey, model) {
  const requested = String(model || "").trim();
  const discovered = await discoverFlashModels(apiKey);

  let raw;
  if (!requested || requested === "auto" || DEPRECATED_MODELS.has(requested)) {
    raw = [...PREFERRED_FLASH_MODELS, ...discovered];
  } else {
    raw = [requested, ...PREFERRED_FLASH_MODELS, ...discovered];
  }

  return [...new Set(raw)].slice(0, 3);
}

/**
 * Menguji koneksi API Key & model Gemini yang aktif di Google AI Studio.
 */
export async function testGeminiConnection(apiKey, preferredModel = "auto") {
  const key = String(apiKey || "").trim();
  if (!key) {
    return { ok: false, error: "Gemini API Key kosong.", availableModels: [] };
  }

  const start = Date.now();
  const availableModels = await discoverFlashModels(key);
  const candidates = await buildCandidateList(key, preferredModel);
  const bodyJson = JSON.stringify({
    contents: [{ parts: [{ text: "Balas satu kata: OK" }] }],
    generationConfig: { temperature: 0, maxOutputTokens: 8 }
  });

  const notes = [];
  for (const candidate of candidates) {
    try {
      await requestGemini(candidate, bodyJson, key, 8000);
      return {
        ok: true,
        model: candidate,
        latencyMs: Date.now() - start,
        availableModels
      };
    } catch (err) {
      notes.push(`${candidate} (${err.status || "err"})`);
      if (!shouldTryNextModel(err.status, err.message)) {
        return { ok: false, error: err.message, availableModels };
      }
    }
  }

  return {
    ok: false,
    error: `Semua model padat/limit: ${notes.join(", ")}`,
    availableModels
  };
}

/**
 * Membaca sertifikat dengan Gemini Vision/Text API untuk Auto-Isi Tahun, Tanggal, Kegiatan, Peran, dan Nama.
 */
export async function extractCertificateMetadata(
  imageDataUrl,
  apiKey,
  model = "auto",
  { pdfText = "" } = {}
) {
  const key = String(apiKey || "").trim();
  if (!key) {
    const err = new Error("Gemini API Key belum diisi.");
    err.isTransient = true;
    throw err;
  }

  const cleanPdfText = String(pdfText || "").trim();
  const useTextOnly = cleanPdfText.length >= 30;
  if (!useTextOnly && !imageDataUrl) {
    throw new Error("Scan atau pilih foto sertifikat terlebih dahulu.");
  }

  const prompt = `Analisis sertifikat ini (bisa berbahasa Indonesia atau Inggris).
Ekstrak informasi berikut ke dalam JSON murni:
{
  "tahun": "4 digit tahun pelaksanaan/terbit, misal 2026 (kosongkan string jika tidak ada)",
  "tanggal": "Format YYYY-MM-DD jika tanggal lengkap terbaca, atau kosongkan string jika hanya ada tahun/bulan",
  "kegiatan": "Nama acara/pelatihan/workshop/sertifikasi yang ringkas dan jelas, misal: ACLS PERKI, Webinar Kardiologi, Panitia Dies Natalis",
  "peran": "Peran penerima dalam huruf kecil ringkas jika terbaca, misal: peserta, pembicara, moderator, panitia, instruktur, narasumber, juara",
  "nama": "Nama lengkap penerima sertifikat tanpa gelar berlebihan jika jelas terbaca, atau kosongkan string jika tidak terbaca"
}
Jawab HANYA dengan JSON valid tanpa markdown.`;

  const parts = [{ text: prompt }];
  if (useTextOnly) {
    parts.push({ text: `\nTeks sertifikat:\n${cleanPdfText.slice(0, 4000)}` });
  } else {
    const base64Jpeg = await downscaleForAi(imageDataUrl, 1024);
    parts.push({
      inline_data: {
        mime_type: "image/jpeg",
        data: base64Jpeg
      }
    });
  }

  const bodyJson = JSON.stringify({
    contents: [{ parts }],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.1
    }
  });

  const candidates = await buildCandidateList(key, model);
  let payload = null;
  let usedModel = candidates[0];
  let lastError = null;
  const attemptNotes = [];

  for (const candidate of candidates) {
    try {
      payload = await requestGemini(candidate, bodyJson, key, 10000);
      usedModel = candidate;
      break;
    } catch (err) {
      lastError = err;
      attemptNotes.push(`${candidate} (${err.status || "net"})`);
      if (!shouldTryNextModel(err.status, err.message)) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  if (!payload) {
    const summary = attemptNotes.join(", ");
    if (lastError && isRateLimitError(lastError.status, lastError.message)) {
      const err = new Error(`Limit kuota Gemini [${summary}].`);
      err.isTransient = true;
      throw err;
    }
    if (lastError && isHighDemandError(lastError.status, lastError.message)) {
      const err = new Error(`Server Gemini padat [${summary}].`);
      err.isTransient = true;
      throw err;
    }
    const err = new Error(lastError?.message || `Model Gemini tidak tersedia [${summary}].`);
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
    usedModel: useTextOnly ? `${usedModel} (Teks)` : usedModel
  };
}
