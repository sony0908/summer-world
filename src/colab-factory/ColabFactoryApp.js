/**
 * Fábrica 3D (Imágenes -> Cola Colab en Google Drive) para Summer World.
 * - Lee y sincroniza el Registro de activos complejos (wishlist-assets.json) desde Studio.
 * - Genera imágenes 2D optimizadas para Hunyuan3D-2 + estética Ghibli Gouache vía /api/generate-concept-image.
 * - Sube las imágenes aprobadas directo a Google Drive -> GhibliStudio/colab-queue/<slug>.png
 *   para procesarlas todas juntas en 1 clic en Colab (mínimo consumo de créditos GPU).
 */
import './colab-factory.css';
import { GoogleDriveSync } from '../studio/GoogleDriveSync.js';
import {
  loadAssetWishlist as loadWishlistAssets,
  saveAssetWishlist as saveWishlistAssets,
  addWishlistAssets,
} from '../studio/SceneSerializer.js';

const driveSync = new GoogleDriveSync();

// Referencias DOM
const btnDrive = document.getElementById('btn-cf-drive');
const btnSync = document.getElementById('btn-cf-sync');
const queuePillEl = document.getElementById('cf-queue-pill');
const wishlistCountEl = document.getElementById('cf-wishlist-count');
const wishlistEl = document.getElementById('cf-wishlist');
const driveQueueCountEl = document.getElementById('cf-drive-queue-count');
const driveQueueListEl = document.getElementById('cf-drive-queue-list');

const addForm = document.getElementById('cf-add-form');
const inpNew = document.getElementById('inp-cf-new');

const activeTitleEl = document.getElementById('cf-active-title');
const activeSlugEl = document.getElementById('cf-active-slug');
const activeBadgeEl = document.getElementById('cf-active-badge');
const inpName = document.getElementById('inp-cf-name');
const selView = document.getElementById('sel-cf-view');
const selStyle = document.getElementById('sel-cf-style');
const inpDesc = document.getElementById('inp-cf-desc');

const btnGenerate = document.getElementById('btn-cf-generate');
const btnPasteImg = document.getElementById('btn-cf-paste-img');
const inpUpload = document.getElementById('inp-cf-upload');
const btnCopyPrompt = document.getElementById('btn-cf-copy-prompt');
const btnCopyPhotoPrompt = document.getElementById('btn-cf-copy-photo-prompt');
const statusEl = document.getElementById('cf-status');
const previewWrapEl = document.getElementById('cf-preview-wrap');
const previewEmptyEl = document.getElementById('cf-preview-empty');
const previewImgEl = document.getElementById('cf-preview-img');
const btnSendDrive = document.getElementById('btn-cf-send-drive');
const btnUndoImg = document.getElementById('btn-cf-undo-img');
const btnClearImg = document.getElementById('btn-cf-clear-img');
const btnDeleteDrive = document.getElementById('btn-cf-delete-drive');
const btnDownload = document.getElementById('btn-cf-download');
const galleryCountEl = document.getElementById('cf-gallery-count');
const galleryGridEl = document.getElementById('cf-gallery-grid');
const promptPreviewEl = document.getElementById('cf-prompt-preview');
const toastEl = document.getElementById('cf-toast');
const versionEl = document.getElementById('cf-version');

if (versionEl && typeof __STUDIO_BUILD__ !== 'undefined') {
  versionEl.textContent = `Fábrica 3D · ${__STUDIO_BUILD__} · Ctrl+Shift+R`;
}

let wishlist = loadWishlistAssets();
let selectedIndex = wishlist.length > 0 ? 0 : -1;
let currentImageBlob = null;
let currentImageUrl = null;
let viewingDriveFile = null; // { id, name } si estamos viendo una imagen ya subida a Drive
const previewHistory = []; // Pila de estados anteriores para "↩ Volver atrás"
const driveThumbCache = new Map(); // fileId -> { blob, url }
let driveQueueFiles = [];
let driveAssetGlbs = new Set();
let toastTimer = null;

