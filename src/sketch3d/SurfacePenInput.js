/**
 * Gestor de entrada basado 100% en Pointer Events para Microsoft Surface + Surface Pen.
 * - Pen: dibuja/pinta siempre; botón lateral (barrel) = órbita temporal; extremo goma (button === 5) = borrar.
 * - Touch: 1 dedo = órbita, 2 dedos = pinch zoom + pan, tap 2 dedos = Undo, tap 3 dedos = Redo.
 * - Palm rejection: ignora eventos táctiles mientras el lápiz está activo o en hover (+ ventana de gracia).
 * - Mouse: fallback con presión fija 0.5.
 * - Usa getCoalescedEvents() y objeto reutilizable sin alocaciones por punto en pointermove.
 */

const PALM_GRACE_MS = 350;
const TAP_MAX_DURATION_MS = 260;
const TAP_MAX_MOVE_PX = 14;

export class SurfacePenInput {
  constructor(targetEl, callbacks = {}) {
    this.el = targetEl;
    this.cb = callbacks;
    this.enabled = false;

    // Estado del lápiz y palm rejection
    this.penActive = false;
    this.penHovering = false;
    this.lastPenActivityMs = 0;
    this.activeDrawPointerId = null;
    this.barrelOrbitActive = false;
    this.activeToolKind = 'draw'; // 'draw' | 'erase' | 'orbit'

    // Seguimiento de dedos táctiles (sin alocaciones en movimiento)
    this._touches = new Map(); // pointerId -> { x, y, startX, startY, startMs }
    this._maxConcurrentTouches = 0;
    this._touchGestureStartMs = 0;
    this._touchMovedTooFar = false;
    this._prevPinchDist = 0;
    this._prevPinchCx = 0;
    this._prevPinchCy = 0;
    this._lastSingleTapMs = 0;
    this._lastSingleTapX = 0;
    this._lastSingleTapY = 0;

    // Punto reutilizable para evitar alocaciones dentro de pointermove
    this._pointBuf = {
      x: 0,
      y: 0,
      pressure: 0.5,
      tiltX: 0,
      tiltY: 0,
      pointerType: 'mouse',
      isEraser: false,
      barrelHeld: false,
      timeStamp: 0,
    };

    this._onPointerOver = this._handlePointerOver.bind(this);
    this._onPointerOut = this._handlePointerOut.bind(this);
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onPointerCancel = this._handlePointerUp.bind(this);
    this._onContextMenu = this._handleContextMenu.bind(this);
  }

  attach() {
    if (this.enabled || !this.el) return;
    this.enabled = true;
    this.el.style.touchAction = 'none';
    this.el.addEventListener('pointerover', this._onPointerOver, { passive: true });
    this.el.addEventListener('pointerout', this._onPointerOut, { passive: true });
    this.el.addEventListener('pointerdown', this._onPointerDown, { passive: false });
    this.el.addEventListener('pointermove', this._onPointerMove, { passive: false });
    this.el.addEventListener('pointerup', this._onPointerUp, { passive: false });
    this.el.addEventListener('pointercancel', this._onPointerCancel, { passive: false });
    this.el.addEventListener('contextmenu', this._onContextMenu, { passive: false });
  }

  detach() {
    if (!this.enabled || !this.el) return;
    this.enabled = false;
    this.el.removeEventListener('pointerover', this._onPointerOver);
    this.el.removeEventListener('pointerout', this._onPointerOut);
    this.el.removeEventListener('pointerdown', this._onPointerDown);
    this.el.removeEventListener('pointermove', this._onPointerMove);
    this.el.removeEventListener('pointerup', this._onPointerUp);
    this.el.removeEventListener('pointercancel', this._onPointerCancel);
    this.el.removeEventListener('contextmenu', this._onContextMenu);
    this._touches.clear();
    this.penActive = false;
    this.penHovering = false;
    this.activeDrawPointerId = null;
    this.barrelOrbitActive = false;
  }

  isPalmRejected() {
    if (this.penActive || this.penHovering) return true;
    return performance.now() - this.lastPenActivityMs < PALM_GRACE_MS;
  }

