import { CAMERA_LIMITS } from './CameraDirector.js';

/**
 * Validador de cinematografía vertical 9:16 por toma.
 * Sigue la checklist de .agents/skills/cinematografia-vertical/SKILL.md:
 * - Reporta en español sencillo por toma: OK o Ajustar (con motivo claro).
 * - Auto-corrige únicamente parámetros técnicos seguros (focalX y distancia mínima
 *   anti-clipping); nunca cambia silenciosamente decisiones creativas.
 */

function vecDist(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length < 3 || b.length < 3) return null;
  return Math.hypot((a[0] || 0) - (b[0] || 0), (a[1] || 0) - (b[1] || 0), (a[2] || 0) - (b[2] || 0));
}

function classifyShotSize(dist, fov = 50) {
  if (dist == null) return 'medium';
  const eff = dist * (fov / 50);
  if (eff >= 20) return 'wide';
  if (eff >= 10.5) return 'medium';
  return 'close';
}

export function validateStoryboardCinematography(storyboard) {
  const shots = Array.isArray(storyboard?.shots) ? storyboard.shots : [];
  const genre = storyboard?.genre || 'ciencia_datos';
  const results = [];
  const sizeHistory = [];

  shots.forEach((shot, idx) => {
    const issues = [];
    const autoFixes = [];
    const cam = shot.camera || {};
    const dur = Number(shot.durationSec) || 5;
    const motion = cam.autoMotion || 'none';
    const fov = Number(cam.fov) || 50;
    const dist = vecDist(cam.position, cam.target);
    const size = classifyShotSize(dist, fov);
    sizeHistory.push(size);

    // 1. Distancia mínima anti-clipping con estructuras/sujeto
    if (dist != null && dist < CAMERA_LIMITS.MIN_DIST_TO_TARGET) {
      issues.push(`Cámara muy cerca (${dist.toFixed(1)}m < ${CAMERA_LIMITS.MIN_DIST_TO_TARGET}m): riesgo de atravesar paredes`);
      autoFixes.push({ kind: 'min_distance', targetDist: CAMERA_LIMITS.MIN_DIST_TO_TARGET + 1.2 });
    }

    // 2. focalX dentro de rango válido (-1..1) y centrado si sujeto está desplazado
    const fx = cam.focalX ?? shot.focalX ?? 0;
    if (typeof fx === 'number' && (fx < -1 || fx > 1)) {
      issues.push(`Encuadre horizontal (focalX=${fx}) fuera de rango`);
      autoFixes.push({ kind: 'clamp_focalX', value: Math.max(-1, Math.min(1, fx)) });
    }

    // 3. Gancho inicial en Toma 1 (ideal <= 4.5s o con movimiento/plano cercano)
    if (idx === 0 && size === 'wide' && motion === 'none' && dur > 4.5) {
      issues.push('Toma 1 muy abierta y fija (>4.5s): arriesga retención en el gancho inicial');
    }

    // 4. Ritmo: plano fijo largo (>5s) sin movimiento visual
    if (motion === 'none' && dur > 5.0 && genre !== 'terror_misterio') {
      issues.push(`Toma fija de ${dur.toFixed(1)}s (>5s): conviene agregar un movimiento suave o acortarla`);
    }

    // 5. Variedad de planos: nunca 3 tamaños iguales seguidos
    if (idx >= 2 && sizeHistory[idx] === sizeHistory[idx - 1] && sizeHistory[idx] === sizeHistory[idx - 2]) {
      issues.push(`3 planos seguidos del mismo tamaño (${size}): alterna distancia o ángulo`);
    }

    // 6. Velocidad de cámara coherente con el ritmo de narración
    if ((Number(cam.motionSpeed) || 1) > 1.8) {
      issues.push('Movimiento de cámara demasiado rápido para narración vertical');
    }

    // 7. Reglas por género (ej. infantil sin sacudida handheld)
    if ((genre === 'infantil_ghibli' || genre === 'ciencia_datos') && (Number(cam.handheldAmount) || 0) > 0.05) {
      issues.push('Sacudida de cámara en mano no recomendada para este género');
    }

    results.push({
      shotIndex: idx,
      shotNumber: idx + 1,
      status: issues.length === 0 ? 'OK' : 'AJUSTAR',
      size,
      issues,
      autoFixes,
    });
  });

  const okCount = results.filter((r) => r.status === 'OK').length;
  const fixableCount = results.reduce((acc, r) => acc + r.autoFixes.length, 0);

  return {
    total: results.length,
    okCount,
    issueCount: results.length - okCount,
    fixableCount,
    shots: results,
  };
}

/**
 * Aplica únicamente auto-correcciones técnicas seguras (distancia mínima anti-clipping
 * y clamp de focalX). Devuelve el número de ajustes aplicados.
 */
export function applySafeCinematographyFixes(storyboard) {
  const report = validateStoryboardCinematography(storyboard);
  let applied = 0;

  for (const r of report.shots) {
    const shot = storyboard?.shots?.[r.shotIndex];
    if (!shot || !shot.camera) continue;

    for (const fix of r.autoFixes) {
      if (fix.kind === 'clamp_focalX') {
        shot.camera.focalX = fix.value;
        applied++;
      } else if (fix.kind === 'min_distance' && Array.isArray(shot.camera.position) && Array.isArray(shot.camera.target)) {
        const p = shot.camera.position;
        const t = shot.camera.target;
        const dx = (p[0] || 0) - (t[0] || 0);
        const dy = (p[1] || 0) - (t[1] || 0);
        const dz = (p[2] || 0) - (t[2] || 0);
        const d = Math.hypot(dx, dy, dz) || 1;
        const scale = fix.targetDist / d;
        shot.camera.position = [
          Math.round((t[0] + dx * scale) * 100) / 100,
          Math.round(Math.max(t[1] + 1.5, t[1] + dy * scale) * 100) / 100,
          Math.round((t[2] + dz * scale) * 100) / 100,
        ];
        applied++;
      }
    }
  }
  return applied;
}