function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2800);
}

function setStatus(msg) {
  if (!statusEl) return;
  statusEl.textContent = msg;
  statusEl.classList.toggle('hidden', !msg);
}

function slugifyName(raw) {
  const clean = String(raw || 'activo')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return clean || 'activo_3d';
}

function buildLocalPromptPreview() {
  const name = (inpName?.value || '').trim() || 'objeto 3D';
  const desc = (inpDesc?.value || '').trim();
  const subject = desc ? `${name} — ${desc}` : name;
  const view = selView?.value === 'a_pose_character'
    ? 'straight front full-body orthographic-like view in a clean symmetrical A-pose (arms slightly angled away from torso, relaxed hands, legs slightly apart, feet flat, no cape fused to arms, ready for 3D auto-rigging in Mixamo)'
    : selView?.value === 'front'
      ? 'straight front orthographic-like view'
      : selView?.value === 'side'
        ? 'clean side profile view'
        : 'clean 3/4 isometric-like view showing front, side and top clearly';
  const style = selStyle?.value === 'ghibli_gouache'
    ? 'Studio Ghibli hand-painted matte gouache illustration style, clean smooth color planes, warm pastel palette, soft cel-shaded look, no photorealistic metallic reflections'
    : 'clean stylized 3D game asset concept art, smooth matte painted surfaces, clear silhouette';

  return `Single isolated 3D-ready concept object: ${subject}. Camera: ${view}, full object completely visible inside frame with generous margin around all sides, nothing cropped. Style: ${style}. Lighting: even neutral studio lighting, NO harsh black shadows, NO cast floor shadow, NO ground plane, NO scenery. Background: solid pure white (#FFFFFF) seamless background. No text, no watermark.`;
}

function buildPhotoConversionPrompt() {
  const desc = (inpDesc?.value || '').trim();
  const extra = desc ? ` Detalles adicionales a respetar: ${desc}.` : '';
  const viewEs = selView?.value === 'a_pose_character'
    ? 'de cuerpo completo mirando de frente en Pose A simétrica (brazos ligeramente separados del cuerpo, manos relajadas, piernas un poco abiertas, pies firmes, sin capa pegada a los brazos, listo para auto-rigging 3D en Mixamo)'
    : selView?.value === 'front'
      ? 'en vista frontal recta limpia'
      : selView?.value === 'side'
        ? 'en vista lateral limpia de perfil'
        : 'en vista 3/4 limpia mostrando frente, costado y parte superior';
  const styleEs = selStyle?.value === 'ghibli_gouache'
    ? 'estilo ilustración gouache mate pintada a mano tipo Studio Ghibli (planos de color limpios, paleta cálida pastel, sombreado cel-shaded suave, sin reflejos metálicos fotorealistas ni textura sucia)'
    : 'estilo arte conceptual 3D estilizado mate y limpio, superficies lisas y silueta muy clara';

  return `Recrea exactamente el sujeto u objeto principal de esta foto de referencia, manteniendo su forma y proporciones, pero traducido a ${styleEs}.${extra} Muéstralo aislado ${viewEs}, completamente visible con margen generoso alrededor, sin recortar nada. Iluminación de estudio pareja y neutra, SIN sombras negras duras, SIN sombra proyectada en el suelo, SIN piso, SIN paisaje ni elementos de fondo. Fondo blanco puro sólido (#FFFFFF). Sin texto ni marcas de agua.`;
}

function getItemStatus(item) {
  const slug = slugifyName(item?.name || '');
  if (driveAssetGlbs.has(slug) || item?.status === 'done') return 'done';
  if (driveQueueFiles.some((f) => slugifyName(f.name.replace(/\.[^.]+$/, '')) === slug) || item?.status === 'queued') {
    return 'queued';
  }
  return 'pending';
}

function statusLabel(st) {
  if (st === 'done') return 'Listo en 3D (.glb)';
  if (st === 'queued') return 'En cola Colab';
  return 'Pendiente';
}

