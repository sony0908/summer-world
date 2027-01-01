/**
 * Conector directo de Google Drive (OAuth 2.0 en navegador con Google Identity Services).
 * - Scope seguro: https://www.googleapis.com/auth/drive.file (solo accede a la carpeta GhibliStudio).
 * - Sube y descarga archivos pesados (.glb, .webm, .png, .json) directo entre navegador y Drive
 *   sin pasar por servidores intermedios ni sobrecargar la web en Vercel.
 */

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const CLIENT_ID_STORAGE_KEY = 'ghibli_studio_google_client_id';
const TOKEN_SESSION_KEY = 'ghibli_studio_google_token_v1';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

let gisLoadPromise = null;

function loadGoogleIdentityScript() {
  if (typeof window === 'undefined') return Promise.reject(new Error('No browser'));
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('No se pudo cargar Google Identity Services'));
    };
    document.head.appendChild(s);
  });
  return gisLoadPromise;
}

export class GoogleDriveSync {
  constructor() {
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.tokenClient = null;
    this.clientId = this.getStoredClientId();
    this.folders = {
      root: null,
      assets: null,
      scenarios: null,
      audio: null,
      scripts: null,
      videos: null,
      scenes: null,
      colabQueue: null,
    };
    this._onStatusChange = () => {};

    // 1) Si volvemos de un inicio de sesión sin popup (redirect), leer #access_token de la URL
    this._restoreTokenFromHash();
    // 2) Restaurar sesión activa de Drive si ya se conectó en otra página (Studio / Fábrica 3D / Sketch3D)
    if (!this.isConnected()) {
      this._restoreSessionToken();
    }
    // 3) Precargar script de Google en segundo plano para que el clic abra el popup de forma síncrona sin bloqueo
    if (typeof window !== 'undefined') {
      loadGoogleIdentityScript().catch(() => {});
    }
  }

