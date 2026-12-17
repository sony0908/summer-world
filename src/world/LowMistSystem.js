import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';

/**
 * Nubes bajas de niebla difuminada que flotan entre los árboles y sobre las colinas
 * cuando el usuario activa la neblina (uFogDensity > 0).
 * Renderizadas en 1 solo InstancedMesh con billboards orientados a cámara,
 * desvanecimiento radial ultrasuave y deriva lenta impulsada por el viento.
 */
export function createLowMistSystem(seed = 404, getHeight = () => 2.0) {
  const rand = mulberry32(seed);
  const count = 88;
  const spanXZ = 92.0;

  const baseGeo = new THREE.PlaneGeometry(1, 1);
  const offsets = new Float32Array(count * 3);
  const scales = new Float32Array(count * 2);
  const seeds = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const x = (rand() - 0.5) * spanXZ;
    const z = (rand() - 0.5) * spanXZ;
    const groundY = Math.max(0.4, getHeight(x, z));
    // Flotan entre los troncos y las copas bajas de los árboles (1.2m a 5.4m sobre el suelo)
    const y = groundY + 1.2 + rand() * 4.2;

    offsets[i * 3] = x;
    offsets[i * 3 + 1] = y;
    offsets[i * 3 + 2] = z;

    // Nubes bajas anchas y achatadas
    scales[i * 2] = 11.0 + rand() * 14.0;
    scales[i * 2 + 1] = 4.2 + rand() * 4.6;
    seeds[i] = rand();
  }

  const geo = new THREE.InstancedBufferGeometry();
  geo.index = baseGeo.index;
  geo.attributes.position = baseGeo.attributes.position;
  geo.attributes.uv = baseGeo.attributes.uv;
  geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
  geo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 2));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  geo.instanceCount = count;

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uFogDensity: { value: 0 },
      uWind: { value: 0.15 },
      uFogColor: { value: new THREE.Color(0.78, 0.90, 0.95) },
      uNightAmount: { value: 0 },
      uLightning: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aOffset;
      attribute vec2 aScale;
      attribute float aSeed;

      uniform float uTime;
      uniform float uWind;

      varying vec2 vUv;
      varying float vSeed;
      varying float vCamDist;

      void main() {
        vUv = uv;
        vSeed = aSeed;

        const float spanXZ = 92.0;
        float driftSpeed = mix(0.65, 3.8, uWind);
        vec3 center = aOffset;
        center.x = mod(center.x + uTime * driftSpeed + spanXZ * 0.5, spanXZ) - spanXZ * 0.5;
        center.z = mod(center.z + uTime * driftSpeed * 0.42 + spanXZ * 0.5, spanXZ) - spanXZ * 0.5;
        center.y += sin(uTime * 0.45 + aSeed * 18.0) * 0.35;

        // Billboard suave orientado hacia la cámara
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(0.0, 1.0, 0.0);

        vec3 worldPos = center
          + camRight * (position.x * aScale.x)
          + camUp * (position.y * aScale.y);

        vCamDist = length(worldPos - cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      uniform float uTime;
      uniform float uFogDensity;
      uniform vec3 uFogColor;
      uniform float uNightAmount;
      uniform float uLightning;

      varying vec2 vUv;
      varying float vSeed;
      varying float vCamDist;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        // Forma de banco de niebla alargado y muy difuminado
        float radial = length(p * vec2(0.95, 1.15));
        float baseMask = 1.0 - smoothstep(0.12, 0.96, radial);
        if (baseMask <= 0.002) discard;

        // Dos octavas suaves para darle cuerpo de nube baja sin bordes duros
        vec2 nUv = vUv * vec2(2.6, 1.8) + vec2(vSeed * 13.7 + uTime * 0.04, vSeed * 7.3);
        float wisp = vnoise(nUv) * 0.65 + vnoise(nUv * 2.1 + 4.2) * 0.35;
        float cloudAlpha = baseMask * smoothstep(0.24, 0.82, wisp);

        // Desvanecimiento suave cerca de la cámara y a la distancia
        float nearFade = smoothstep(3.2, 11.0, vCamDist);
        float farFade = 1.0 - smoothstep(36.0, 62.0, vCamDist);

        float alpha = cloudAlpha * nearFade * farFade * uFogDensity * 0.42;
        if (alpha < 0.005) discard;

        vec3 mistCol = mix(uFogColor, vec3(0.92, 0.95, 0.98), 0.32 * (1.0 - uNightAmount));
        mistCol = mix(mistCol, vec3(0.88, 0.94, 1.0), uLightning * 0.55);

        gl_FragColor = vec4(mistCol, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 4;

  return {
    mesh,
    rebuildHeights(newGetHeight) {
      for (let i = 0; i < count; i++) {
        const x = offsets[i * 3];
        const z = offsets[i * 3 + 2];
        const groundY = Math.max(0.4, newGetHeight(x, z));
        offsets[i * 3 + 1] = groundY + 1.2 + (seeds[i] * 4.2);
      }
      geo.attributes.aOffset.needsUpdate = true;
    },
    applyPreset(preset) {
      mat.uniforms.uFogColor.value.copy(preset.fogColor);
      mat.uniforms.uNightAmount.value = preset.isNight ? 1.0 : 0.0;
    },
    update(elapsedTime, fogDensity, wind, lightning = 0) {
      mesh.visible = fogDensity > 0.03;
      if (!mesh.visible) return;
      mat.uniforms.uTime.value = elapsedTime;
      mat.uniforms.uFogDensity.value = fogDensity;
      mat.uniforms.uWind.value = wind;
      mat.uniforms.uLightning.value = lightning;
    },
  };
}