function updateActiveHeader() {
  const name = (inpName?.value || '').trim() || 'Nuevo activo 3D';
  const slug = slugifyName(name);
  if (activeTitleEl) activeTitleEl.textContent = name;
  if (activeSlugEl) activeSlugEl.textContent = `Archivo destino: GhibliStudio/colab-queue/${slug}.png`;
  if (promptPreviewEl) promptPreviewEl.textContent = buildLocalPromptPreview();

  const item = selectedIndex >= 0 ? wishlist[selectedIndex] : { name };
  const st = getItemStatus(item);
  if (activeBadgeEl) {
    activeBadgeEl.className = `cf-badge ${st}`;
    activeBadgeEl.textContent = statusLabel(st);
  }
}

function setPreviewFromBlob(blob, { pushHistory = true, driveFile = null } = {}) {
  if (pushHistory && (currentImageBlob || viewingDriveFile)) {
    previewHistory.push({ blob: currentImageBlob, driveFile: viewingDriveFile });
    if (previewHistory.length > 15) previewHistory.shift();
  }

  if (currentImageUrl) URL.revokeObjectURL(currentImageUrl);
  currentImageBlob = blob || null;
  viewingDriveFile = driveFile || null;
  currentImageUrl = blob ? URL.createObjectURL(blob) : null;

  if (currentImageUrl && previewImgEl && previewEmptyEl) {
    previewImgEl.src = currentImageUrl;
    previewImgEl.classList.remove('hidden');
    previewEmptyEl.classList.add('hidden');
  } else if (previewImgEl && previewEmptyEl) {
    previewImgEl.src = '';
    previewImgEl.classList.add('hidden');
    previewEmptyEl.classList.remove('hidden');
  }

  if (btnSendDrive) btnSendDrive.disabled = !blob;
  if (btnDownload) btnDownload.disabled = !blob;
  if (btnClearImg) btnClearImg.disabled = !blob;
  if (btnUndoImg) btnUndoImg.disabled = previewHistory.length === 0;
  if (btnDeleteDrive) btnDeleteDrive.classList.toggle('hidden', !viewingDriveFile);
}

async function getDriveFileThumb(file) {
  if (!file?.id) return null;
  const cached = driveThumbCache.get(file.id);
  if (cached) return cached;
  try {
    const blob = await driveSync.downloadBlob(file.id);
    const url = URL.createObjectURL(blob);
    const entry = { blob, url };
    driveThumbCache.set(file.id, entry);
    return entry;
  } catch {
    return null;
  }
}

async function inspectDriveFile(file) {
  if (!file?.id) return;
  setStatus(`👁 Cargando "${file.name}" desde Google Drive...`);
  const entry = await getDriveFileThumb(file);
  if (!entry) {
    setStatus(`⚠ No se pudo descargar "${file.name}" desde Drive.`);
    return;
  }
  const baseName = file.name.replace(/\.[^.]+$/, '');
  if (inpName) inpName.value = baseName;
  updateActiveHeader();
  setPreviewFromBlob(entry.blob, { pushHistory: true, driveFile: { id: file.id, name: file.name } });
  setStatus(`👁 Viendo "${file.name}" (en cola Colab). Puedes borrarlo con "🗑 Borrar de Drive" o pegar otra imagen con Ctrl + V para reemplazarlo.`);
  renderDriveQueue();
}

