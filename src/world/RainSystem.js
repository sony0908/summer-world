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
      uWind: { value: 0.15 },
      uSnowMode: { value: 0 },
      uOrigin: { value: new THREE.Vector3() },
      uColor: { value: new THREE.Color(0.84, 0.90, 0.96) },
    },
    vertexShader: /* glsl */ `
      attribute float aSpeed;
      attribute float aTail;

      uniform float uTime;
      uniform float uIntensity;
      uniform float uWind;
      uniform float uSnowMode;
      uniform vec3 uOrigin;

      varying float vAlpha;

      void main() {
        const float spanXZ = 34.0;
        const float spanY = 22.0;

        // Velocidad de caída: lluvia rápida vs copos de nieve más suaves y arremolinados
        float fallSpeed = mix(aSpeed, aSpeed * 0.24, uSnowMode);
        float driftX = mix(1.8, 12.5, uWind);
        float driftZ = mix(0.9, 6.2, uWind);
        float swirl = sin(uTime * 1.9 + position.y * 0.6 + position.x * 0.3) * 0.9 * uSnowMode;

        // Envolver cada partícula dentro de la caja centrada en la cámara
        vec3 p = position;
        p.x = mod(p.x - uOrigin.x + uTime * driftX + swirl + spanXZ * 0.5, spanXZ) - spanXZ * 0.5 + uOrigin.x;
        p.z = mod(p.z - uOrigin.z + uTime * driftZ + spanXZ * 0.5, spanXZ) - spanXZ * 0.5 + uOrigin.z;
        p.y = mod(p.y - uTime * fallSpeed - uOrigin.y + spanY * 0.5, spanY) - spanY * 0.5 + uOrigin.y;

        // Estirar el vértice superior según viento (gotas inclinadas en lluvia, trazos cortos en nieve)
        float streakY = mix(mix(0.45, 0.92, uIntensity), 0.14, uSnowMode);
        float tiltX = -mix(0.08, 0.62, uWind) * mix(1.0, 0.35, uSnowMode);
        float tiltZ = -mix(0.04, 0.32, uWind) * mix(1.0, 0.35, uSnowMode);
        p += vec3(tiltX, streakY, tiltZ) * aTail;

        float dist = length(p - cameraPosition);
        float nearFade = smoothstep(1.2, 3.5, dist);
        float farFade = 1.0 - smoothstep(11.0, 17.0, dist);
        float baseOp = mix(mix(0.56, 0.14, aTail), mix(0.88, 0.55, aTail), uSnowMode);
        vAlpha = uIntensity * nearFade * farFade * baseOp;

        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision mediump float;
      uniform vec3 uColor;
      uniform float uSnowMode;
      varying float vAlpha;

      void main() {
        if (vAlpha < 0.01) discard;
        vec3 col = mix(uColor, vec3(0.95, 0.98, 1.0), uSnowMode);
        gl_FragColor = vec4(col, vAlpha);
      }
    `,
  });

  const mesh = new THREE.LineSegments(geo, mat);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 5;

  return {
    mesh,
    update(elapsedTime, cameraPos, weather, wind = 0.15, snowMode = 0) {
      const intensity = Math.max(0, Math.min(1, (weather - 0.72) / 0.24));
      mesh.visible = intensity > 0.005;
      if (!mesh.visible) return;
      mat.uniforms.uTime.value = elapsedTime;
      mat.uniforms.uIntensity.value = intensity;
      mat.uniforms.uWind.value = wind;
      mat.uniforms.uSnowMode.value = snowMode;
      mat.uniforms.uOrigin.value.copy(cameraPos);
    },
  };
}
