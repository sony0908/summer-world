import * as THREE from 'three';
import { WORLD_CONFIG } from '../world/TerrainBuilder.js';

/**
 * Controlador en primera persona con cápsula y colisiones exactas contra MeshBVH.
 * Permite caminar por colinas, deslizarse alrededor de rocas y saltar encima de ellas.
 */
export class FirstPersonController {
  constructor(camera, domElement) {
    this.camera = camera;
    this.domElement = domElement;

    // Cápsula del jugador (pies en position.y, cabeza en position.y + height)
    this.radius = 0.48;
    this.capsuleHeight = 1.72;
    this.eyeOffset = 1.62;
    this.playRadius = WORLD_CONFIG.playRadius;

    this.position = new THREE.Vector3(0, 2, 8);
    this.velocity = new THREE.Vector3();
    this.yaw = Math.PI;
    this.pitch = -0.05;
    this.grounded = false;

    this.bobPhase = 0;
    this.bobAmp = 0;

    this.keys = new Set();
    this.lookPointerId = null;
    this.lastX = 0;
    this.lastY = 0;

    // Estado del joystick táctil analógico (pulgar izquierdo independiente de la cámara)
    this.joyPointerId = null;
    this.joyOriginX = 0;
    this.joyOriginY = 0;
    this.joyX = 0; // -1..1 derecha
    this.joyY = 0; // -1..1 adelante
    this.joyMag = 0; // 0..1 magnitud analógica

    // Vectores temporales reutilizables (cero allocs por frame)
    this._tempBox = new THREE.Box3();
    this._tempSegment = new THREE.Line3();
    this._tempVec = new THREE.Vector3();
    this._tempVec2 = new THREE.Vector3();
    this._triPoint = new THREE.Vector3();
    this._capsulePoint = new THREE.Vector3();
    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();

    this._bindEvents();
  }

  reset(spawnPoint) {
    this.position.set(spawnPoint.x, spawnPoint.y + 0.05, spawnPoint.z);
    this.velocity.set(0, 0, 0);
    this.yaw = Math.PI;
    this.pitch = -0.05;
    this.grounded = true;
    this._syncCamera(0);
  }