async function deleteDriveQueueFile(file) {
  if (!file?.id) return;
  if (!driveSync.isConnected()) {
    showToast('Conecta Google Drive primero');
    return;
  }
  setStatus(`🗑 Eliminando "${file.name}" de GhibliStudio/colab-queue/...`);
  try {
    await driveSync.deleteFile(file.id);
    const cached = driveThumbCache.get(file.id);
    if (cached?.url) URL.revokeObjectURL(cached.url);
    driveThumbCache.delete(file.id);

    // Si el usuario estaba viendo ese archivo en el visor principal, limpiarlo
    if (viewingDriveFile?.id === file.id) {
      setPreviewFromBlob(null, { pushHistory: false, driveFile: null });
    }

    // Si el archivo correspondía a un activo del registro, devolverlo a estado pendiente
    const slug = slugifyName(file.name.replace(/\.[^.]+$/, ''));
    let wishlistChanged = false;
    for (const item of wishlist) {
      if (slugifyName(item?.name || '') === slug && item.status === 'queued') {
        item.status = 'pending';
        wishlistChanged = true;
      }
    }
    if (wishlistChanged) {
      saveWishlistAssets(wishlist);
      try { await driveSync.saveJsonFile('scenes', 'wishlist-assets.json', wishlist, { overwrite: true }); } catch { /* ignorar */ }
    }

    await syncWithDrive();
    setStatus(`✓ "${file.name}" eliminado de la cola de Colab.`);
    showToast(`Eliminado: ${file.name} 🗑`);
  } catch (err) {
    setStatus(`⚠ No se pudo borrar "${file.name}": ${String(err?.message || err)}`);
  }
}

function renderWishlist() {
  if (wishlistCountEl) wishlistCountEl.textContent = String(wishlist.length);
  if (!wishlistEl) return;
  wishlistEl.innerHTML = '';

  if (wishlist.length === 0) {
    wishlistEl.innerHTML = '<div class="cf-empty">Sin activos pendientes. Genera un guion en Studio o agrega uno aquí arriba.</div>';
    updateActiveHeader();
    return;
  }

  wishlist.forEach((item, idx) => {
    const st = getItemStatus(item);
    const row = document.createElement('div');
    row.className = 'cf-item' + (idx === selectedIndex ? ' active' : '');
    row.innerHTML = `
      <div class="cf-item-info">
        <div class="cf-item-name">${item.name || 'Activo'}</div>
        <div class="cf-item-meta">${item.genre || 'general'}${item.reason ? ` · ${item.reason}` : ''}</div>
      </div>
      <span class="cf-badge ${st}">${statusLabel(st)}</span>
    `;
    row.addEventListener('click', () => selectItem(idx));
    wishlistEl.appendChild(row);
  });

  updateActiveHeader();
}

function selectItem(idx) {
  selectedIndex = idx;
  const item = wishlist[idx];
  if (item) {
    if (inpName) inpName.value = item.name || '';
    if (inpDesc) inpDesc.value = item.reason || '';
  }
  setStatus('');
  renderWishlist();
}

