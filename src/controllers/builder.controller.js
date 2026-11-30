const fs = require('fs');
const path = require('path');
const https = require('https');
let sharp;
try { sharp = require('sharp'); } catch (_) { sharp = null; }
const multer = require('multer');
const { execFileSync } = require('child_process');
const { TEMPLATE_CLIENT_FILE, BUILDER_HISTORY_FILE } = require('../config/constants');

// ─── KONFIGURASI FOLDER ───
const BUILD_OUTPUT_DIR = path.join(__dirname, '..', 'builds');
const WORK_DIR = path.join(__dirname, '..', 'apk_work');
const JAVA_DIR = path.join(__dirname, '..', 'java_runtime');

if (!fs.existsSync(BUILD_OUTPUT_DIR)) fs.mkdirSync(BUILD_OUTPUT_DIR, { recursive: true });
if (!fs.existsSync(WORK_DIR)) fs.mkdirSync(WORK_DIR, { recursive: true });
if (!fs.existsSync(JAVA_DIR)) fs.mkdirSync(JAVA_DIR, { recursive: true });

// ─── KONFIGURASI TOOLS ───
const APKTOOL_JAR = path.join(__dirname, '..', 'builder', 'apktool.jar');
const UBER_SIGNER_PATH = path.join(__dirname, '..', 'builder', 'uber-apk-signer.jar');
const KEYSTORE_PATH = path.join(__dirname, '..', 'builder', 'my-release-key.jks');
const KEYSTORE_PASS = process.env.KEYSTORE_PASS || 'Dhamzzx123'; 
const KEY_ALIAS = 'mykey';

const upload = multer({ dest: 'uploads/', limits: { fileSize: 5 * 1024 * 1024 } });
exports.uploadIcon = upload.single('icon');

// ─── FUNGSI DOWNLOAD JAVA ───
async function ensureJava() {
  const javaExecutable = path.join(JAVA_DIR, 'bin', 'java');
  if (fs.existsSync(javaExecutable)) {
    try { fs.chmodSync(javaExecutable, 0o755); } catch (_) {}
    return javaExecutable;
  }

  console.log('⬇️ Java tidak ditemukan. Mengunduh Java Portable...');
  const javaUrl = 'https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.9%2B9/OpenJDK17U-jre_x64_linux_hotspot_17.0.9_9.tar.gz';
  const tarPath = path.join(JAVA_DIR, 'java.tar.gz');

  await new Promise((resolve, reject) => {
    const file = fs.createWriteStream(tarPath);
    https.get(javaUrl, (response) => {
      if (response.statusCode === 302 || response.statusCode === 301) {
        https.get(response.headers.location, (res) => {
          res.pipe(file);
          file.on('finish', () => { file.close(resolve); });
        }).on('error', reject);
      } else {
        response.pipe(file);
        file.on('finish', () => { file.close(resolve); });
      }
    }).on('error', reject);
  });

  console.log('📦 Ekstrak Java...');
  execFileSync('tar', ['-xzf', tarPath, '-C', JAVA_DIR, '--strip-components=1']);
  fs.unlinkSync(tarPath);
  
  try { fs.chmodSync(javaExecutable, 0o755); } catch (_) {}
  console.log('✅ Java Portable siap digunakan.');
  return javaExecutable;
}

// ─── FUNGSI RUN ───
async function run(cmd, args, opts = {}) {
  let finalCmd = cmd;
  if (cmd === 'java') {
    finalCmd = await ensureJava();
  }
  return execFileSync(finalCmd, args, { stdio: 'inherit', ...opts });
}

