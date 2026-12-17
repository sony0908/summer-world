import * as THREE from 'three';

/**
 * Sistema de tormenta eléctrica estilizada:
 * genera rayos 3D ramificados cayendo desde las nubes hacia el horizonte/colinas
 * con doble parpadeo limpio (sin ruido sucio) y devuelve la intensidad de destello
 * (0..1) para sincronizar cielo, mar y luz direccional.
 */
export function createLightningSystem() {
  const MAX_SEGMENTS = 72;
  const positions = new Float32Array(MAX_SEGMENTS * 2 * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setDrawRange(0, 0);

  const coreMat = new THREE.LineBasicMaterial({
    color: 0xf4f9ff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const boltMesh = new THREE.LineSegments(geo, coreMat);
  boltMesh.frustumCulled = false;
  boltMesh.renderOrder = 6;

  // Halo suave celeste alrededor del rayo (ligeramente desplazado para grosor estilizado)
  const glowMat = new THREE.LineBasicMaterial({
    color: 0x9cc8ff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const glowMesh = new THREE.LineSegments(geo, glowMat);
  glowMesh.frustumCulled = false;
  glowMesh.renderOrder = 5;
  glowMesh.scale.set(1.015, 1.0, 1.015);

  const group = new THREE.Group();
  group.add(glowMesh, boltMesh);

  let cooldown = 1.2;
  let strikeTimer = 0;
  let strikeDuration = 0.28;
  let hasDoubleFlicker = true;

  function buildBoltGeometry(cameraPos) {
    const angle = Math.random() * Math.PI * 2;
    const dist = 52 + Math.random() * 58;
    const baseX = cameraPos.x + Math.cos(angle) * dist;
    const baseZ = cameraPos.z + Math.sin(angle) * dist;
    const topY = 58 + Math.random() * 18;
    const bottomY = -1.5;

    let segIdx = 0;
    const pushSeg = (ax, ay, az, bx, by, bz) => {
      if (segIdx >= MAX_SEGMENTS) return;
      const o = segIdx * 6;
      positions[o] = ax;
      positions[o + 1] = ay;
      positions[o + 2] = az;
      positions[o + 3] = bx;
      positions[o + 4] = by;
      positions[o + 5] = bz;
      segIdx++;
    };

    const mainSteps = 14;
    let cx = baseX;
    let cy = topY;
    let cz = baseZ;

    for (let i = 1; i <= mainSteps; i++) {
      const t = i / mainSteps;
      const ny = THREE.MathUtils.lerp(topY, bottomY, t);
      const jitter = (1.0 - t * 0.45) * 4.2;
      const nx = cx + (Math.random() - 0.5) * jitter;
      const nz = cz + (Math.random() - 0.5) * jitter;
      pushSeg(cx, cy, cz, nx, ny, nz);

      // Ramificaciones secundarias en la mitad superior/media
      if (i >= 2 && i <= 10 && Math.random() < 0.48) {
        let bx = nx;
        let by = ny;
        let bz = nz;
        const bDirX = (Math.random() - 0.5) * 2.0;
        const bDirZ = (Math.random() - 0.5) * 2.0;
        const bSteps = 3 + Math.floor(Math.random() * 3);
        for (let b = 0; b < bSteps; b++) {
          const nbx = bx + bDirX * 2.1 + (Math.random() - 0.5) * 1.4;
          const nby = by - (2.6 + Math.random() * 2.2);
          const nbz = bz + bDirZ * 2.1 + (Math.random() - 0.5) * 1.4;
          pushSeg(bx, by, bz, nbx, nby, nbz);
          bx = nbx;
          by = nby;
          bz = nbz;
        }
      }

      cx = nx;
      cy = ny;
      cz = nz;
    }

    geo.attributes.position.needsUpdate = true;
    geo.setDrawRange(0, segIdx * 2);
  }

  return {
    group,
    triggerNow(cameraPos) {
      buildBoltGeometry(cameraPos);
      strikeTimer = strikeDuration;
      hasDoubleFlicker = true;
      cooldown = 2.4 + Math.random() * 3.8;
    },
    update(dt, cameraPos, stormActive) {
      if (!stormActive) {
        strikeTimer = 0;
        coreMat.opacity = 0;
        glowMat.opacity = 0;
        geo.setDrawRange(0, 0);
        cooldown = 0.8;
        return 0;
      }

      if (strikeTimer > 0) {
        strikeTimer = Math.max(0, strikeTimer - dt);
        const progress = 1.0 - strikeTimer / strikeDuration;
        // Perfil de doble destello rápido y limpio
        let flash = 0;
        if (progress < 0.25) {
          flash = 1.0 - progress * 2.2;
        } else if (hasDoubleFlicker && progress < 0.52) {
          flash = Math.sin(((progress - 0.25) / 0.27) * Math.PI) * 0.95;
        } else {
          flash = Math.max(0, 1.0 - (progress - 0.52) / 0.48) * 0.35;
        }
        coreMat.opacity = Math.min(1, flash * 1.15);
        glowMat.opacity = Math.min(0.65, flash * 0.72);
        return Math.max(0, Math.min(1, flash));
      }

      coreMat.opacity = 0;
      glowMat.opacity = 0;
      cooldown -= dt;
      if (cooldown <= 0) {
        buildBoltGeometry(cameraPos);
        strikeDuration = 0.24 + Math.random() * 0.14;
        strikeTimer = strikeDuration;
        hasDoubleFlicker = Math.random() > 0.25;
        cooldown = 2.6 + Math.random() * 4.6;
      }
      return 0;
    },
  };
}