function renderDriveQueue() {
  if (driveQueueCountEl) driveQueueCountEl.textContent = String(driveQueueFiles.length);
  if (galleryCountEl) galleryCountEl.textContent = String(driveQueueFiles.length);
  if (queuePillEl) queuePillEl.textContent = `${driveQueueFiles.length} en cola Colab`;

  if (driveQueueListEl) driveQueueListEl.innerHTML = '';
  if (galleryGridEl) galleryGridEl.innerHTML = '';

  if (!driveSync.isConnected()) {
    if (driveQueueListEl) {
      driveQueueListEl.innerHTML = '<div class="cf-empty">Conecta Google Drive para ver las imágenes listas para Colab.</div>';
    }
    if (galleryGridEl) {
      galleryGridEl.innerHTML = '<div class="cf-empty">Conecta Google Drive y sube imágenes para verlas aquí.</div>';
    }
    return;
  }

  if (driveQueueFiles.length === 0) {
    if (driveQueueListEl) {
      driveQueueListEl.innerHTML = '<div class="cf-empty">Cola vacía. Pega o sube imágenes y pulsa "Enviar a Drive".</div>';
    }
    if (galleryGridEl) {
      galleryGridEl.innerHTML = '<div class="cf-empty">Todavía no hay imágenes en GhibliStudio/colab-queue/.</div>';
    }
    return;
  }

  for (const f of driveQueueFiles) {
    const isViewing = viewingDriveFile?.id === f.id;

    // 1) Fila compacta en la barra lateral (con miniatura + clic para ver + botón borrar)
    if (driveQueueListEl) {
      const row = document.createElement('div');
      row.className = 'cf-item' + (isViewing ? ' active' : '');

      const miniImg = document.createElement('img');
      miniImg.className = 'cf-queue-thumb';
      miniImg.alt = f.name;

      const info = document.createElement('div');
      info.className = 'cf-item-info';
      info.innerHTML = `<div class="cf-item-name">${f.name}</div>`;

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'cf-del-mini';
      delBtn.title = `Borrar ${f.name} de la cola de Drive`;
      delBtn.textContent = '🗑';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteDriveQueueFile(f);
      });

      row.appendChild(miniImg);
      row.appendChild(info);
      row.appendChild(delBtn);
      row.addEventListener('click', () => inspectDriveFile(f));
      driveQueueListEl.appendChild(row);

      getDriveFileThumb(f).then((entry) => {
        if (entry?.url) miniImg.src = entry.url;
      });
    }

    // 2) Tarjeta visual en el Visor de galería (debajo de la vista previa principal)
    if (galleryGridEl) {
      const card = document.createElement('div');
      card.className = 'cf-thumb-card' + (isViewing ? ' active' : '');

      const wrap = document.createElement('div');
      wrap.className = 'cf-thumb-img-wrap';
      const img = document.createElement('img');
      img.alt = f.name;
      wrap.appendChild(img);

      const label = document.createElement('div');
      label.className = 'cf-thumb-name';
      label.title = f.name;
      label.textContent = f.name;

      const delCorner = document.createElement('button');
      delCorner.type = 'button';
      delCorner.className = 'cf-thumb-del';
      delCorner.title = `Eliminar ${f.name} de Drive`;
      delCorner.textContent = '✕';
      delCorner.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteDriveQueueFile(f);
      });

      card.appendChild(wrap);
      card.appendChild(label);
      card.appendChild(delCorner);
      card.addEventListener('click', () => inspectDriveFile(f));
      galleryGridEl.appendChild(card);

      getDriveFileThumb(f).then((entry) => {
        if (entry?.url) img.src = entry.url;
      });
    }
  }
}

async function syncWithDrive() {
  if (!driveSync.isConnected()) return;
  try {
    const [remoteWish, qFiles, aFiles] = await Promise.all([
      driveSync.loadJsonFileByName('scenes', 'wishlist-assets.json').catch(() => null),
      driveSync.listFiles('colabQueue').catch(() => []),
      driveSync.listFiles('assets').catch(() => []),
    ]);

    if (Array.isArray(remoteWish) && remoteWish.length > 0) {
      wishlist = addWishlistAssets(wishlist, remoteWish);
      saveWishlistAssets(wishlist);
    }

    driveQueueFiles = qFiles.filter((f) => /\.(png|jpe?g|webp)$/i.test(f.name));
    driveAssetGlbs = new Set(
      aFiles
        .filter((f) => /\.(glb|gltf)$/i.test(f.name))
        .map((f) => slugifyName(f.name.replace(/\.(glb|gltf)$/i, '')))
    );

    if (selectedIndex < 0 && wishlist.length > 0) selectItem(0);
    renderWishlist();
    renderDriveQueue();
  } catch (err) {
    showToast(`No se pudo sincronizar Drive: ${err?.message || err}`);
  }
}

// ==================== EVENTOS ====================

btnDrive?.addEventListener('click', async () => {
  try {
    if (driveSync.isConnected()) {
      await syncWithDrive();
      showToast('Google Drive sincronizado ✓');
      return;
    }
    let clientId = driveSync.getStoredClientId();
    if (!clientId) {
      clientId = window.prompt('Pega tu Google OAuth Client ID (se guarda solo en este navegador):', '') || '';
      if (!clientId.trim()) return;
      // Guardar primero y pedir un nuevo clic limpio para que el navegador no bloquee el popup tras window.prompt()
      driveSync.setClientId(clientId);
      showToast('Client ID guardado ✓ Toca de nuevo "☁ Conectar Google Drive" para iniciar sesión.');
      return;
    }
    btnDrive.textContent = 'Conectando Drive...';
    await driveSync.connect(clientId);
    btnDrive.textContent = '☁ Drive conectado ✓';
    btnDrive.classList.add('success');
    await syncWithDrive();
    showToast('Conectado a GhibliStudio/colab-queue ✓');
  } catch (err) {
    btnDrive.textContent = '☁ Conectar Google Drive';
    showToast(String(err?.message || 'No se pudo conectar Drive'));
  }
});

