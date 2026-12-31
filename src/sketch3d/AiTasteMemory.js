/**
 * Memoria local de gusto artístico para el Asistente IA (sin reentrenar Gemini).
 * - Guarda recetas aprobadas { name, idea, parts } en localStorage para reutilizar proporciones y paleta.
 * - En cada llamada selecciona como máximo 3 recetas aprobadas similares (nunca todo el historial).
 * - 100% visible y borrable por el artista.
 */

const STORAGE_KEY = 'feather_ai_taste_memory_v1';
const MAX_STORED_RECIPES = 16;
const MAX_SENT_RECIPES = 3;

export class AiTasteMemory {
  constructor() {
    this.data = this._load();
    this.lastSentSummary = [];
  }

  _defaultState() {
    return {
      approvedRecipes: [], // { id, name, idea, parts, createdAt }
    };
  }

  _load() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        return {
          approvedRecipes: Array.isArray(raw.approvedRecipes) ? raw.approvedRecipes : [],
        };
      }
    } catch { /* ignorar */ }
    return this._defaultState();
  }

  _save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch { /* ignorar */ }
  }

  /**
   * Guarda una receta aprobada por el artista en la memoria local.
   */
  recordApprovedRecipe(recipe, idea = '') {
    if (!recipe || !Array.isArray(recipe.parts) || recipe.parts.length === 0) return null;
    const cleanName = String(recipe.name || idea || 'Receta').trim().slice(0, 60);
    const cleanIdea = String(idea || cleanName).trim().slice(0, 120);

    // Reemplazar si ya existe una con el mismo nombre
    this.data.approvedRecipes = this.data.approvedRecipes.filter(
      (r) => r.name.toLowerCase() !== cleanName.toLowerCase()
    );

    const item = {
      id: `rec_${Date.now()}_${Math.floor(Math.random() * 999)}`,
      name: cleanName,
      idea: cleanIdea,
      parts: recipe.parts.map((p) => ({
        name: p.name,
        type: p.type,
        position: [...p.position],
        size: [...p.size],
        rotationY: p.rotationY || 0,
        color: p.color,
        params: { ...(p.params || {}) },
      })),
      createdAt: new Date().toISOString(),
    };

    this.data.approvedRecipes.unshift(item);
    if (this.data.approvedRecipes.length > MAX_STORED_RECIPES) {
      this.data.approvedRecipes.length = MAX_STORED_RECIPES;
    }
    this._save();
    return item;
  }

  /**
   * Selecciona hasta 3 recetas aprobadas relevantes según las palabras clave del prompt.
   */
  selectRelevantRecipes(idea = '', maxCount = MAX_SENT_RECIPES) {
    const words = String(idea || '')
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3);

    const scored = this.data.approvedRecipes.map((r) => {
      const hay = `${r.name} ${r.idea}`.toLowerCase();
      let score = 0;
      for (const w of words) {
        if (hay.includes(w)) score += 1;
      }
      return { r, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const picked = scored.slice(0, Math.min(MAX_SENT_RECIPES, maxCount)).map((s) => s.r);
    this.lastSentSummary = picked.map((p) => `${p.name} (${p.parts.length} piezas)`);

    return picked.map((p) => ({
      name: p.name,
      parts: p.parts,
    }));
  }

  deleteApprovedRecipe(id) {
    this.data.approvedRecipes = this.data.approvedRecipes.filter((r) => r.id !== id);
    this._save();
  }

  clearAll() {
    this.data = this._defaultState();
    this.lastSentSummary = [];
    this._save();
  }

  getSnapshot() {
    return {
      approvedRecipes: [...this.data.approvedRecipes],
      lastSentSummary: [...this.lastSentSummary],
    };
  }
}
