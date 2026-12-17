import * as THREE from 'three';
import { SKY_CLOUD_GLSL } from './skyCloudGLSL.js';

/**
 * Domo de cielo veraniego estilo Summer Afternoon:
 * usa la función compartida evalSummerSkyAndClouds (siluetas nítidas tipo gouache
 * con lóbulos coliflor, crema-durazno cálido y base difuminada en el horizonte)
 * para que coincida 1-a-1 con el reflejo del mar en seaMaterial.js.
 */
export function createSkyDome(preset, { clouds = true } = {}) {
  const geometry = new THREE.SphereGeometry(240, 36, 24);

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: 1.042 },
      uWeather: { value: 0.35 },
      uSunDir: { value: preset.sunDir.clone() },
      uSkyTop: { value: preset.skyTop.clone() },
      uSkyMid: { value: preset.skyMid.clone() },
      uSkyHorizon: { value: preset.skyHorizon.clone() },
      uCloudLit: { value: preset.cloudLit.clone() },
      uCloudMid: { value: preset.cloudMid.clone() },
      uCloudShadow: { value: preset.cloudShadow.clone() },
      uFogColor: { value: preset.fogColor.clone() },
      uShowClouds: { value: clouds ? 1.0 : 0.0 },
      uNightAmount: { value: preset.isNight ? 1.0 : 0.0 },
      uFogDensity: { value: 0.0 },
      uLightning: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec3 vDir;

      uniform float uTime;
      uniform float uSeed;
      uniform float uWeather;
      uniform vec3 uSunDir;
      uniform vec3 uSkyTop;
      uniform vec3 uSkyMid;
      uniform vec3 uSkyHorizon;
      uniform vec3 uCloudLit;
      uniform vec3 uCloudMid;
      uniform vec3 uCloudShadow;
      uniform vec3 uFogColor;
      uniform float uShowClouds;
      uniform float uNightAmount;
      uniform float uFogDensity;
      uniform float uLightning;

      ${SKY_CLOUD_GLSL}

      float starHash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      void main() {
        vec3 dir = normalize(vDir);
        vec3 sky = evalSummerSkyAndClouds(
          dir,
          uTime,
          uSeed,
          uWeather,
          uSunDir,
          uSkyTop,
          uSkyMid,
          uSkyHorizon,
          uCloudLit,
          uCloudMid,
          uCloudShadow,
          uShowClouds,
          0.0
        );

        // Estrellas limpias y titilantes en el cielo nocturno (se ocultan con tormenta/neblina)
        float clearVis = (1.0 - smoothstep(0.55, 0.88, uWeather)) * (1.0 - uFogDensity * 0.85);
        if (uNightAmount > 0.01 && dir.y > 0.04) {
          vec3 grid = floor(dir * 165.0);
          float h = starHash(grid);
          if (h > 0.992) {
            vec3 cellCenter = normalize(grid + 0.5);
            float angDist = length(dir - cellCenter) * 165.0;
            float starDot = 1.0 - smoothstep(0.10, 0.32, angDist);
            float twinkle = 0.72 + 0.28 * sin(uTime * (2.2 + fract(h * 73.1) * 3.0) + h * 90.0);
            float elevMask = smoothstep(0.05, 0.28, dir.y);
            vec3 starCol = mix(vec3(0.84, 0.91, 1.0), vec3(1.0, 0.96, 0.86), fract(h * 31.7));
            sky = mix(sky, starCol, starDot * twinkle * elevMask * uNightAmount * clearVis * 0.92);
          }
        }

        // Disco solar (día) o luna llena con halo suave (noche)
        float sunDot = max(dot(dir, uSunDir), 0.0);
        float disc = smoothstep(0.9968, 0.9986, sunDot);
        float moonHalo = pow(sunDot, 42.0) * 0.34 * uNightAmount;
        vec3 orbCol = mix(vec3(1.0, 0.98, 0.92), vec3(0.92, 0.96, 1.0), uNightAmount);
        sky += vec3(0.55, 0.68, 0.92) * moonHalo * clearVis;
        sky = mix(sky, orbCol, disc * 0.94 * clearVis);

        // Relámpago eléctrico iluminando el cielo y las nubes de tormenta
        if (uLightning > 0.001) {
          float boltGlow = smoothstep(-0.05, 0.55, dir.y);
          sky = mix(sky, vec3(0.86, 0.92, 1.0), uLightning * (0.48 + 0.32 * boltGlow));
        }

        // Velo limpio de neblina espesa elevándose desde el horizonte
        if (uFogDensity > 0.001) {
          float mistBand = 1.0 - smoothstep(-0.02, mix(0.22, 0.68, uFogDensity), dir.y);
          vec3 mistCol = mix(uFogColor, vec3(0.76, 0.82, 0.87), 0.28 * (1.0 - uNightAmount));
          sky = mix(sky, mistCol, mistBand * uFogDensity * 0.94);
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;
  return mesh;
}

export function applySkyPreset(skyMesh, preset) {
  const u = skyMesh.material.uniforms;
  u.uSunDir.value.copy(preset.sunDir);
  u.uSkyTop.value.copy(preset.skyTop);
  u.uSkyMid.value.copy(preset.skyMid);
  u.uSkyHorizon.value.copy(preset.skyHorizon);
  u.uCloudLit.value.copy(preset.cloudLit);
  u.uCloudMid.value.copy(preset.cloudMid);
  u.uCloudShadow.value.copy(preset.cloudShadow);
  u.uFogColor.value.copy(preset.fogColor);
  u.uNightAmount.value = preset.isNight ? 1.0 : 0.0;
}