// Si el usuario conecta Google Drive en otra pestaña (ej. studio.html), reflejarlo aquí al instante
window.addEventListener('storage', (e) => {
  if (e.key !== 'ghibli_studio_google_token_v1') return;
  driveSync._restoreSessionToken();
  if (driveSync.isConnected()) {
    if (btnDrive) {
      btnDrive.textContent = '☁ Drive conectado ✓';
      btnDrive.classList.add('success');
    }
    driveSync.ensureStudioFolders().then(() => syncWithDrive()).catch(() => {});
    showToast('Google Drive conectado desde Studio ✓');
  }
});

btnSync?.addEventListener('click', async () => {
  if (!driveSync.isConnected()) {
    showToast('Conecta Google Drive primero');
    return;
  }
  await syncWithDrive();
  showToast('Lista y cola actualizadas ✓');
});

addForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = (inpNew?.value || '').trim();
  if (!name) return;
  wishlist = addWishlistAssets(wishlist, [{ name, reason: '' }], { genre: 'manual' });
  saveWishlistAssets(wishlist);
  if (inpNew) inpNew.value = '';
  selectItem(0);
  if (driveSync.isConnected()) {
    try { await driveSync.saveJsonFile('scenes', 'wishlist-assets.json', wishlist, { overwrite: true }); } catch { /* ignorar */ }
  }
  showToast(`"${name}" agregado al registro`);
});

[inpName, inpDesc, selView, selStyle].forEach((el) => {
  el?.addEventListener('input', updateActiveHeader);
  el?.addEventListener('change', updateActiveHeader);
});

btnGenerate?.addEventListener('click', async () => {
  const name = (inpName?.value || '').trim();
  if (!name) {
    showToast('Escribe primero el nombre del objeto');
    inpName?.focus();
    return;
  }

  btnGenerate.disabled = true;
  setStatus('🎨 Generando imagen 2D limpia estilo Ghibli (vista 3/4, fondo blanco)...');

  try {
    const res = await fetch('/api/generate-concept-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        description: inpDesc?.value || '',
        viewAngle: selView?.value || 'three_quarter',
        stylePreset: selStyle?.value || 'ghibli_gouache',
      }),
    });
    const data = await res.json();
    if (data.promptUsed && promptPreviewEl) {
      promptPreviewEl.textContent = data.promptUsed;
    }

    if (!res.ok || data.fallback || !data.base64) {
      throw new Error(data.error || 'No se pudo generar la imagen automáticamente.');
    }

    const bin = atob(data.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: data.mimeType || 'image/png' });

    setPreviewFromBlob(blob);
    setStatus(`✓ Imagen generada con ${data.model}. Si te gusta, pulsa "Enviar a Drive (colab-queue)".`);
    showToast('Imagen lista para 3D ✓');
  } catch (err) {
    setStatus(`⚠ ${String(err?.message || err)} Puedes subir una imagen propia o copiar el prompt optimizado abajo.`);
  } finally {
    btnGenerate.disabled = false;
  }
});

// Convierte cualquier imagen (WebP/JPEG/PNG) a un PNG real limpio para Drive y Colab
async function normalizeBlobToPng(blob) {
  if (!blob) return null;
  if (blob.type === 'image/png') return blob;
  try {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close?.();
    const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return pngBlob || blob;
  } catch {
    return blob;
  }
}

