/**
 * Sala de Guion Pro — Módulo independiente del Estudio 3D:
 * - Formato profesional Audio / Video (AV) para videos narrados (Narración, Tono vocal, SFX, Plano, Idea visual).
 * - Medidor real de ritmo (palabras por segundo ~2.4 pal/s) + auto-ajuste de duración por toma.
 * - Edición quirúrgica con Gemini: 3 Ganchos para Toma 1 + Reescritura individual por toma + Reordenar/Duplicar.
 * - Modo "Fuente Real" (sin inventar datos) + Biblia de Serie reutilizable.
 * - Biblioteca de Guiones en Google Drive (GhibliStudio/scripts/) y exportación local .json.
 */

const BIBLE_STORAGE_KEY = 'ghibli_studio_series_bible_v1';
const SHOT_TYPES = ['Plano General', 'Plano Medio', 'Primer Plano', 'Contrapicado', 'Detalle'];

function countWords(text) {
  const clean = String(text || '').trim();
  return clean ? clean.split(/\s+/).length : 0;
}

function estimateSeconds(words) {
  if (words <= 0) return 4;
  return Math.max(2.5, Math.min(15, Math.round((words / 2.4) * 2) / 2));
}

export class ScriptStudio {
  constructor({ driveSync, showToast, onSendTo3D, onBusyChange }) {
    this.driveSync = driveSync;
    this.showToast = showToast || (() => {});
    this.onSendTo3D = onSendTo3D || (() => {});
    this.onBusyChange = onBusyChange || (() => {});
    this.blocks = [];

    // Referencias DOM
    this.modal = document.getElementById('script-studio-modal');
    this.genreEl = document.getElementById('ss-genre');
    this.durationEl = document.getElementById('ss-duration');
    this.structureEl = document.getElementById('ss-structure');
    this.audienceEl = document.getElementById('ss-audience');
    this.ideaEl = document.getElementById('ss-idea');
    this.sourceEl = document.getElementById('ss-source');
    this.strictSourceEl = document.getElementById('ss-strict-source');
    this.bibleEl = document.getElementById('ss-bible');
    this.statusEl = document.getElementById('ss-status');
    this.titleEl = document.getElementById('ss-title');
    this.blocksEl = document.getElementById('ss-blocks');
    this.totalDurEl = document.getElementById('ss-total-dur');
    this.hooksBoxEl = document.getElementById('ss-hooks-box');
    this.hooksListEl = document.getElementById('ss-hooks-list');
    this.driveScriptsEl = document.getElementById('ss-drive-scripts');

    this.btnGenerate = document.getElementById('btn-ss-generate');
    this.btnAlt = document.getElementById('btn-ss-alt');
    this.btnHooks = document.getElementById('btn-ss-hooks');
    this.btnAddBlock = document.getElementById('btn-ss-add-block');
    this.btnSaveDraft = document.getElementById('btn-ss-save-draft');
    this.inpLoadDraft = document.getElementById('inp-ss-load-draft');
    this.btnSaveBible = document.getElementById('btn-ss-save-bible');
    this.btnTo3d = document.getElementById('btn-ss-to-3d');

    this._loadLocalBible();
    this._bindEvents();
  }

  _loadLocalBible() {
    try {
      const saved = localStorage.getItem(BIBLE_STORAGE_KEY) || '';
      if (this.bibleEl && saved) this.bibleEl.value = saved;
    } catch { /* ignore */ }
  }

