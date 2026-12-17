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
      uShowClouds: { value: clouds ? 1.0 : 0.0 },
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
      uniform float uShowClouds;

      ${SKY_CLOUD_GLSL}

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

        // Disco solar limpio (se oculta suavemente cuando entra la tormenta/lluvia)
        float sunVis = 1.0 - smoothstep(0.65, 0.92, uWeather);
        float sunDot = max(dot(dir, uSunDir), 0.0);
        float sunDisc = smoothstep(0.9968, 0.9986, sunDot);
        sky = mix(sky, vec3(1.0, 0.98, 0.92), sunDisc * 0.92 * sunVis);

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
}