  _fillPointFromEvent(e) {
    const rect = this.el.getBoundingClientRect();
    const isPen = e.pointerType === 'pen';
    const isMouse = e.pointerType === 'mouse';
    const pressure = isMouse
      ? 0.5
      : (typeof e.pressure === 'number' && e.pressure > 0 ? e.pressure : (isPen ? 0.05 : 0.5));

    // Extremo goma del Surface Pen: button === 5 o bitmask buttons & 32
    const isEraser = isPen && (e.button === 5 || (e.buttons & 32) !== 0);
    // Botón lateral (barrel) del Surface Pen: button === 2 o bitmask buttons & 2
    const barrelHeld = isPen && !isEraser && (e.button === 2 || (e.buttons & 2) !== 0);

    const p = this._pointBuf;
    p.x = e.clientX - rect.left;
    p.y = e.clientY - rect.top;
    p.pressure = Math.max(0, Math.min(1, pressure));
    p.tiltX = Number(e.tiltX) || 0;
    p.tiltY = Number(e.tiltY) || 0;
    p.pointerType = e.pointerType || 'mouse';
    p.isEraser = isEraser;
    p.barrelHeld = barrelHeld;
    p.timeStamp = e.timeStamp || performance.now();
    return p;
  }

  _emitTelemetry(point) {
    if (this.cb.onTelemetry) {
      this.cb.onTelemetry({
        pointerType: point.pointerType,
        pressure: point.pressure,
        tiltX: point.tiltX,
        tiltY: point.tiltY,
        isEraser: point.isEraser,
        barrelHeld: point.barrelHeld,
        palmRejected: this.isPalmRejected(),
        activeTouches: this._touches.size,
      });
    }
  }

  _handleContextMenu(e) {
    // Bloquear menú contextual de Windows Ink (mantener presionado / botón lateral)
    e.preventDefault();
    e.stopPropagation();
  }

  _handlePointerOver(e) {
    if (e.pointerType === 'pen') {
      this.penHovering = true;
      this.lastPenActivityMs = performance.now();
      const pt = this._fillPointFromEvent(e);
      this._emitTelemetry(pt);
    }
  }

  _handlePointerOut(e) {
    if (e.pointerType === 'pen') {
      this.penHovering = false;
      this.lastPenActivityMs = performance.now();
    }
  }

