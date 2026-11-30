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

/**
 * Membaca sertifikat dengan Gemini Vision API untuk Auto-Isi Tahun, Tanggal, Kegiatan, Peran, dan Nama.
 */
export async function extractCertificateMetadata(
  imageDataUrl,
  apiKey,
  model = "gemini-2.5-flash"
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
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(key)}`;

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

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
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
    })
  });

  if (!res.ok) {
    let errMsg = `Gemini API error (${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) errMsg = errJson.error.message;
    } catch {
      // keep default
    }
    throw new Error(errMsg);
  }

  const payload = await res.json();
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
    nama: String(parsed.nama || "").trim()
  };
}
