/**
 * Perspective Warp 4-Sudut (CamScanner style) tanpa library eksternal.
 */

const DEFAULT_CORNERS = [
  { x: 0.08, y: 0.08 }, // Top-Left
  { x: 0.92, y: 0.08 }, // Top-Right
  { x: 0.92, y: 0.92 }, // Bottom-Right
  { x: 0.08, y: 0.92 }  // Bottom-Left
];

function cloneCorners(corners) {
  return corners.map((c) => ({ x: c.x, y: c.y }));
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Menyelesaikan matriks homografi 3x3 (dalam array 9 elemen [h0..h7, 1])
 * yang memetakan 4 titik srcPts -> 4 titik dstPts menggunakan eliminasi Gauss + partial pivoting.
 */
export function solveHomography(srcPts, dstPts) {
  if (!Array.isArray(srcPts) || srcPts.length !== 4 || !Array.isArray(dstPts) || dstPts.length !== 4) {
    throw new Error("Homografi membutuhkan tepat 4 titik sudut.");
  }

  const A = [];
  const b = [];

  for (let i = 0; i < 4; i += 1) {
    const { x, y } = srcPts[i];
    const { x: u, y: v } = dstPts[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const n = 8;
  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxVal = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row += 1) {
      const val = Math.abs(A[row][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = row;
      }
    }

    if (maxVal < 1e-10) {
      throw new Error("Sudut yang dipilih terlalu sejajar/bertumpuk.");
    }

    if (pivotRow !== col) {
      [A[col], A[pivotRow]] = [A[pivotRow], A[col]];
      [b[col], b[pivotRow]] = [b[pivotRow], b[col]];
    }

    const pivot = A[col][col];
    for (let j = col; j < n; j += 1) {
      A[col][j] /= pivot;
    }
    b[col] /= pivot;

    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = A[row][col];
      if (factor === 0) continue;
      for (let j = col; j < n; j += 1) {
        A[row][j] -= factor * A[col][j];
      }
      b[row] -= factor * b[col];
    }
  }

  return [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1];
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Gagal memuat gambar untuk perspective warp."));
    img.src = src;
  });
}

/**
 * Meluruskan area 4 sudut dari imageDataUrl menjadi gambar persegi panjang rata (bilinear interpolation).
 */
export async function warpPerspectiveDataUrl(imageDataUrl, normalizedCorners, maxDim = 2400) {
  const img = await loadImage(imageDataUrl);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = srcW;
  srcCanvas.height = srcH;
  const srcCtx = srcCanvas.getContext("2d", { willReadFrequently: true });
  srcCtx.drawImage(img, 0, 0, srcW, srcH);
  const srcImgData = srcCtx.getImageData(0, 0, srcW, srcH);
  const srcData = srcImgData.data;

  const srcPts = normalizedCorners.map((c) => ({
    x: clamp(c.x, 0, 1) * srcW,
    y: clamp(c.y, 0, 1) * srcH
  }));

  const [tl, tr, br, bl] = srcPts;
  const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const bottomW = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);

  let outW = Math.max(80, Math.round(Math.max(topW, bottomW)));
  let outH = Math.max(80, Math.round(Math.max(leftH, rightH)));
  const maxSide = Math.max(outW, outH);
  if (maxSide > maxDim) {
    const scale = maxDim / maxSide;
    outW = Math.round(outW * scale);
    outH = Math.round(outH * scale);
  }

  const dstPts = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 }
  ];

  // Inverse mapping: dst -> src
  const H = solveHomography(dstPts, srcPts);
  const [h0, h1, h2, h3, h4, h5, h6, h7] = H;

  const dstCanvas = document.createElement("canvas");
  dstCanvas.width = outW;
  dstCanvas.height = outH;
  const dstCtx = dstCanvas.getContext("2d");
  const dstImgData = dstCtx.createImageData(outW, outH);
  const dstData = dstImgData.data;

  const maxX = srcW - 1;
  const maxY = srcH - 1;

  for (let y = 0; y < outH; y += 1) {
    const rowBase = y * outW * 4;
    const h1y2 = h1 * y + h2;
    const h4y5 = h4 * y + h5;
    const h7y8 = h7 * y + 1;

    for (let x = 0; x < outW; x += 1) {
      const denom = h6 * x + h7y8;
      const sx = (h0 * x + h1y2) / denom;
      const sy = (h3 * x + h4y5) / denom;

      const x0 = clamp(Math.floor(sx), 0, maxX);
      const y0 = clamp(Math.floor(sy), 0, maxY);
      const x1 = Math.min(x0 + 1, maxX);
      const y1 = Math.min(y0 + 1, maxY);

      const fx = clamp(sx - x0, 0, 1);
      const fy = clamp(sy - y0, 0, 1);
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const outIdx = rowBase + x * 4;
      dstData[outIdx] = srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
      dstData[outIdx + 1] =
        srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11;
      dstData[outIdx + 2] =
        srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11;
      dstData[outIdx + 3] = 255;
    }
  }

  dstCtx.putImageData(dstImgData, 0, 0);
  return dstCanvas.toDataURL("image/jpeg", 0.95);
}