  _bindEvents() {
    document.getElementById('btn-ss-close')?.addEventListener('click', () => this.close());
    this.modal?.addEventListener('click', (e) => {
      if (e.target === this.modal) this.close();
    });

    this.btnGenerate?.addEventListener('click', () => this.generateScript({ alternativeAngle: false }));
    this.btnAlt?.addEventListener('click', () => this.generateScript({ alternativeAngle: true }));
    this.btnHooks?.addEventListener('click', () => this.generateHooks());

    this.btnAddBlock?.addEventListener('click', () => {
      this.blocks.push({
        shot: this.blocks.length + 1,
        durationSec: 5,
        narration: '',
        voiceTone: 'natural',
        sfx: '',
        shotType: 'Plano Medio',
        visualHint: '',
      });
      this.renderBlocks();
    });

    this.btnSaveBible?.addEventListener('click', () => this.saveBible());
    this.btnSaveDraft?.addEventListener('click', () => this.saveScriptDraft());
    this.inpLoadDraft?.addEventListener('change', (e) => this._handleLoadLocalDraft(e));

    this.btnTo3d?.addEventListener('click', () => {
      if (this.blocks.length === 0) {
        this.setStatus('Primero redacta o agrega al menos una toma al guion.', 'err');
        return;
      }
      const payload = {
        title: (this.titleEl?.value || this.ideaEl?.value || 'Corto Ghibli').trim().slice(0, 60),
        genre: this.genreEl?.value || 'ciencia_datos',
        scriptText: this.serializeBlocksToScriptText(),
        blocks: this.blocks,
      };
      this.close();
      this.onSendTo3D(payload);
    });
  }

  open({ genre, durationSec, idea } = {}) {
    if (genre && this.genreEl) this.genreEl.value = genre;
    if (durationSec && this.durationEl) this.durationEl.value = String(durationSec);
    if (idea && this.ideaEl && !this.ideaEl.value) this.ideaEl.value = idea;
    this.modal?.classList.remove('hidden');
    if (this.driveSync?.isConnected()) {
      this.refreshDriveScripts();
    }
  }

  close() {
    this.modal?.classList.add('hidden');
  }

  setStatus(msg, type = '') {
    if (!this.statusEl) return;
    this.statusEl.textContent = msg;
    this.statusEl.className = 'ss-status' + (type ? ` ${type}` : '');
  }

  setBlocksFromExternal(blocks, title = '') {
    if (Array.isArray(blocks)) {
      this.blocks = blocks.map((b, i) => ({
        shot: i + 1,
        durationSec: Number(b.durationSec) || 5,
        narration: b.narration || '',
        voiceTone: b.voiceTone || 'natural',
        sfx: b.sfx || '',
        shotType: b.shotType || 'Plano Medio',
        visualHint: b.visualHint || '',
      }));
      if (title && this.titleEl) this.titleEl.value = title;
      this.renderBlocks();
    }
  }

  serializeBlocksToScriptText() {
    return this.blocks
      .map((b, i) => {
        const meta = [b.shotType, b.voiceTone ? `Tono: ${b.voiceTone}` : '', b.sfx ? `SFX: ${b.sfx}` : '', b.visualHint ? `Visual: ${b.visualHint}` : '']
          .filter(Boolean)
          .join(' | ');
        return `[Toma ${i + 1} · ${b.durationSec || 5}s] ${b.narration || ''}${meta ? ` (${meta})` : ''}`;
      })
      .join('\n\n');
  }

  updateTotals() {
    if (!this.totalDurEl) return;
    const totalSec = this.blocks.reduce((acc, b) => acc + (Number(b.durationSec) || 5), 0);
    const totalWords = this.blocks.reduce((acc, b) => acc + countWords(b.narration), 0);
    this.totalDurEl.textContent = `${this.blocks.length} tomas · ${totalSec.toFixed(1)}s · ${totalWords} pal.`;
  }