  _restoreTokenFromHash() {
    if (typeof window === 'undefined') return;
    try {
      const hash = window.location.hash || '';
      if (!hash.includes('access_token=')) return;
      const params = new URLSearchParams(hash.replace(/^#/, ''));
      const token = params.get('access_token');
      const expiresIn = Number(params.get('expires_in')) || 3500;
      if (token) {
        this.accessToken = token;
        this.tokenExpiresAt = Date.now() + expiresIn * 1000;
        this._saveSessionToken();
        // Limpiar el token de la barra de direcciones por seguridad y orden
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch { /* ignorar */ }
  }

  _restoreSessionToken() {
    try {
      const raw = localStorage.getItem(TOKEN_SESSION_KEY) || sessionStorage.getItem(TOKEN_SESSION_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.accessToken && Number(parsed.tokenExpiresAt) > Date.now() + 30_000) {
        this.accessToken = parsed.accessToken;
        this.tokenExpiresAt = Number(parsed.tokenExpiresAt);
      } else {
        localStorage.removeItem(TOKEN_SESSION_KEY);
        sessionStorage.removeItem(TOKEN_SESSION_KEY);
      }
    } catch { /* ignorar */ }
  }

  _saveSessionToken() {
    try {
      if (this.accessToken && this.tokenExpiresAt > Date.now()) {
        const payload = JSON.stringify({
          accessToken: this.accessToken,
          tokenExpiresAt: this.tokenExpiresAt,
        });
        localStorage.setItem(TOKEN_SESSION_KEY, payload);
        sessionStorage.setItem(TOKEN_SESSION_KEY, payload);
      } else {
        localStorage.removeItem(TOKEN_SESSION_KEY);
        sessionStorage.removeItem(TOKEN_SESSION_KEY);
      }
    } catch { /* ignorar */ }
  }

  onStatusChange(cb) {
    this._onStatusChange = cb;
  }

  getStoredClientId() {
    const envId = (import.meta?.env?.VITE_GOOGLE_CLIENT_ID || '').trim();
    if (envId) return envId;
    try {
      return (localStorage.getItem(CLIENT_ID_STORAGE_KEY) || '').trim();
    } catch {
      return '';
    }
  }

  setClientId(id) {
    this.clientId = (id || '').trim();
    try {
      if (this.clientId) localStorage.setItem(CLIENT_ID_STORAGE_KEY, this.clientId);
      else localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
    } catch { /* ignore */ }
  }

  isConnected() {
    return Boolean(this.accessToken && Date.now() < this.tokenExpiresAt - 15_000);
  }

  connectWithRedirect(customClientId = '') {
    if (customClientId) this.setClientId(customClientId);
    if (!this.clientId) {
      throw new Error('Falta el Google OAuth Client ID (configúralo en el panel o en VITE_GOOGLE_CLIENT_ID).');
    }
    const redirectUri = `${window.location.origin}${window.location.pathname}`;
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'token');
    url.searchParams.set('scope', DRIVE_SCOPE);
    url.searchParams.set('include_granted_scopes', 'true');
    url.searchParams.set('prompt', 'select_account');
    window.location.assign(url.toString());
  }

  async connect(customClientId = '') {
    if (customClientId) this.setClientId(customClientId);
    if (!this.clientId) {
      throw new Error('Falta el Google OAuth Client ID (configúralo en el panel o en VITE_GOOGLE_CLIENT_ID).');
    }

    // Si ya hay un token válido en sesión (por ejemplo desde Studio), reutilizarlo sin abrir popup
    if (this.isConnected()) {
      await this.ensureStudioFolders();
      this._onStatusChange(true);
      return true;
    }

    // Solo esperar el script si aún no terminó de precargarse
    if (!window.google?.accounts?.oauth2) {
      await loadGoogleIdentityScript();
    }

    await new Promise((resolve, reject) => {
      this.tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: this.clientId,
        scope: DRIVE_SCOPE,
        callback: (resp) => {
          if (resp.error) {
            reject(new Error(resp.error_description || resp.error));
            return;
          }
          this.accessToken = resp.access_token;
          const ttlSec = Number(resp.expires_in) || 3500;
          this.tokenExpiresAt = Date.now() + ttlSec * 1000;
          this._saveSessionToken();
          resolve();
        },
        error_callback: (err) => {
          const rawMsg = String(err?.message || err?.type || '');
          // Si el navegador bloquea el popup por cualquier motivo, cambiar automáticamente a inicio de sesión en esta misma pestaña
          if (/popup/i.test(rawMsg)) {
            try {
              this.connectWithRedirect();
              return;
            } catch (redirErr) {
              reject(redirErr);
              return;
            }
          }
          reject(new Error(rawMsg || 'Autenticación con Google cancelada'));
        },
      });
      this.tokenClient.requestAccessToken({ prompt: this.accessToken ? '' : 'consent' });
    });

    await this.ensureStudioFolders();
    this._onStatusChange(true);
    return true;
  }

  disconnect() {
    if (this.accessToken && window.google?.accounts?.oauth2) {
      try {
        window.google.accounts.oauth2.revoke(this.accessToken);
      } catch { /* ignore */ }
    }
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this._saveSessionToken();
    this.folders = {
      root: null,
      assets: null,
      scenarios: null,
      audio: null,
      scripts: null,
      videos: null,
      scenes: null,
      colabQueue: null,
    };
    this._onStatusChange(false);
  }

  async _fetchAuth(url, options = {}) {
    if (!this.isConnected()) {
      throw new Error('Google Drive no está conectado.');
    }
    const headers = new Headers(options.headers || {});
    headers.set('Authorization', `Bearer ${this.accessToken}`);
    const res = await fetch(url, { ...options, headers });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Error Google Drive (${res.status}): ${txt.slice(0, 180)}`);
    }
    return res;
  }

  async _findOrCreateFolder(name, parentId = null) {
    const parentClause = parentId ? ` and '${parentId}' in parents` : ` and 'root' in parents`;
    const q = `mimeType='application/vnd.google-apps.folder' and name='${name}' and trashed=false${parentClause}`;
    const res = await this._fetchAuth(
      `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&spaces=drive`
    );
    const data = await res.json();
    if (data.files && data.files.length > 0) {
      return data.files[0].id;
    }

    const meta = {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    };
    const createRes = await this._fetchAuth(`${DRIVE_API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(meta),
    });
    const created = await createRes.json();
    return created.id;
  }

  async ensureStudioFolders() {
    if (
      this.folders.root &&
      this.folders.assets &&
      this.folders.scenarios &&
      this.folders.audio &&
      this.folders.scripts &&
      this.folders.videos &&
      this.folders.scenes &&
      this.folders.colabQueue
    ) {
      return this.folders;
    }
    const rootId = await this._findOrCreateFolder('GhibliStudio');
    const [assetsId, scenariosId, audioId, scriptsId, videosId, scenesId, colabQueueId] = await Promise.all([
      this._findOrCreateFolder('assets-3d', rootId),
      this._findOrCreateFolder('scenarios', rootId),
      this._findOrCreateFolder('audio', rootId),
      this._findOrCreateFolder('scripts', rootId),
      this._findOrCreateFolder('videos', rootId),
      this._findOrCreateFolder('scenes', rootId),
      this._findOrCreateFolder('colab-queue', rootId),
    ]);
    this.folders = {
      root: rootId,
      assets: assetsId,
      scenarios: scenariosId,
      audio: audioId,
      scripts: scriptsId,
      videos: videosId,
      scenes: scenesId,
      colabQueue: colabQueueId,
    };
    return this.folders;
  }