/**
 * Membuat overlay SVG interaktif 4 titik sudut di atas previewImage pada stageEl.
 */
export function createPerspectiveOverlay(stageEl, imgEl, initialCorners = DEFAULT_CORNERS) {
  let corners = cloneCorners(initialCorners);

  const overlay = document.createElement("div");
  overlay.className = "persp-overlay";

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("class", "persp-svg");

  const maskPath = document.createElementNS(svgNS, "path");
  maskPath.setAttribute("class", "persp-dim");
  maskPath.setAttribute("fill-rule", "evenodd");

  const poly = document.createElementNS(svgNS, "polygon");
  poly.setAttribute("class", "persp-poly");

  svg.append(maskPath, poly);
  overlay.appendChild(svg);

  const labels = ["TL", "TR", "BR", "BL"];
  const handles = corners.map((_, idx) => {
    const h = document.createElement("button");
    h.type = "button";
    h.className = "persp-handle";
    h.setAttribute("aria-label", `Sudut ${labels[idx]}`);
    h.innerHTML = `<span class="persp-dot"></span>`;
    overlay.appendChild(h);
    return h;
  });

  stageEl.appendChild(overlay);

  function getImageBox() {
    const stageRect = stageEl.getBoundingClientRect();
    const imgRect = imgEl.getBoundingClientRect();
    return {
      left: imgRect.left - stageRect.left,
      top: imgRect.top - stageRect.top,
      width: Math.max(1, imgRect.width),
      height: Math.max(1, imgRect.height),
      stageWidth: Math.max(1, stageRect.width),
      stageHeight: Math.max(1, stageRect.height)
    };
  }

  function updateLayout() {
    const box = getImageBox();
    svg.setAttribute("viewBox", `0 0 ${box.stageWidth} ${box.stageHeight}`);

    const pts = corners.map((c) => ({
      x: box.left + c.x * box.width,
      y: box.top + c.y * box.height
    }));

    poly.setAttribute("points", pts.map((p) => `${p.x},${p.y}`).join(" "));
    maskPath.setAttribute(
      "d",
      `M 0 0 H ${box.stageWidth} V ${box.stageHeight} H 0 Z M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y} L ${pts[2].x} ${pts[2].y} L ${pts[3].x} ${pts[3].y} Z`
    );

    handles.forEach((h, idx) => {
      h.style.left = `${pts[idx].x}px`;
      h.style.top = `${pts[idx].y}px`;
    });
  }

  let activeIndex = -1;

  handles.forEach((h, idx) => {
    h.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      activeIndex = idx;
      h.setPointerCapture(e.pointerId);
      h.classList.add("dragging");
    });

    h.addEventListener("pointermove", (e) => {
      if (activeIndex !== idx) return;
      const stageRect = stageEl.getBoundingClientRect();
      const box = getImageBox();
      const relX = e.clientX - stageRect.left - box.left;
      const relY = e.clientY - stageRect.top - box.top;
      corners[idx] = {
        x: clamp(relX / box.width, 0, 1),
        y: clamp(relY / box.height, 0, 1)
      };
      updateLayout();
    });

    const endDrag = (e) => {
      if (activeIndex !== idx) return;
      activeIndex = -1;
      h.classList.remove("dragging");
      try {
        h.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }
    };

    h.addEventListener("pointerup", endDrag);
    h.addEventListener("pointercancel", endDrag);
  });

  const resizeObserver = new ResizeObserver(() => updateLayout());
  resizeObserver.observe(stageEl);
  resizeObserver.observe(imgEl);
  window.addEventListener("resize", updateLayout);

  requestAnimationFrame(updateLayout);

  return {
    getCorners: () => cloneCorners(corners),
    reset: () => {
      corners = cloneCorners(DEFAULT_CORNERS);
      updateLayout();
    },
    destroy: () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", updateLayout);
      overlay.remove();
    }
  };
}
