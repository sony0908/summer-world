/**
 * Memoria local de gusto artístico para el Asistente IA (sin reentrenar Gemini).
 * - Guarda ejemplos aprobados cuando el artista marca "Esto me gusta" (tipo de pieza, estilo, paleta, nivel).
 * - Cuando el artista rechaza/regenera una misma pieza 2 veces, guarda UNA nota corta "esto no" para ese tipo.
 * - En cada llamada a la IA selecciona como máximo 3 ejemplos aprobados similares (nunca todo el historial).
 * - 100% visible y borrable por el artista, persistida en localStorage del proyecto.
 */

const STORAGE_KEY = 'feather_ai_taste_memory_v1';
const MAX_STORED_APPROVED = 24;
const MAX_SENT_EXAMPLES = 3;

export class AiTasteMemory {
  constructor() {
    this.data = this._load();
    this.lastSentSummary = [];
  }

  _defaultState() {
    return {
      approved: [],     // { id, pieceType, pieceLabel, detailStyle, palette, detailLevel, createdAt }
      rejectCounts: {}, // pieceType -> número de rechazos consecutivos
      avoidNotes: [],   // { id, pieceType, pieceLabel, note, createdAt }
    };
  }

  _load() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        return {
          approved: Array.isArray(raw.approved) ? raw.approved : [],
          rejectCounts: raw.rejectCounts && typeof raw.rejectCounts === 'object' ? raw.rejectCounts : {},
          avoidNotes: Array.isArray(raw.avoidNotes) ? raw.avoidNotes : [],
        };
      }
    } catch { /* ignore */ }
    return this._defaultState();
  }

  _save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch { /* ignore */ }
  }

  /**
   * Registra una pieza aprobada ("Esto me gusta") como ejemplo positivo de gusto.
   */
  recordApproval({ pieceType, pieceLabel, detailStyle, palette = [], detailLevel = 'poco' }) {
    const type = String(pieceType || 'other');
    const style = String(detailStyle || 'detalle suave').trim().slice(0, 80);
    const label = String(pieceLabel || type).trim();

    // Evitar duplicados exactos del mismo tipo y estilo
    const existingIdx = this.data.approved.findIndex(
      (a) => a.pieceType === type && a.detailStyle.toLowerCase() === style.toLowerCase()
    );
    const item = {
      id: `ap_${Date.now()}_${Math.floor(Math.random() * 999)}`,
      pieceType: type,
      pieceLabel: label,
      detailStyle: style,
      palette: Array.isArray(palette) ? palette.slice(0, 4) : [],
      detailLevel: detailLevel || 'poco',
      createdAt: new Date().toISOString(),
    };

    if (existingIdx >= 0) {
      this.data.approved.splice(existingIdx, 1);
    }
    this.data.approved.unshift(item);
    if (this.data.approved.length > MAX_STORED_APPROVED) {
      this.data.approved.length = MAX_STORED_APPROVED;
    }

    // Reiniciar contador de rechazos para ese tipo porque ya le gustó
    this.data.rejectCounts[type] = 0;
    this._save();
    return item;
  }

  /**
   * Registra un rechazo (regeneración de una parte). Al 2º rechazo consecutivo del mismo tipo,
   * guarda UNA sola nota corta "esto no" para ese tipo de pieza.
   */
  recordRejection({ pieceType, pieceLabel, rejectedStyle = '' }) {
    const type = String(pieceType || 'other');
    const label = String(pieceLabel || type).trim();
    const nextCount = (Number(this.data.rejectCounts[type]) || 0) + 1;
    this.data.rejectCounts[type] = nextCount;

    let createdNote = null;
    if (nextCount >= 2) {
      const cleanStyle = String(rejectedStyle || 'trazos repetitivos').trim().slice(0, 60);
      const noteText = `En ${label}: evitar "${cleanStyle}"`;
      // Mantener solo UNA nota "esto no" activa por tipo de pieza
      this.data.avoidNotes = this.data.avoidNotes.filter((n) => n.pieceType !== type);
      createdNote = {
        id: `av_${Date.now()}_${Math.floor(Math.random() * 999)}`,
        pieceType: type,
        pieceLabel: label,
        note: noteText,
        createdAt: new Date().toISOString(),
      };
      this.data.avoidNotes.unshift(createdNote);
      this.data.rejectCounts[type] = 0;
    }

    this._save();
    return { rejectCount: nextCount, createdNote };
  }

  /**
   * Selecciona como máximo 3 ejemplos aprobados similares a los tipos de pieza pedidos,
   * más las notas "esto no" relevantes. Nunca envía el historial completo.
   */
  selectRelevantMemory(pieceTypes = [], maxExamples = MAX_SENT_EXAMPLES) {
    const wanted = new Set(pieceTypes.filter(Boolean));
    const exactMatches = this.data.approved.filter((a) => wanted.has(a.pieceType));
    const others = this.data.approved.filter((a) => !wanted.has(a.pieceType));

    const picked = [...exactMatches, ...others].slice(0, Math.min(MAX_SENT_EXAMPLES, maxExamples));
    const relevantAvoid = this.data.avoidNotes
      .filter((n) => wanted.size === 0 || wanted.has(n.pieceType))
      .slice(0, 3);

    this.lastSentSummary = picked.map((p) => `${p.pieceLabel}: ${p.detailStyle} (${p.detailLevel})`);

    return {
      approved: picked.map((p) => ({
        pieceType: p.pieceType,
        pieceLabel: p.pieceLabel,
        detailStyle: p.detailStyle,
        palette: p.palette,
        detailLevel: p.detailLevel,
      })),
      avoidNotes: relevantAvoid.map((n) => ({
        pieceType: n.pieceType,
        note: n.note,
      })),
      sentLabels: [...this.lastSentSummary],
    };
  }

  deleteApproved(id) {
    this.data.approved = this.data.approved.filter((a) => a.id !== id);
    this._save();
  }

  deleteAvoidNote(id) {
    this.data.avoidNotes = this.data.avoidNotes.filter((n) => n.id !== id);
    this._save();
  }

  clearAll() {
    this.data = this._defaultState();
    this.lastSentSummary = [];
    this._save();
  }

  getSnapshot() {
    return {
      approved: [...this.data.approved],
      avoidNotes: [...this.data.avoidNotes],
      lastSentSummary: [...this.lastSentSummary],
    };
  }
}