async function loadImageFromSource(rawBlob, sourceLabel) {
  if (!rawBlob || !String(rawBlob.type || '').startsWith('image/')) {
    showToast('El archivo o portapapeles no contiene una imagen válida');
    return;
  }
  const pngBlob = await normalizeBlobToPng(rawBlob);
  setPreviewFromBlob(pngBlob);
  setStatus(`✓ ${sourceLabel}. Revisa que tenga fondo limpio y pulsa "☁ Enviar a Drive (colab-queue)".`);
  showToast('Imagen lista para enviar a Colab ✓');
}

inpUpload?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  if (inpName && !inpName.value.trim()) {
    inpName.value = file.name.replace(/\.[^.]+$/, '');
    updateActiveHeader();
  }
  await loadImageFromSource(file, `Imagen "${file.name}" cargada`);
});

// Pegar imagen con botón dedicado (ideal para Surface / tablet o ratón)
btnPasteImg?.addEventListener('click', async () => {
  if (!navigator.clipboard?.read) {
    showToast('Usa Ctrl + V directamente en esta página para pegar la imagen');
    return;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imgType = item.types.find((t) => t.startsWith('image/'));
      if (imgType) {
        const blob = await item.getType(imgType);
        await loadImageFromSource(blob, 'Imagen pegada desde el portapapeles');
        return;
      }
    }
    showToast('No hay ninguna imagen copiada en el portapapeles (haz clic derecho → Copiar imagen)');
  } catch {
    showToast('Presiona Ctrl + V en la página para pegar la imagen copiada');
  }
});

// Pegar imagen global con Ctrl + V desde cualquier parte de la página
window.addEventListener('paste', async (e) => {
  const items = Array.from(e.clipboardData?.items || []);
  const imgItem = items.find((it) => it.type && it.type.startsWith('image/'));
  if (!imgItem) return; // Si pega texto en un input, no interferir
  e.preventDefault();
  const file = imgItem.getAsFile();
  if (file) {
    await loadImageFromSource(file, 'Imagen pegada con Ctrl + V');
  }
});

// Arrastrar y soltar imagen sobre el recuadro de vista previa
if (previewWrapEl) {
  previewWrapEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    previewWrapEl.classList.add('drag-over');
  });
  previewWrapEl.addEventListener('dragleave', () => {
    previewWrapEl.classList.remove('drag-over');
  });
  previewWrapEl.addEventListener('drop', async (e) => {
    e.preventDefault();
    previewWrapEl.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (inpName && !inpName.value.trim()) {
      inpName.value = file.name.replace(/\.[^.]+$/, '');
      updateActiveHeader();
    }
    await loadImageFromSource(file, `Imagen "${file.name}" soltada`);
  });
}

btnCopyPrompt?.addEventListener('click', async () => {
  const txt = buildLocalPromptPreview();
  if (promptPreviewEl) promptPreviewEl.textContent = txt;
  try {
    await navigator.clipboard.writeText(txt);
    showToast('Prompt (desde cero) copiado 📋 Pégalo en Gemini o Meta IA y vuelve con Ctrl + V');
  } catch {
    showToast('Abre "Ver prompt optimizado" abajo para copiarlo');
  }
});

btnCopyPhotoPrompt?.addEventListener('click', async () => {
  const txt = buildPhotoConversionPrompt();
  if (promptPreviewEl) promptPreviewEl.textContent = txt;
  try {
    await navigator.clipboard.writeText(txt);
    showToast('Prompt para convertir foto copiado 🖼 Adjunta tu foto en Gemini/Meta IA, pégalo y vuelve con Ctrl + V');
  } catch {
    showToast('Abre "Ver prompt optimizado" abajo para copiarlo');
  }
});

