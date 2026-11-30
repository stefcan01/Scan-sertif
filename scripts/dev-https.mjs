import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const CERTS_DIR = path.join(ROOT_DIR, "certs");
const KEY_PATH = path.join(CERTS_DIR, "key.pem");
const CERT_PATH = path.join(CERTS_DIR, "cert.pem");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon"
};

function findOpenSslBinary() {
  const candidates = [
    "openssl",
    "C:\\laragon\\bin\\apache\\httpd-2.4.54-win64-VS16\\bin\\openssl.exe",
    "C:\\Program Files\\Git\\usr\\bin\\openssl.exe"
  ];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ["version"], { stdio: "ignore" });
      return bin;
    } catch {
      // try next
    }
  }
  return null;
}

function ensureSelfSignedCerts() {
  if (fs.existsSync(KEY_PATH) && fs.existsSync(CERT_PATH)) {
    return true;
  }
  const openssl = findOpenSslBinary();
  if (!openssl) return false;

  fs.mkdirSync(CERTS_DIR, { recursive: true });
  try {
    execFileSync(
      openssl,
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        KEY_PATH,
        "-out",
        CERT_PATH,
        "-days",
        "365",
        "-subj",
        "/CN=localhost"
      ],
      { stdio: "ignore" }
    );
    return fs.existsSync(KEY_PATH) && fs.existsSync(CERT_PATH);
  } catch {
    return false;
  }
}

function getLanIps() {
  const ips = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const info of list || []) {
      if (info.family === "IPv4" && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

function handleRequest(req, res) {
  const reqPath = decodeURIComponent((req.url || "/").split("?")[0]);
  const relative = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
  const filePath = path.resolve(ROOT_DIR, relative);

  if (!filePath.startsWith(ROOT_DIR)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  let target = filePath;
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, "index.html");
  }

  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }

  const ext = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  res.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": target.endsWith("sw.js") ? "no-cache" : "no-cache"
  });
  fs.createReadStream(target).pipe(res);
}

const argPort = process.argv.find((a) => a.startsWith("--port="));
const forceHttp = process.argv.includes("--http");
const hasCerts = !forceHttp && ensureSelfSignedCerts();
const port = argPort ? Number(argPort.split("=")[1]) : hasCerts ? 8443 : 8080;

const server = hasCerts
  ? https.createServer(
      {
        key: fs.readFileSync(KEY_PATH),
        cert: fs.readFileSync(CERT_PATH)
      },
      handleRequest
    )
  : http.createServer(handleRequest);

server.listen(port, "0.0.0.0", () => {
  const proto = hasCerts ? "https" : "http";
  console.log(`\nCertiScan Drive berjalan di:`);
  console.log(`  Lokal : ${proto}://localhost:${port}`);
  for (const ip of getLanIps()) {
    console.log(`  LAN   : ${proto}://${ip}:${port}`);
  }
  if (!hasCerts) {
    console.log(
      `\nCatatan: Sertifikat SSL tidak ditemukan, berjalan via HTTP.`
    );
    console.log(
      `Gunakan http://localhost:${port} di laptop, atau deploy ke Vercel/Netlify untuk HTTPS di HP.`
    );
  }
  console.log(`\nTekan Ctrl+C untuk berhenti.\n`);
});