  _bindEvents() {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') e.preventDefault();
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.joyPointerId = null;
      this.joyX = 0;
      this.joyY = 0;
      this.joyMag = 0;
    });

    const el = this.domElement;
    el.addEventListener('pointerdown', (e) => {
      if (this.lookPointerId !== null) return;
      this.lookPointerId = e.pointerId;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      el.setPointerCapture(e.pointerId);
    });

    el.addEventListener('pointermove', (e) => {
      if (document.pointerLockElement === el) {
        this.yaw -= e.movementX * 0.0024;
        this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch - e.movementY * 0.0024));
        return;
      }
      if (e.pointerId !== this.lookPointerId) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      const sens = e.pointerType === 'touch' ? 0.0052 : 0.0042;
      this.yaw -= dx * sens;
      this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch - dy * sens));
    });

    const endLook = (e) => {
      if (e.pointerId === this.lookPointerId) {
        this.lookPointerId = null;
      }
    };
    el.addEventListener('pointerup', endLook);
    el.addEventListener('pointercancel', endLook);

    // Joystick virtual flotante ergonómico (pulgar izquierdo, multi-touch independiente)
    const moveZone = document.getElementById('touch-move-zone');
    const joyBase = document.getElementById('touch-joystick');
    const joyKnob = document.getElementById('touch-knob');
    const maxRadius = 46;

    if (moveZone && joyBase && joyKnob) {
      const resetJoyVisual = () => {
        this.joyPointerId = null;
        this.joyX = 0;
        this.joyY = 0;
        this.joyMag = 0;
        joyBase.classList.remove('active', 'sprinting');
        joyBase.style.left = '';
        joyBase.style.top = '';
        joyBase.style.bottom = '';
        joyKnob.style.transform = 'translate3d(0, 0, 0)';
      };

      moveZone.addEventListener('pointerdown', (e) => {
        if (this.joyPointerId !== null) return;
        e.preventDefault();
        e.stopPropagation();
        this.joyPointerId = e.pointerId;
        moveZone.setPointerCapture(e.pointerId);

        // Centrar la base del joystick justo bajo el pulgar (limitado dentro de la pantalla)
        const pad = 64;
        this.joyOriginX = Math.max(pad, Math.min(window.innerWidth * 0.44, e.clientX));
        this.joyOriginY = Math.max(window.innerHeight * 0.48, Math.min(window.innerHeight - pad, e.clientY));
        joyBase.style.left = `${this.joyOriginX - 59}px`;
        joyBase.style.top = `${this.joyOriginY - 59}px`;
        joyBase.style.bottom = 'auto';
        joyBase.classList.add('active');
        joyKnob.style.transform = 'translate3d(0, 0, 0)';
      });

      moveZone.addEventListener('pointermove', (e) => {
        if (e.pointerId !== this.joyPointerId) return;
        e.preventDefault();
        const dx = e.clientX - this.joyOriginX;
        const dy = e.clientY - this.joyOriginY;
        const dist = Math.hypot(dx, dy);
        const clamped = Math.min(dist, maxRadius);
        const angle = Math.atan2(dy, dx);
        const kx = Math.cos(angle) * clamped;
        const ky = Math.sin(angle) * clamped;

        joyKnob.style.transform = `translate3d(${kx.toFixed(1)}px, ${ky.toFixed(1)}px, 0)`;

        const norm = clamped / maxRadius;
        if (norm < 0.10) {
          this.joyX = 0;
          this.joyY = 0;
          this.joyMag = 0;
          joyBase.classList.remove('sprinting');
        } else {
          this.joyX = kx / maxRadius;
          this.joyY = -ky / maxRadius; // Arriba en pantalla = avanzar (+forward)
          this.joyMag = norm;
          joyBase.classList.toggle('sprinting', norm > 0.86);
        }
      });

      const endJoy = (e) => {
        if (e.pointerId !== this.joyPointerId) return;
        resetJoyVisual();
      };
      moveZone.addEventListener('pointerup', endJoy);
      moveZone.addEventListener('pointercancel', endJoy);
    }

    // Botón ergonómico de salto (pulgar derecho)
    const jumpBtn = document.getElementById('touch-jump');
    if (jumpBtn) {
      jumpBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.keys.add('Space');
        jumpBtn.classList.add('pressed');
      });
      const endJump = () => {
        this.keys.delete('Space');
        jumpBtn.classList.remove('pressed');
      };
      jumpBtn.addEventListener('pointerup', endJump);
      jumpBtn.addEventListener('pointercancel', endJump);
      jumpBtn.addEventListener('pointerleave', endJump);
    }
  }

  togglePointerLock() {
    if (document.pointerLockElement === this.domElement) {
      document.exitPointerLock();
    } else if (this.domElement.requestPointerLock) {
      this.domElement.requestPointerLock();
    }
  }

  update(dt, colliderBVH, getTerrainHeight) {
    const steps = 4;
    const subDt = dt / steps;

    // Dirección horizontal de cámara
    this._forward.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this._right.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));

    let moveF = 0;
    let moveR = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveF += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveF -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveR += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveR -= 1;

    // Combinar con joystick táctil analógico (suave en 360° + auto-sprint al borde)
    let analogScale = 1.0;
    if (moveF === 0 && moveR === 0 && this.joyMag > 0.01) {
      moveF = this.joyY;
      moveR = this.joyX;
      analogScale = Math.min(1.0, this.joyMag);
    }

    const moving = Math.hypot(moveF, moveR) > 0.01;
    const sprinting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.joyMag > 0.86;
    const speed = (sprinting ? 12.2 : 6.8) * analogScale;

    let moveX = 0;
    let moveZ = 0;
    if (moving) {
      const len = Math.hypot(moveF, moveR);
      moveF /= len;
      moveR /= len;
      moveX = (this._forward.x * moveF + this._right.x * moveR) * speed;
      moveZ = (this._forward.z * moveF + this._right.z * moveR) * speed;
    }

    if (this.keys.has('Space') && this.grounded) {
      this.velocity.y = 7.8;
      this.grounded = false;
    }

    let touchedGround = false;

    for (let s = 0; s < steps; s++) {
      this.velocity.y -= 21.0 * subDt;
      const nextX = this.position.x + moveX * subDt;
      const nextZ = this.position.z + moveZ * subDt;

      // Permitir caminar hasta la orilla poco profunda del mar sin sumergirse
      if (getTerrainHeight(nextX, nextZ) >= -0.28) {
        this.position.x = nextX;
        this.position.z = nextZ;
      }
      this.position.y += this.velocity.y * subDt;

      // Mantener al jugador dentro del mundo
      const dist = Math.hypot(this.position.x, this.position.z);
      if (dist > this.playRadius) {
        const scale = this.playRadius / dist;
        this.position.x *= scale;
        this.position.z *= scale;
      }

      if (colliderBVH) {
        if (this._resolveBVHCollision(colliderBVH)) {
          touchedGround = true;
        }
      }

      // Red de seguridad contra el terreno si el jugador cayera por debajo
      const minGround = getTerrainHeight(this.position.x, this.position.z);
      if (this.position.y < minGround) {
        this.position.y = minGround;
        if (this.velocity.y < 0) this.velocity.y = 0;
        touchedGround = true;
      }
    }

    this.grounded = touchedGround;

    // Balanceo sutil de pasos al caminar
    const targetAmp = moving && this.grounded ? 1.0 : 0.0;
    this.bobAmp += (targetAmp - this.bobAmp) * Math.min(1, dt * 10);
    if (moving && this.grounded) {
      this.bobPhase += dt * (sprinting ? 12.5 : 8.5);
    }

    this._syncCamera(Math.sin(this.bobPhase) * 0.055 * this.bobAmp);
  }

  _resolveBVHCollision(bvh) {
    const r = this.radius;
    const seg = this._tempSegment;
    // Segmento interior de la cápsula (de centro esfera inferior a centro esfera superior)
    seg.start.set(this.position.x, this.position.y + r, this.position.z);
    seg.end.set(this.position.x, this.position.y + this.capsuleHeight - r, this.position.z);

    const box = this._tempBox;
    box.makeEmpty();
    box.expandByPoint(seg.start);
    box.expandByPoint(seg.end);
    box.min.addScalar(-r);
    box.max.addScalar(r);

    const triPoint = this._triPoint;
    const capPoint = this._capsulePoint;
    const delta = this._tempVec;
    const startCopy = this._tempVec2.copy(seg.start);

    bvh.shapecast({
      intersectsBounds: (b) => b.intersectsBox(box),
      intersectsTriangle: (tri) => {
        const dist = tri.closestPointToSegment(seg, triPoint, capPoint);
        if (dist < r) {
          const depth = r - dist;
          delta.subVectors(capPoint, triPoint);
          if (delta.lengthSq() > 1e-8) {
            delta.normalize().multiplyScalar(depth);
            seg.start.add(delta);
            seg.end.add(delta);
            box.min.add(delta);
            box.max.add(delta);
          }
        }
      },
    });

    const totalPush = delta.subVectors(seg.start, startCopy);
    this.position.add(totalPush);

    // Si el empuje hacia arriba contrarresta la caída, estamos apoyados en suelo o roca
    if (totalPush.y > 1e-4 && this.velocity.y <= 0) {
      this.velocity.y = 0;
      return true;
    }
    return false;
  }

  _syncCamera(bobOffset) {
    this.camera.position.set(
      this.position.x,
      this.position.y + this.eyeOffset + bobOffset,
      this.position.z
    );

    const cosP = Math.cos(this.pitch);
    const lookX = this.camera.position.x + Math.sin(this.yaw) * cosP;
    const lookY = this.camera.position.y + Math.sin(this.pitch);
    const lookZ = this.camera.position.z + Math.cos(this.yaw) * cosP;
    this.camera.lookAt(lookX, lookY, lookZ);
  }
}