btnSendDrive?.addEventListener('click', async () => {
  if (!currentImageBlob) return;
  const name = (inpName?.value || '').trim() || 'activo_3d';
  const slug = slugifyName(name);
  const filename = `${slug}.png`;

  if (!driveSync.isConnected()) {
    showToast('Primero pulsa "☁ Conectar Google Drive" arriba a la derecha');
    return;
  }

  btnSendDrive.disabled = true;
  setStatus(`☁ Subiendo ${filename} a GhibliStudio/colab-queue/...`);

  try {
    const uploaded = await driveSync.uploadBlob('colabQueue', filename, currentImageBlob, 'image/png', { overwrite: true });

    // Invalidar miniatura en caché si sobrescribimos un archivo ya existente
    if (uploaded?.id && driveThumbCache.has(uploaded.id)) {
      const old = driveThumbCache.get(uploaded.id);
      if (old?.url) URL.revokeObjectURL(old.url);
      driveThumbCache.delete(uploaded.id);
    }

    // Marcar estado en wishlist
    if (selectedIndex >= 0 && wishlist[selectedIndex]) {
      wishlist[selectedIndex].status = 'queued';
      saveWishlistAssets(wishlist);
      try { await driveSync.saveJsonFile('scenes', 'wishlist-assets.json', wishlist, { overwrite: true }); } catch { /* ignorar */ }
    }

    if (uploaded?.id) {
      viewingDriveFile = { id: uploaded.id, name: filename };
      if (btnDeleteDrive) btnDeleteDrive.classList.remove('hidden');
    }

    await syncWithDrive();
    setStatus(`✓ "${filename}" ya está en GhibliStudio/colab-queue/. Junta los que quieras y abre Colab con 1 clic.`);
    showToast(`Enviado a colab-queue (${filename}) ✓`);
  } catch (err) {
    setStatus(`⚠ Error al subir a Drive: ${String(err?.message || err)}`);
  } finally {
    btnSendDrive.disabled = false;
  }
});

// Volver a la imagen anterior (deshacer pegado/subida equivocada)
btnUndoImg?.addEventListener('click', () => {
  if (previewHistory.length === 0) return;
  const prev = previewHistory.pop();
  setPreviewFromBlob(prev.blob, { pushHistory: false, driveFile: prev.driveFile });
  setStatus(prev.blob ? '↩ Volviste a la imagen anterior.' : '↩ Vista previa vaciada.');
  renderDriveQueue();
});

// Quitar la imagen actual de la vista previa para pegar otra limpia
btnClearImg?.addEventListener('click', () => {
  if (!currentImageBlob) return;
  setPreviewFromBlob(null, { pushHistory: true, driveFile: null });
  setStatus('✕ Vista previa limpia. Pega una nueva imagen con Ctrl + V.');
  renderDriveQueue();
});

// Borrar de Google Drive el archivo actualmente inspeccionado
btnDeleteDrive?.addEventListener('click', async () => {
  if (!viewingDriveFile) return;
  await deleteDriveQueueFile(viewingDriveFile);
});

btnDownload?.addEventListener('click', () => {
  if (!currentImageBlob) return;
  const slug = slugifyName(inpName?.value || 'activo_3d');
  const url = URL.createObjectURL(currentImageBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug}.png`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 400);
});

// Inicialización: leer parámetro ?asset=... si viene desde studio.html
(() => {
  const params = new URLSearchParams(window.location.search);
  const presetAsset = params.get('asset');
  if (presetAsset) {
    const idx = wishlist.findIndex((w) => String(w.name || '').toLowerCase() === presetAsset.toLowerCase());
    if (idx >= 0) {
      selectItem(idx);
    } else {
      if (inpName) inpName.value = presetAsset;
      updateActiveHeader();
    }
  } else if (wishlist.length > 0) {
    selectItem(0);
  } else {
    updateActiveHeader();
  }
  renderWishlist();
  renderDriveQueue();

  // Si el usuario ya conectó Google Drive en Studio, sincronizar automáticamente sin pedir popup otra vez
  if (driveSync.isConnected()) {
    if (btnDrive) {
      btnDrive.textContent = '☁ Drive conectado ✓';
      btnDrive.classList.add('success');
    }
    driveSync.ensureStudioFolders().then(() => syncWithDrive()).catch(() => {});
  }
})();