  async listFiles(folderKey = 'assets') {
    await this.ensureStudioFolders();
    const folderId = this.folders[folderKey];
    if (!folderId) return [];
    const q = `'${folderId}' in parents and trashed=false`;
    const res = await this._fetchAuth(
      `${DRIVE_API}/files?q=${encodeURIComponent(q)}&orderBy=modifiedTime desc&pageSize=60&fields=files(id,name,mimeType,size,modifiedTime)`
    );
    const data = await res.json();
    return data.files || [];
  }

  async findFileByName(folderKey, filename) {
    await this.ensureStudioFolders();
    const folderId = this.folders[folderKey];
    const safeName = filename.replace(/'/g, "\\'");
    const q = `name='${safeName}' and '${folderId}' in parents and trashed=false`;
    const res = await this._fetchAuth(`${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)`);
    const data = await res.json();
    return data.files?.[0] || null;
  }

  /**
   * Sube cualquier Blob (.webm, .png, .glb, .json) directo a la subcarpeta elegida.
   * Usa Resumable Upload para archivos >= 4 MB (videos largos sin límites).
   */
  async uploadBlob(folderKey, filename, blob, mimeType = '', { overwrite = false } = {}) {
    await this.ensureStudioFolders();
    const folderId = this.folders[folderKey];
    const finalMime = mimeType || blob.type || 'application/octet-stream';

    let existingId = null;
    if (overwrite) {
      const found = await this.findFileByName(folderKey, filename);
      if (found) existingId = found.id;
    }

    if (blob.size >= 4 * 1024 * 1024) {
      return this._uploadResumable(folderId, filename, blob, finalMime, existingId);
    }
    return this._uploadMultipart(folderId, filename, blob, finalMime, existingId);
  }

  async _uploadMultipart(folderId, filename, blob, mimeType, existingId) {
    const metadata = existingId
      ? { name: filename, mimeType }
      : { name: filename, mimeType, parents: [folderId] };

    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('file', blob, filename);

    const url = existingId
      ? `${UPLOAD_API}/files/${existingId}?uploadType=multipart&fields=id,name,webViewLink`
      : `${UPLOAD_API}/files?uploadType=multipart&fields=id,name,webViewLink`;

    const res = await this._fetchAuth(url, {
      method: existingId ? 'PATCH' : 'POST',
      body: form,
    });
    return res.json();
  }

  async _uploadResumable(folderId, filename, blob, mimeType, existingId) {
    const metadata = existingId
      ? { name: filename, mimeType }
      : { name: filename, mimeType, parents: [folderId] };

    const initUrl = existingId
      ? `${UPLOAD_API}/files/${existingId}?uploadType=resumable&fields=id,name,webViewLink`
      : `${UPLOAD_API}/files?uploadType=resumable&fields=id,name,webViewLink`;

    const initRes = await this._fetchAuth(initUrl, {
      method: existingId ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(blob.size),
      },
      body: JSON.stringify(metadata),
    });

    const uploadUrl = initRes.headers.get('Location');
    if (!uploadUrl) throw new Error('Google Drive no devolvió URL de subida resumable');

    const putRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': mimeType },
      body: blob,
    });
    if (!putRes.ok) {
      throw new Error(`Fallo al subir video/archivo (${putRes.status})`);
    }
    return putRes.json();
  }

  async downloadBlob(fileId) {
    const res = await this._fetchAuth(`${DRIVE_API}/files/${fileId}?alt=media`);
    return res.blob();
  }

  async deleteFile(fileId) {
    await this._fetchAuth(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, {
      method: 'DELETE',
    });
    return true;
  }

  async saveJsonFile(folderKey, filename, data, { overwrite = true } = {}) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    return this.uploadBlob(folderKey, filename, blob, 'application/json', { overwrite });
  }

  async loadJsonFileByName(folderKey, filename) {
    const found = await this.findFileByName(folderKey, filename);
    if (!found) return null;
    const blob = await this.downloadBlob(found.id);
    const text = await blob.text();
    return JSON.parse(text);
  }
}