  _handlePointerDown(e) {
    if (!this.enabled) return;

    // 1) Palm rejection: ignorar cualquier touch si el lápiz está activo o en hover
    if (e.pointerType === 'touch') {
      if (this.isPalmRejected()) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      try { this.el.setPointerCapture(e.pointerId); } catch { /* ignore */ }

      const now = performance.now();
      if (this._touches.size === 0) {
        this._touchGestureStartMs = now;
        this._maxConcurrentTouches = 0;
        this._touchMovedTooFar = false;
      }
      this._touches.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        startMs: now,
      });
      if (this._touches.size > this._maxConcurrentTouches) {
        this._maxConcurrentTouches = this._touches.size;
      }
      if (this._touches.size === 2) {
        this._initPinchState();
      }
      this._emitTelemetry(this._fillPointFromEvent(e));
      return;
    }

    // 2) Lápiz (pen) o Mouse fallback (solo botón principal para mouse)
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    e.preventDefault();
    try { this.el.setPointerCapture(e.pointerId); } catch { /* ignore */ }

    if (e.pointerType === 'pen') {
      this.penActive = true;
      this.penHovering = true;
      this.lastPenActivityMs = performance.now();
      // Cancelar cualquier toque residual de la palma
      this._touches.clear();
    }

    const pt = this._fillPointFromEvent(e);
    this.activeDrawPointerId = e.pointerId;
    this._emitTelemetry(pt);

    if (pt.barrelHeld) {
      this.barrelOrbitActive = true;
      this.activeToolKind = 'orbit';
      this._lastOrbitX = e.clientX;
      this._lastOrbitY = e.clientY;
      this.cb.onBarrelOrbitChange?.(true);
      return;
    }

    this.barrelOrbitActive = false;
    this.activeToolKind = pt.isEraser ? 'erase' : 'draw';
    this.cb.onStrokeStart?.(pt);
  }

  _handlePointerMove(e) {
    if (!this.enabled) return;

    // Hover del lápiz (sin tocar pantalla) -> actualizar telemetría y palm rejection
    if (e.pointerType === 'pen' && this.activeDrawPointerId === null) {
      this.penHovering = true;
      this.lastPenActivityMs = performance.now();
      this._emitTelemetry(this._fillPointFromEvent(e));
      return;
    }

    // Gestos táctiles (1 dedo = órbita, 2 dedos = pinch zoom + pan)
    if (e.pointerType === 'touch') {
      if (this.isPalmRejected()) return;
      const entry = this._touches.get(e.pointerId);
      if (!entry) return;
      e.preventDefault();

      const dx = e.clientX - entry.x;
      const dy = e.clientY - entry.y;
      entry.x = e.clientX;
      entry.y = e.clientY;

      const totalMove = Math.hypot(entry.x - entry.startX, entry.y - entry.startY);
      if (totalMove > TAP_MAX_MOVE_PX) this._touchMovedTooFar = true;

      if (this._touches.size === 1 && this._maxConcurrentTouches === 1) {
        this.cb.onOrbitDelta?.(dx, dy);
      } else if (this._touches.size === 2) {
        const [a, b] = Array.from(this._touches.values());
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const cx = (a.x + b.x) * 0.5;
        const cy = (a.y + b.y) * 0.5;
        if (this._prevPinchDist > 1) {
          const scaleDelta = dist / this._prevPinchDist;
          this.cb.onPinchPan?.(scaleDelta, cx - this._prevPinchCx, cy - this._prevPinchCy);
        }
        this._prevPinchDist = dist;
        this._prevPinchCx = cx;
        this._prevPinchCy = cy;
      }
      return;
    }

    if (e.pointerId !== this.activeDrawPointerId) return;
    e.preventDefault();

    if (e.pointerType === 'pen') {
      this.lastPenActivityMs = performance.now();
    }

    // Si mantiene botón lateral -> órbita temporal
    if (this.barrelOrbitActive) {
      const dx = e.clientX - (this._lastOrbitX ?? e.clientX);
      const dy = e.clientY - (this._lastOrbitY ?? e.clientY);
      this._lastOrbitX = e.clientX;
      this._lastOrbitY = e.clientY;
      this.cb.onOrbitDelta?.(dx, dy);
      this._emitTelemetry(this._fillPointFromEvent(e));
      return;
    }

    // Usar getCoalescedEvents() para trazos rápidos y suaves sin perder muestras del Surface Pen
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    if (events && events.length > 0) {
      for (let i = 0; i < events.length; i++) {
        const pt = this._fillPointFromEvent(events[i]);
        this.cb.onStrokePoint?.(pt);
      }
      this._emitTelemetry(this._pointBuf);
    } else {
      const pt = this._fillPointFromEvent(e);
      this.cb.onStrokePoint?.(pt);
      this._emitTelemetry(pt);
    }
  }

  _handlePointerUp(e) {
    if (!this.enabled) return;

    if (e.pointerType === 'touch') {
      if (!this._touches.has(e.pointerId)) return;
      this._touches.delete(e.pointerId);
      if (this._touches.size === 2) {
        this._initPinchState();
      }
      // Al soltar todos los dedos: detectar doble toque (1 dedo), Undo (2 dedos) o Redo (3 dedos)
      if (this._touches.size === 0) {
        const now = performance.now();
        const elapsed = now - this._touchGestureStartMs;
        if (!this._touchMovedTooFar && elapsed <= TAP_MAX_DURATION_MS && !this.isPalmRejected()) {
          if (this._maxConcurrentTouches === 1) {
            const dtTap = now - this._lastSingleTapMs;
            const distTap = Math.hypot(e.clientX - this._lastSingleTapX, e.clientY - this._lastSingleTapY);
            if (dtTap > 0 && dtTap <= 340 && distTap <= 44) {
              this._lastSingleTapMs = 0;
              this.cb.onDoubleTap?.();
            } else {
              this._lastSingleTapMs = now;
              this._lastSingleTapX = e.clientX;
              this._lastSingleTapY = e.clientY;
            }
          } else if (this._maxConcurrentTouches === 2) {
            this._lastSingleTapMs = 0;
            this.cb.onUndo?.();
          } else if (this._maxConcurrentTouches === 3) {
            this._lastSingleTapMs = 0;
            this.cb.onRedo?.();
          }
        }
        this._maxConcurrentTouches = 0;
        this._prevPinchDist = 0;
      }
      return;
    }

    if (e.pointerId !== this.activeDrawPointerId) return;

    try { this.el.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    const pt = this._fillPointFromEvent(e);

    if (e.pointerType === 'pen') {
      this.penActive = false;
      this.lastPenActivityMs = performance.now();
    }

    this.activeDrawPointerId = null;

    if (this.barrelOrbitActive) {
      this.barrelOrbitActive = false;
      this.cb.onBarrelOrbitChange?.(false);
    } else {
      this.cb.onStrokeEnd?.(pt);
    }
    this._emitTelemetry(pt);
  }

  _initPinchState() {
    const [a, b] = Array.from(this._touches.values());
    if (!a || !b) return;
    this._prevPinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    this._prevPinchCx = (a.x + b.x) * 0.5;
    this._prevPinchCy = (a.y + b.y) * 0.5;
  }
}