  renderBlocks() {
    if (!this.blocksEl) return;
    this.updateTotals();
    if (this.blocks.length === 0) {
      this.blocksEl.innerHTML = '<div class="empty-note">Escribe tu idea (o pega una fuente real) a la izquierda y pulsa "✨ Redactar con Gemini", o agrega tomas manualmente con "+ Agregar toma".</div>';
      return;
    }

    this.blocksEl.innerHTML = '';
    this.blocks.forEach((b, idx) => {
      const words = countWords(b.narration);
      const dur = Math.max(1, Number(b.durationSec) || 5);
      const wps = words / dur;
      const paceClass = words === 0 ? '' : wps > 3.2 ? 'pace-fast' : wps > 2.7 ? 'pace-warn' : 'pace-ok';
      const recSec = estimateSeconds(words);

      const card = document.createElement('div');
      card.className = 'ss-block-card';
      card.innerHTML = `
        <div class="ss-block-top">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span>Toma #${idx + 1}</span>
            <select class="tl-select ss-shot-type" title="Tipo de plano">
              ${SHOT_TYPES.map((t) => `<option value="${t}" ${b.shotType === t ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
            <span class="pace-pill ${paceClass}" title="Ritmo ideal: ~2.4 palabras/seg">${words} pal · ${wps.toFixed(1)}/s</span>
          </div>
          <div style="display:flex;align-items:center;gap:3px;">
            <input type="number" min="2" max="15" step="0.5" class="ss-dur-input" value="${dur}" title="Duración (seg)" />
            <button type="button" class="mini-btn ss-auto-dur" title="Auto-ajustar a ${recSec}s según palabras">⏱</button>
            <button type="button" class="mini-btn ss-up" title="Subir toma">↑</button>
            <button type="button" class="mini-btn ss-down" title="Bajar toma">↓</button>
            <button type="button" class="mini-btn ss-dup" title="Duplicar toma">⧉</button>
            <button type="button" class="mini-btn ss-polish" title="Pulir solo esta toma con IA">✨</button>
            <button type="button" class="kf-del" title="Quitar toma">×</button>
          </div>
        </div>
        <textarea class="studio-textarea ss-narr" rows="2" placeholder="Texto que dirá el narrador (voz en off)..."></textarea>
        <div class="ss-av-row">
          <input type="text" class="studio-input ss-tone" placeholder="🎙 Tono vocal (ej. susurro tenso)" />
          <input type="text" class="studio-input ss-sfx" placeholder="🔊 SFX / Ambiente (ej. lluvia suave)" />
        </div>
        <input type="text" class="studio-input ss-vis" placeholder="🎥 Idea visual (qué ocurre en pantalla)..." />
      `;

      const shotTypeEl = card.querySelector('.ss-shot-type');
      const durInp = card.querySelector('.ss-dur-input');
      const pacePill = card.querySelector('.pace-pill');
      const narrEl = card.querySelector('.ss-narr');
      const toneEl = card.querySelector('.ss-tone');
      const sfxEl = card.querySelector('.ss-sfx');
      const visEl = card.querySelector('.ss-vis');

      narrEl.value = b.narration || '';
      toneEl.value = b.voiceTone || '';
      sfxEl.value = b.sfx || '';
      visEl.value = b.visualHint || '';

      const refreshPace = () => {
        const w = countWords(this.blocks[idx].narration);
        const d = Math.max(1, Number(this.blocks[idx].durationSec) || 5);
        const rate = w / d;
        pacePill.textContent = `${w} pal · ${rate.toFixed(1)}/s`;
        pacePill.className = `pace-pill ${w === 0 ? '' : rate > 3.2 ? 'pace-fast' : rate > 2.7 ? 'pace-warn' : 'pace-ok'}`;
        this.updateTotals();
      };

      shotTypeEl.addEventListener('change', (e) => { this.blocks[idx].shotType = e.target.value; });
      durInp.addEventListener('input', (e) => {
        this.blocks[idx].durationSec = Math.max(2, Math.min(15, Number(e.target.value) || 5));
        refreshPace();
      });
      narrEl.addEventListener('input', (e) => {
        this.blocks[idx].narration = e.target.value;
        refreshPace();
      });
      toneEl.addEventListener('input', (e) => { this.blocks[idx].voiceTone = e.target.value; });
      sfxEl.addEventListener('input', (e) => { this.blocks[idx].sfx = e.target.value; });
      visEl.addEventListener('input', (e) => { this.blocks[idx].visualHint = e.target.value; });

      card.querySelector('.ss-auto-dur').addEventListener('click', () => {
        const ideal = estimateSeconds(countWords(this.blocks[idx].narration));
        this.blocks[idx].durationSec = ideal;
        durInp.value = String(ideal);
        refreshPace();
      });

      card.querySelector('.ss-up').addEventListener('click', () => {
        if (idx === 0) return;
        [this.blocks[idx - 1], this.blocks[idx]] = [this.blocks[idx], this.blocks[idx - 1]];
        this.renderBlocks();
      });
      card.querySelector('.ss-down').addEventListener('click', () => {
        if (idx >= this.blocks.length - 1) return;
        [this.blocks[idx + 1], this.blocks[idx]] = [this.blocks[idx], this.blocks[idx + 1]];
        this.renderBlocks();
      });
      card.querySelector('.ss-dup').addEventListener('click', () => {
        this.blocks.splice(idx + 1, 0, { ...this.blocks[idx] });
        this.renderBlocks();
      });
      card.querySelector('.ss-polish').addEventListener('click', () => this.rewriteSingleShot(idx));
      card.querySelector('.kf-del').addEventListener('click', () => {
        this.blocks.splice(idx, 1);
        this.renderBlocks();
      });

      this.blocksEl.appendChild(card);
    });
  }

  async generateScript({ alternativeAngle = false } = {}) {
    const idea = this.ideaEl?.value?.trim() || '';
    const sourceText = this.sourceEl?.value?.trim() || '';
    if (!idea && !sourceText) {
      this.setStatus('Escribe una idea o pega una fuente real primero.', 'err');
      return;
    }

    this._setBusy(true);
    this.setStatus(alternativeAngle ? '⏳ Buscando un enfoque alternativo con Gemini…' : '⏳ Redactando guion AV con Gemini…');
    if (this.hooksBoxEl) this.hooksBoxEl.classList.add('hidden');

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 28000);
      let res;
      try {
        res = await fetch('/api/generate-script', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            action: 'generate',
            idea,
            genre: this.genreEl?.value || 'ciencia_datos',
            durationSec: Number(this.durationEl?.value) || 45,
            structure: this.structureEl?.value || 'auto',
            audience: this.audienceEl?.value || 'general',
            sourceText,
            strictSource: Boolean(this.strictSourceEl?.checked),
            bibleText: this.bibleEl?.value?.trim() || '',
            alternativeAngle,
          }),
        });
      } finally {
        clearTimeout(timer);
      }
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(payload.blocks)) {
        this.setStatus(`⚠ Error Gemini: ${payload?.error || `HTTP ${res.status}`}`, 'err');
        return;
      }

      this.blocks = payload.blocks;
      if (this.titleEl) this.titleEl.value = payload.title || (idea || 'Corto Ghibli').slice(0, 60);
      this.renderBlocks();
      this.setStatus(`✅ Guion AV creado con ${payload.model || 'Gemini'}. Ajusta ritmo, pule tomas o prueba 3 ganchos.`, 'ok');
    } catch (err) {
      const msg = err?.name === 'AbortError'
        ? 'Tiempo agotado (>28s) esperando a Gemini. Intenta de nuevo.'
        : (err?.message || 'sin respuesta de /api/generate-script');
      this.setStatus(`⚠ Error de conexión: ${msg}`, 'err');
    } finally {
      this._setBusy(false);
    }
  }

  async generateHooks() {
    const idea = this.ideaEl?.value?.trim() || this.blocks[0]?.narration || '';
    const sourceText = this.sourceEl?.value?.trim() || '';
    if (!idea && !sourceText) {
      this.setStatus('Escribe una idea o redacta un guion antes de pedir 3 ganchos.', 'err');
      return;
    }

    this._setBusy(true);
    this.setStatus('⏳ Creando 3 opciones de gancho para la Toma 1…');
    try {
      const res = await fetch('/api/generate-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'hooks',
          idea,
          genre: this.genreEl?.value || 'ciencia_datos',
          sourceText,
          bibleText: this.bibleEl?.value?.trim() || '',
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(payload.hooks) || payload.hooks.length === 0) {
        this.setStatus(`⚠ No se pudieron generar ganchos: ${payload?.error || `HTTP ${res.status}`}`, 'err');
        return;
      }

      this.hooksBoxEl?.classList.remove('hidden');
      this.hooksListEl.innerHTML = '';
      payload.hooks.forEach((h) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ss-hook-option';
        btn.innerHTML = `<strong>🎣 ${h.label || 'Opción'}</strong><span>"${h.narration}"</span>`;
        btn.addEventListener('click', () => {
          if (this.blocks.length === 0) {
            this.blocks.push({
              shot: 1,
              durationSec: estimateSeconds(countWords(h.narration)),
              narration: h.narration,
              voiceTone: h.voiceTone || 'intrigante',
              sfx: '',
              shotType: h.shotType || 'Primer Plano',
              visualHint: h.visualHint || '',
            });
          } else {
            this.blocks[0].narration = h.narration;
            if (h.voiceTone) this.blocks[0].voiceTone = h.voiceTone;
            if (h.visualHint) this.blocks[0].visualHint = h.visualHint;
            if (h.shotType) this.blocks[0].shotType = h.shotType;
            this.blocks[0].durationSec = estimateSeconds(countWords(h.narration));
          }
          this.hooksBoxEl?.classList.add('hidden');
          this.renderBlocks();
          this.setStatus('✅ Gancho aplicado a la Toma #1.', 'ok');
        });
        this.hooksListEl.appendChild(btn);
      });
      this.setStatus(`✅ 3 ganchos listos (${payload.model || 'Gemini'}). Haz clic en tu favorito para aplicarlo a la Toma #1.`, 'ok');
    } catch (err) {
      this.setStatus(`⚠ Error de conexión: ${err?.message || 'sin respuesta'}`, 'err');
    } finally {
      this._setBusy(false);
    }
  }

  async rewriteSingleShot(idx) {
    const cur = this.blocks[idx];
    if (!cur) return;
    const instruction = window.prompt(
      `¿Cómo quieres pulir la Toma #${idx + 1}?\n(Ej: "hazla más misteriosa", "más corta", "agrega un dato visual", "más poética")`,
      'Hazla más cinematográfica y atrapante'
    );
    if (!instruction || !instruction.trim()) return;

    this._setBusy(true);
    this.setStatus(`⏳ Puliendo Toma #${idx + 1} con Gemini…`);
    try {
      const res = await fetch('/api/generate-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'rewrite_shot',
          genre: this.genreEl?.value || 'ciencia_datos',
          currentBlock: { ...cur, shot: idx + 1 },
          prevNarration: this.blocks[idx - 1]?.narration || '',
          nextNarration: this.blocks[idx + 1]?.narration || '',
          instruction: instruction.trim(),
          sourceText: this.sourceEl?.value?.trim() || '',
          strictSource: Boolean(this.strictSourceEl?.checked),
          bibleText: this.bibleEl?.value?.trim() || '',
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload.block) {
        this.setStatus(`⚠ Error al pulir toma: ${payload?.error || `HTTP ${res.status}`}`, 'err');
        return;
      }
      this.blocks[idx] = { ...payload.block, shot: idx + 1 };
      this.renderBlocks();
      this.setStatus(`✅ Toma #${idx + 1} pulida con ${payload.model || 'Gemini'}.`, 'ok');
    } catch (err) {
      this.setStatus(`⚠ Error de conexión: ${err?.message || 'sin respuesta'}`, 'err');
    } finally {
      this._setBusy(false);
    }
  }

  async saveBible() {
    const text = this.bibleEl?.value?.trim() || '';
    try { localStorage.setItem(BIBLE_STORAGE_KEY, text); } catch { /* ignore */ }
    if (this.driveSync?.isConnected()) {
      try {
        await this.driveSync.saveJsonFile('scripts', 'series-bible.json', { bibleText: text, updatedAt: new Date().toISOString() }, { overwrite: true });
        this.setStatus('✅ Biblia de serie guardada en Google Drive (GhibliStudio/scripts/).', 'ok');
        return;
      } catch (err) {
        console.warn(err);
      }
    }
    this.setStatus('✅ Biblia de serie guardada localmente.', 'ok');
  }

  async syncBibleFromDrive() {
    if (!this.driveSync?.isConnected()) return;
    try {
      const data = await this.driveSync.loadJsonFileByName('scripts', 'series-bible.json');
      if (data && typeof data.bibleText === 'string' && data.bibleText.trim()) {
        if (this.bibleEl) this.bibleEl.value = data.bibleText;
        localStorage.setItem(BIBLE_STORAGE_KEY, data.bibleText);
      }
    } catch { /* ignore */ }
  }

  async saveScriptDraft() {
    const title = (this.titleEl?.value || this.ideaEl?.value || 'guion-ghibli').trim();
    const safeSlug = title.toLowerCase().replace(/[^a-z0-9áéíóúñ]+/gi, '-').replace(/^-|-$/g, '').slice(0, 32) || 'guion';
    const filename = `${safeSlug}.script.json`;
    const draft = {
      version: 1,
      type: 'ghibli_script',
      title,
      genre: this.genreEl?.value || 'ciencia_datos',
      durationSec: Number(this.durationEl?.value) || 45,
      structure: this.structureEl?.value || 'auto',
      audience: this.audienceEl?.value || 'general',
      idea: this.ideaEl?.value || '',
      sourceText: this.sourceEl?.value || '',
      strictSource: Boolean(this.strictSourceEl?.checked),
      bibleText: this.bibleEl?.value || '',
      blocks: this.blocks,
      updatedAt: new Date().toISOString(),
    };

    if (this.driveSync?.isConnected()) {
      try {
        await this.driveSync.saveJsonFile('scripts', filename, draft, { overwrite: true });
        this.setStatus(`✅ Borrador guardado en Drive (GhibliStudio/scripts/${filename}).`, 'ok');
        this.refreshDriveScripts();
        return;
      } catch (err) {
        console.error(err);
      }
    }

    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    this.setStatus(`✅ Borrador descargado (${filename}).`, 'ok');
  }

  _applyLoadedDraft(draft) {
    if (!draft || typeof draft !== 'object') return;
    if (draft.title && this.titleEl) this.titleEl.value = draft.title;
    if (draft.genre && this.genreEl) this.genreEl.value = draft.genre;
    if (draft.durationSec && this.durationEl) this.durationEl.value = String(draft.durationSec);
    if (draft.structure && this.structureEl) this.structureEl.value = draft.structure;
    if (draft.audience && this.audienceEl) this.audienceEl.value = draft.audience;
    if (typeof draft.idea === 'string' && this.ideaEl) this.ideaEl.value = draft.idea;
    if (typeof draft.sourceText === 'string' && this.sourceEl) this.sourceEl.value = draft.sourceText;
    if (this.strictSourceEl) this.strictSourceEl.checked = Boolean(draft.strictSource);
    if (typeof draft.bibleText === 'string' && this.bibleEl && draft.bibleText) this.bibleEl.value = draft.bibleText;
    if (Array.isArray(draft.blocks)) {
      this.blocks = draft.blocks;
      this.renderBlocks();
    }
  }

  async _handleLoadLocalDraft(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const draft = JSON.parse(await file.text());
      this._applyLoadedDraft(draft);
      this.setStatus(`✅ Guion "${file.name}" cargado.`, 'ok');
    } catch {
      this.setStatus('⚠ Archivo de guion JSON inválido.', 'err');
    }
    e.target.value = '';
  }

  async refreshDriveScripts() {
    if (!this.driveSync?.isConnected() || !this.driveScriptsEl) return;
    try {
      const files = await this.driveSync.listFiles('scripts');
      const scripts = files.filter((f) => /\.json$/i.test(f.name) && f.name !== 'series-bible.json');
      this.driveScriptsEl.innerHTML = '';
      if (scripts.length === 0) {
        this.driveScriptsEl.innerHTML = '<div class="empty-note">Sin borradores en GhibliStudio/scripts/ todavía.</div>';
        return;
      }
      for (const f of scripts) {
        const row = document.createElement('div');
        row.className = 'kf-item';
        row.innerHTML = `<span>📄 ${f.name.replace(/(\.script)?\.json$/i, '')}</span>`;
        row.addEventListener('click', async () => {
          this.setStatus(`⏳ Abriendo ${f.name} desde Drive…`);
          try {
            const blob = await this.driveSync.downloadBlob(f.id);
            const draft = JSON.parse(await blob.text());
            this._applyLoadedDraft(draft);
            this.setStatus(`✅ Borrador "${f.name}" abierto desde Drive.`, 'ok');
          } catch {
            this.setStatus('⚠ No se pudo abrir el guion de Drive.', 'err');
          }
        });
        this.driveScriptsEl.appendChild(row);
      }
    } catch { /* ignore */ }
  }

  _setBusy(busy, label = 'Gemini trabajando en tu guion…') {
    if (this.btnGenerate) this.btnGenerate.disabled = busy;
    if (this.btnAlt) this.btnAlt.disabled = busy;
    if (this.btnHooks) this.btnHooks.disabled = busy;
    this.onBusyChange(busy, label);
  }
}
