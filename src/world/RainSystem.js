import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';

/**
 * Sistema dual de precipitación en GPU (2 draw calls máx, mutuamente excluyentes):
 * 1) Lluvia densa de tormenta (4,200 gotas largas inclinadas por el viento con LineSegments).
 * 2) Nieve real cayendo (2,800 copos circulares suaves en Points con remolino y brisa).
 * Cuando snowMode está activo, NUNCA cae agua: solo copos de nieve.
 */
export function createRainSystem(seed = 909) {
  const rand = mulberry32(seed);
  const group = new THREE.Group();

  // =========================================================================
  // 1) LLUVIA INTENSA (4,200 gotas en volumen 36x24x36m centrado en cámara)
  // =========================================================================
  const dropCount = 4200;
  const rainSpanXZ = 36.0;
  const rainSpanY = 24.0;

  const rPos = new Float32Array(dropCount * 2 * 3);
  const rSpeed = new Float32Array(dropCount * 2);
  const rTail = new Float32Array(dropCount * 2);
  const rPhase = new Float32Array(dropCount * 2);

  for (let i = 0; i < dropCount; i++) {
    const x = (rand() - 0.5) * rainSpanXZ;
    const y = rand() * rainSpanY;
    const z = (rand() - 0.5) * rainSpanXZ;
    const spd = 18.0 + rand() * 10.0;
    const ph = rand();

    const i0 = i * 2;
    const i1 = i * 2 + 1;
    rPos[i0 * 3] = x;
    rPos[i0 * 3 + 1] = y;
    rPos[i0 * 3 + 2] = z;
    rPos[i1 * 3] = x;
    rPos[i1 * 3 + 1] = y;
    rPos[i1 * 3 + 2] = z;

    rSpeed[i0] = spd;
    rSpeed[i1] = spd;
    rTail[i0] = 0.0;
    rTail[i1] = 1.0;
    rPhase[i0] = ph;
    rPhase[i1] = ph;
  }

  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
  rainGeo.setAttribute('aSpeed', new THREE.BufferAttribute(rSpeed, 1));
  rainGeo.setAttribute('aTail', new THREE.BufferAttribute(rTail, 1));
  rainGeo.setAttribute('aPhase', new THREE.BufferAttribute(rPhase, 1));

  const rainMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uWind: { value: 0.15 },
      uLightning: { value: 0 },
      uOrigin: { value: new THREE.Vector3() },
      uColor: { value: new THREE.Color(0.86, 0.92, 0.98) },
    },
    vertexShader: /* glsl */ `
      attribute float aSpeed;
      attribute float aTail;
      attribute float aPhase;

      uniform float uTime;
      uniform float uIntensity;
      uniform float uWind;
      uniform vec3 uOrigin;

      varying float vAlpha;

      void main() {
        const float spanXZ = 36.0;
        const float spanY = 24.0;

        // Ocultar proporcionalmente gotas cuando la lluvia es ligera vs aguacero de tormenta
        float activeMask = step(aPhase, mix(0.28, 1.0, uIntensity));

        float fallSpeed = aSpeed * mix(0.85, 1.35, uIntensity);
        float driftX = mix(1.6, 13.5, uWind);
        float driftZ = mix(0.8, 6.8, uWind);

        vec3 p = position;
        p.x = mod(p.x - uOrigin.x + uTime * driftX + spanXZ * 0.5, spanXZ) - spanXZ * 0.5 + uOrigin.x;
        p.z = mod(p.z - uOrigin.z + uTime * driftZ + spanXZ * 0.5, spanXZ) - spanXZ * 0.5 + uOrigin.z;
        p.y = mod(p.y - uTime * fallSpeed - uOrigin.y + spanY * 0.5, spanY) - spanY * 0.5 + uOrigin.y;

        // Trazos largos y bien visibles en tormenta, inclinados según el viento
        float streakY = mix(0.68, 1.55, uIntensity);
        float tiltX = -mix(0.08, 0.82, uWind);
        float tiltZ = -mix(0.04, 0.42, uWind);
        p += vec3(tiltX, streakY, tiltZ) * aTail;

        float dist = length(p - cameraPosition);
        float nearFade = smoothstep(0.9, 2.8, dist);
        float farFade = 1.0 - smoothstep(13.0, 18.0, dist);
        float baseOp = mix(0.84, 0.22, aTail);
        vAlpha = activeMask * uIntensity * nearFade * farFade * baseOp;

        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision mediump float;
      uniform vec3 uColor;
      uniform float uLightning;
      varying float vAlpha;

      void main() {
        if (vAlpha < 0.01) discard;
        vec3 col = mix(uColor, vec3(1.0, 1.0, 1.0), uLightning * 0.65);
        gl_FragColor = vec4(col, vAlpha);
      }
    `,
  });

  const rainMesh = new THREE.LineSegments(rainGeo, rainMat);
  rainMesh.frustumCulled = false;
  rainMesh.visible = false;
  rainMesh.renderOrder = 6;
  group.add(rainMesh);

  // =========================================================================
  // 2) COPOS DE NIEVE REALES (2,800 copos redondos suaves en GPU Points)
  // =========================================================================
  const flakeCount = 2800;
  const snowSpanXZ = 34.0;
  const snowSpanY = 20.0;

  const sPos = new Float32Array(flakeCount * 3);
  const sSpeed = new Float32Array(flakeCount);
  const sSize = new Float32Array(flakeCount);
  const sSeed = new Float32Array(flakeCount);

  for (let i = 0; i < flakeCount; i++) {
    sPos[i * 3] = (rand() - 0.5) * snowSpanXZ;
    sPos[i * 3 + 1] = rand() * snowSpanY;
    sPos[i * 3 + 2] = (rand() - 0.5) * snowSpanXZ;
    sSpeed[i] = 1.5 + rand() * 2.1;
    sSize[i] = 0.65 + rand() * 1.15;
    sSeed[i] = rand();
  }

  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  snowGeo.setAttribute('aSpeed', new THREE.BufferAttribute(sSpeed, 1));
  snowGeo.setAttribute('aSize', new THREE.BufferAttribute(sSize, 1));
  snowGeo.setAttribute('aSeed', new THREE.BufferAttribute(sSeed, 1));

  const snowMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uWind: { value: 0.15 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uOrigin: { value: new THREE.Vector3() },
    },
    vertexShader: /* glsl */ `
      attribute float aSpeed;
      attribute float aSize;
      attribute float aSeed;

      uniform float uTime;
      uniform float uIntensity;
      uniform float uWind;
      uniform float uPixelRatio;
      uniform vec3 uOrigin;

      varying float vAlpha;

      void main() {
        const float spanXZ = 34.0;
        const float spanY = 20.0;

        float activeMask = step(aSeed, mix(0.35, 1.0, uIntensity));
        float fallSpeed = aSpeed * mix(0.85, 1.85, uWind * 0.5 + uIntensity * 0.5);
        float driftX = mix(0.55, 7.8, uWind);
        float driftZ = mix(0.28, 3.9, uWind);
        float swirlX = sin(uTime * (1.2 + aSeed * 1.3) + aSeed * 31.4) * mix(0.65, 1.4, uWind);
        float swirlZ = cos(uTime * (1.0 + aSeed * 1.1) + aSeed * 19.7) * mix(0.55, 1.2, uWind);

        vec3 p = position;
        p.x = mod(p.x - uOrigin.x + uTime * driftX + swirlX + spanXZ * 0.5, spanXZ) - spanXZ * 0.5 + uOrigin.x;
        p.z = mod(p.z - uOrigin.z + uTime * driftZ + swirlZ + spanXZ * 0.5, spanXZ) - spanXZ * 0.5 + uOrigin.z;
        p.y = mod(p.y - uTime * fallSpeed - uOrigin.y + spanY * 0.5, spanY) - spanY * 0.5 + uOrigin.y;

        vec4 mvPos = viewMatrix * vec4(p, 1.0);
        float dist = length(mvPos.xyz);

        // Tamaño en pantalla con atenuación por perspectiva
        float basePx = (36.0 * aSize * uPixelRatio) / max(dist, 1.5);
        gl_PointSize = clamp(basePx, 2.0, 14.0);

        float nearFade = smoothstep(0.6, 2.2, dist);
        float farFade = 1.0 - smoothstep(12.0, 17.0, dist);
        vAlpha = activeMask * mix(0.55, 0.95, uIntensity) * nearFade * farFade;

        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      precision mediump float;
      varying float vAlpha;

      void main() {
        if (vAlpha < 0.01) discard;
        vec2 uv = gl_PointCoord - 0.5;
        float r = length(uv);
        if (r > 0.5) discard;
        // Copo redondo limpio con borde suavemente difuminado
        float soft = 1.0 - smoothstep(0.22, 0.50, r);
        vec3 col = mix(vec3(0.88, 0.94, 1.0), vec3(1.0, 1.0, 1.0), soft);
        gl_FragColor = vec4(col, vAlpha * soft);
      }
    `,
  });

  const snowMesh = new THREE.Points(snowGeo, snowMat);
  snowMesh.frustumCulled = false;
  snowMesh.visible = false;
  snowMesh.renderOrder = 6;
  group.add(snowMesh);

  return {
    mesh: group,
    update(elapsedTime, cameraPos, weather, wind = 0.15, snowMode = 0, lightning = 0) {
      const isSnow = snowMode > 0.5;

      if (isSnow) {
        // En modo nieve NUNCA cae agua: siempre caen copos de nieve suaves (o ventisca fuerte)
        rainMesh.visible = false;
        const snowIntensity = Math.max(0.28, Math.min(1.0, (weather - 0.10) / 0.82));
        snowMesh.visible = true;
        snowMat.uniforms.uTime.value = elapsedTime;
        snowMat.uniforms.uIntensity.value = snowIntensity;
        snowMat.uniforms.uWind.value = wind;
        snowMat.uniforms.uOrigin.value.copy(cameraPos);
      } else {
        // En modo normal cae lluvia densa cuando el clima >= 0.60 (aguacero completo en tormenta)
        snowMesh.visible = false;
        const rainIntensity = Math.max(0, Math.min(1, (weather - 0.58) / 0.32));
        rainMesh.visible = rainIntensity > 0.005;
        if (!rainMesh.visible) return;
        rainMat.uniforms.uTime.value = elapsedTime;
        rainMat.uniforms.uIntensity.value = rainIntensity;
        rainMat.uniforms.uWind.value = wind;
        rainMat.uniforms.uLightning.value = lightning;
        rainMat.uniforms.uOrigin.value.copy(cameraPos);
      }
    },
  };
}
