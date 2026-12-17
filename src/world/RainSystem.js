import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';

/**
 * Sistema ligero de lluvia estilizada en GPU (1 solo draw call con LineSegments):
 * 1,300 gotas finas cayendo en diagonal dentro de un volumen 34x22x34m que sigue
 * continuamente a la cámara. Se activa suavemente cuando uRainIntensity > 0 (clima de lluvia).
 */
export function createRainSystem(seed = 909) {
  const rand = mulberry32(seed);
  const dropCount = 1300;
  const spanXZ = 34.0;
  const spanY = 22.0;

  const positions = new Float32Array(dropCount * 2 * 3);
  const speeds = new Float32Array(dropCount * 2);
  const isTail = new Float32Array(dropCount * 2);

  for (let i = 0; i < dropCount; i++) {
    const x = (rand() - 0.5) * spanXZ;
    const y = rand() * spanY;
    const z = (rand() - 0.5) * spanXZ;
    const spd = 14.0 + rand() * 7.5;

    const i0 = i * 2;
    const i1 = i * 2 + 1;
    positions[i0 * 3] = x;
    positions[i0 * 3 + 1] = y;
    positions[i0 * 3 + 2] = z;

    positions[i1 * 3] = x;
    positions[i1 * 3 + 1] = y;
    positions[i1 * 3 + 2] = z;

    speeds[i0] = spd;
    speeds[i1] = spd;
    isTail[i0] = 0.0;
    isTail[i1] = 1.0;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geo.setAttribute('aTail', new THREE.BufferAttribute(isTail, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uOrigin: { value: new THREE.Vector3() },
      uColor: { value: new THREE.Color(0.84, 0.90, 0.96) },
    },
    vertexShader: /* glsl */ `
      attribute float aSpeed;
      attribute float aTail;

      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uOrigin;

      varying float vAlpha;

      void main() {
        const float spanXZ = 34.0;
        const float spanY = 22.0;

        // Envolver cada gota dentro de la caja centrada en la cámara
        vec3 p = position;
        p.x = mod(p.x - uOrigin.x + uTime * 2.2 + spanXZ * 0.5, spanXZ) - spanXZ * 0.5 + uOrigin.x;
        p.z = mod(p.z - uOrigin.z + uTime * 1.1 + spanXZ * 0.5, spanXZ) - spanXZ * 0.5 + uOrigin.z;
        p.y = mod(p.y - uTime * aSpeed - uOrigin.y + spanY * 0.5, spanY) - spanY * 0.5 + uOrigin.y;

        // Estirar el vértice superior de cada segmento en diagonal según el viento
        float streakLen = mix(0.45, 0.82, uIntensity);
        p += vec3(-0.10, streakLen, -0.05) * aTail;

        float dist = length(p - cameraPosition);
        float nearFade = smoothstep(1.2, 3.5, dist);
        float farFade = 1.0 - smoothstep(11.0, 17.0, dist);
        vAlpha = uIntensity * nearFade * farFade * mix(0.55, 0.14, aTail);

        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision mediump float;
      uniform vec3 uColor;
      varying float vAlpha;

      void main() {
        if (vAlpha < 0.01) discard;
        gl_FragColor = vec4(uColor, vAlpha);
      }
    `,
  });

  const mesh = new THREE.LineSegments(geo, mat);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 5;

  return {
    mesh,
    update(elapsedTime, cameraPos, weather) {
      const intensity = Math.max(0, Math.min(1, (weather - 0.74) / 0.24));
      mesh.visible = intensity > 0.005;
      if (!mesh.visible) return;
      mat.uniforms.uTime.value = elapsedTime;
      mat.uniforms.uIntensity.value = intensity;
      mat.uniforms.uOrigin.value.copy(cameraPos);
    },
  };
}