// ─── 1. FUNGSI GANTI PACKAGE (SUPER BRUTAL - NO SKIP) ───
function forceReplacePackage(decodedDir, newPkg) {
  if (!newPkg) return;
  console.log(`🔄 Memaksa ganti package menjadi: ${newPkg}`);

  // 1. EDIT APKTOOL.YML
  const ymlPath = path.join(decodedDir, 'apktool.yml');
  if (fs.existsSync(ymlPath)) {
    let yml = fs.readFileSync(ymlPath, 'utf8');
    yml = yml.replace(/renameManifestPackage:.*/g, ''); // Hapus yg lama
    yml = yml.replace(/(version:.*)/, `$1\nrenameManifestPackage: ${newPkg}`); // Tambah yg baru
    fs.writeFileSync(ymlPath, yml, 'utf8');
    console.log(`✅ apktool.yml: Di-set ke ${newPkg}`);
  }

  // 2. FORCE EDIT ANDROIDMANIFEST.XML
  const manifestPath = path.join(decodedDir, 'AndroidManifest.xml');
  if (fs.existsSync(manifestPath)) {
    let manifest = fs.readFileSync(manifestPath, 'utf8');
    // Ganti paksa package="..." menggunakan regex
    const regex = /(<manifest\b[^>]*\bpackage=")[^"]*(")/;
    if (regex.test(manifest)) {
      manifest = manifest.replace(regex, `$1${newPkg}$2`);
      fs.writeFileSync(manifestPath, manifest, 'utf8');
      console.log(`✅ AndroidManifest.xml: Dipaksa ganti ke ${newPkg}`);
    } else {
      console.log(`❌ ERROR: Atribut package="..." tidak ketemu di Manifest!`);
    }
  }
}

// ─── 2. FUNGSI GANTI NAMA APP ───
function replaceAppName(decodedDir, newAppName) {
  const safeName = newAppName.replace(/[<>&'"\\]/g, '').trim();
  if (!safeName) return;

  const stringsPath = path.join(decodedDir, 'res', 'values', 'strings.xml');
  if (fs.existsSync(stringsPath)) {
    let xml = fs.readFileSync(stringsPath, 'utf8');
    if (/<string name="app_name">[^<]*<\/string>/.test(xml)) {
      xml = xml.replace(/<string name="app_name">[^<]*<\/string>/, `<string name="app_name">${safeName}</string>`);
    } else {
      xml = xml.replace('</resources>', `    <string name="app_name">${safeName}</string>\n</resources>`);
    }
    fs.writeFileSync(stringsPath, xml, 'utf8');
  }

  const manifestPath = path.join(decodedDir, 'AndroidManifest.xml');
  if (fs.existsSync(manifestPath)) {
    let manifest = fs.readFileSync(manifestPath, 'utf8');
    manifest = manifest.replace(/android:label="[^"]*"/g, 'android:label="@string/app_name"');
    fs.writeFileSync(manifestPath, manifest, 'utf8');
    console.log(`✅ Nama App: ${safeName}`);
  }
}

// ─── 3. FUNGSI GANTI ICON ───
async function replaceIcon(decodedDir, iconPath) {
  if (!sharp) {
    console.log('⚠️ sharp tidak tersedia, skip ganti ikon.');
    return;
  }
  const sizes = [
    { folder: 'mipmap-mdpi', size: 48 },
    { folder: 'mipmap-hdpi', size: 72 },
    { folder: 'mipmap-xhdpi', size: 96 },
    { folder: 'mipmap-xxhdpi', size: 144 },
    { folder: 'mipmap-xxxhdpi', size: 192 },
  ];

  for (const s of sizes) {
    const targetDir = path.join(decodedDir, 'res', s.folder);
    if (!fs.existsSync(targetDir)) continue;
    const resized = await sharp(iconPath).resize(s.size, s.size).png().toBuffer();
    fs.writeFileSync(path.join(targetDir, 'ic_launcher.png'), resized);
    const roundPath = path.join(targetDir, 'ic_launcher_round.png');
    if (fs.existsSync(roundPath)) fs.writeFileSync(roundPath, resized);
  }

  const dirsToDelete = ['mipmap-anydpi-v26', 'mipmap-anydpi', 'mipmap-v26'];
  for (const dir of dirsToDelete) {
    const p = path.join(decodedDir, 'res', dir);
    if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
  }
  console.log('✅ Ikon diganti & cache adaptive dihapus.');
}

// ─── 4. FUNGSI AUTO CLEANUP ───
function cleanupOldFiles() {
  const now = Date.now();
  const MAX_AGE_MS = 24 * 60 * 60 * 1000;

  if (fs.existsSync(WORK_DIR)) {
    fs.readdirSync(WORK_DIR).forEach(dir => {
      const fullPath = path.join(WORK_DIR, dir);
      try {
        if (fs.statSync(fullPath).isDirectory() && (now - fs.statSync(fullPath).mtimeMs > MAX_AGE_MS)) {
          fs.rmSync(fullPath, { recursive: true, force: true });
        }
      } catch (e) {}
    });
  }

  if (fs.existsSync(BUILD_OUTPUT_DIR)) {
    fs.readdirSync(BUILD_OUTPUT_DIR).forEach(file => {
      const fullPath = path.join(BUILD_OUTPUT_DIR, file);
      try {
        if (fs.statSync(fullPath).isFile() && file.endsWith('.apk') && (now - fs.statSync(fullPath).mtimeMs > MAX_AGE_MS)) {
          fs.unlinkSync(fullPath);
        }
      } catch (e) {}
    });
  }
}

cleanupOldFiles();
setInterval(cleanupOldFiles, 60 * 60 * 1000);

// ─── 5. FUNGSI UTAMA BUILD CLIENT ───
exports.buildClient = async (req, res) => {
  const { uid, appName, appVersion, packageName, webviewUrl, htmlCode, mode } = req.body;
  if (!uid) return res.status(400).json({ error: 'UID required' });
  if (!fs.existsSync(TEMPLATE_CLIENT_FILE)) return res.status(404).json({ error: 'Template APK tidak ditemukan' });

  const workDir = path.join(WORK_DIR, `build-${Date.now()}`);
  const decodedDir = path.join(workDir, 'decoded');
  const unsignedApk = path.join(workDir, 'unsigned.apk');
  const signedOutputDir = path.join(workDir, 'signed_output');

  try {
    fs.mkdirSync(workDir, { recursive: true });
    fs.mkdirSync(signedOutputDir, { recursive: true });

    // 1. Dekompilasi
    console.log('🔧 1. Dekompilasi APK...');
    await run('java', ['-jar', APKTOOL_JAR, 'd', '-f', '-o', decodedDir, TEMPLATE_CLIENT_FILE]);

    // 2. Ganti Nama App
    if (appName) replaceAppName(decodedDir, appName);

    // 3. FORCE GANTI PACKAGE (Selalu jalan kalau packageName diisi)
    if (packageName) forceReplacePackage(decodedDir, packageName);

    // 4. Ganti Icon
    if (req.file) {
      try {
        await replaceIcon(decodedDir, req.file.path);
        try { fs.unlinkSync(req.file.path); } catch (_) {}
      } catch (iconErr) {
        console.log('⚠️ Gagal ganti ikon:', iconErr.message);
      }
    }

    // 5. Suntik Assets
    const assetsDir = path.join(decodedDir, 'assets');
    if (!fs.existsSync(assetsDir)) fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(path.join(assetsDir, 'uid.json'), JSON.stringify({ uid }));
    if (mode === 'url' && webviewUrl) fs.writeFileSync(path.join(assetsDir, 'webview_url.txt'), webviewUrl);
    else if (mode === 'html' && htmlCode) fs.writeFileSync(path.join(assetsDir, 'custom_html.txt'), htmlCode);

    // 6. Kompilasi Ulang
    console.log('🔧 2. Kompilasi ulang APK...');
    await run('java', ['-jar', APKTOOL_JAR, 'b', decodedDir, '-o', unsignedApk]);

    // 7. Signing
    console.log('🔐 3. Menandatangani APK...');
    await run('java', [
      '-jar', UBER_SIGNER_PATH,
      '-a', unsignedApk,
      '--ks', KEYSTORE_PATH,
      '--ksAlias', KEY_ALIAS,
      '--ksPass', KEYSTORE_PASS,
      '--ksKeyPass', KEYSTORE_PASS,
      '--allowResign',
      '--out', signedOutputDir,
    ]);

    // 8. Ambil hasil & Kirim
    const signedFiles = fs.readdirSync(signedOutputDir).filter(f => f.endsWith('.apk'));
    if (signedFiles.length === 0) throw new Error('Signing gagal: APK tidak ditemukan.');
    
    const actualSignedApk = path.join(signedOutputDir, signedFiles[0]);
    const safeName = (appName || 'app').replace(/[^a-zA-Z0-9_\-]/g, '_').substring(0, 60);
    const finalName = `${safeName}_v${appVersion || '1.0'}.apk`;
    const finalPath = path.join(BUILD_OUTPUT_DIR, finalName);
    
    fs.copyFileSync(actualSignedApk, finalPath);
    console.log('✅ BUILD SUKSES:', finalName);

    res.download(finalPath, finalName, (err) => {
      if (err && !res.headersSent) res.status(500).end();
    });

  } catch (error) {
    console.error('❌ Build Error:', error.message);
    if (!res.headersSent) res.status(500).json({ error: 'Gagal build APK: ' + error.message });
  }
};

// ─── FUNGSI DOWNLOAD ULANG ───
exports.downloadBuiltApk = (req, res) => {
  const filePath = path.join(BUILD_OUTPUT_DIR, req.params.filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File tidak ditemukan' });
  res.download(filePath, req.params.filename);
};

// ─── FUNGSI HISTORY ───
exports.getHistory = (req, res) => {
  try {
    if (!fs.existsSync(BUILDER_HISTORY_FILE)) return res.json({ history: [] });
    const allHistory = JSON.parse(fs.readFileSync(BUILDER_HISTORY_FILE, 'utf8') || '{}');
    res.json({ history: allHistory[req.uid] || [] });
  } catch (error) {
    res.status(500).json({ error: 'Gagal ambil history' });
  }
};

exports.saveHistory = (req, res) => {
  try {
    const { history } = req.body;
    if (!Array.isArray(history)) return res.status(400).json({ error: 'Format salah' });
    let allHistory = {};
    if (fs.existsSync(BUILDER_HISTORY_FILE)) {
      allHistory = JSON.parse(fs.readFileSync(BUILDER_HISTORY_FILE, 'utf8') || '{}');
    }
    allHistory[req.uid] = history;
    fs.writeFileSync(BUILDER_HISTORY_FILE, JSON.stringify(allHistory, null, 2), 'utf8');
    res.json({ status: 'success' });
  } catch (error) {
    res.status(500).json({ error: 'Gagal simpan history' });
  }
};