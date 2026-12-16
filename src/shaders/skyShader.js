import * as THREE from 'three';

/**
 * Domo de cielo procedural con nubes cúmulos pictóricas estilo Summer Afternoon.
 * Usa hash con enteros (sin artefactos en GPUs móviles) y esfera invertida centrada en la cámara.
 */
export function createSkyDome(preset) {
  const geometry = new THREE.SphereGeometry(220, 32, 20);

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: preset.sunDir.clone() },
      uSkyTop: { value: preset.skyTop.clone() },
      uSkyMid: { value: preset.skyMid.clone() },
      uSkyHorizon: { value: preset.skyHorizon.clone() },
      uCloudLit: { value: preset.cloudLit.clone() },
      uCloudMid: { value: preset.cloudMid.clone() },
      uCloudShadow: { value: preset.cloudShadow.clone() },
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
      uniform vec3 uSunDir;
      uniform vec3 uSkyTop;
      uniform vec3 uSkyMid;
      uniform vec3 uSkyHorizon;
      uniform vec3 uCloudLit;
      uniform vec3 uCloudMid;
      uniform vec3 uCloudShadow;

      float hash21(vec2 p) {
        uvec2 q = uvec2(ivec2(floor(p)) + 32768);
        q = (q * 1664525u + 1013904223u);
        q.x += q.y * 1664525u;
        q.y += q.x * 1664525u;
        q ^= q >> 16u;
        q.x += q.y * 1664525u;
        return float(q.x & 0x00ffffffu) / 16777216.0;
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float cloudFbm(vec2 p) {
        float v = 0.0;
        float a = 0.54;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 4; i++) {
          v += a * vnoise(p);
          p = rot * p * 2.02 + vec2(7.3, 4.1);
          a *= 0.46;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y, 0.0, 1.0);

        vec3 sky = mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.26, h));
        sky = mix(sky, uSkyTop, smoothstep(0.22, 0.82, h));

        float sunDot = max(dot(dir, uSunDir), 0.0);
        sky += uCloudLit * pow(sunDot, 10.0) * 0.14;
        float sunDisc = smoothstep(0.9965, 0.9985, sunDot);
        sky = mix(sky, vec3(1.0, 0.98, 0.92), sunDisc * 0.9);

        if (dir.y > 0.015) {
          vec2 p = dir.xz / (dir.y + 0.24);
          vec2 drift = vec2(uTime * 0.006, uTime * 0.002);

          float n1 = cloudFbm(p * 0.52 + drift);
          float n2 = cloudFbm(p * 1.08 - drift * 0.5 + vec2(5.2, 2.1));
          float shape = n1 * 0.74 + n2 * 0.26;

          float horizonBand = smoothstep(0.015, 0.14, dir.y) * (1.0 - smoothstep(0.28, 0.76, dir.y));
          float density = shape + horizonBand * 0.11 - 0.55;
          float mask = smoothstep(0.0, 0.022, density);

          if (mask > 0.001) {
            vec2 sunOffset = normalize(uSunDir.xz + vec2(0.0001)) * 0.15;
            float nLit = cloudFbm((p + sunOffset) * 0.52 + drift);
            float shade = clamp((n1 - nLit) * 3.0 + 0.52 + dir.y * 0.38, 0.0, 1.0);

            vec3 cCol = mix(uCloudShadow, uCloudMid, smoothstep(0.30, 0.48, shade));
            cCol = mix(cCol, uCloudLit, smoothstep(0.54, 0.68, shade));

            float fade = smoothstep(0.015, 0.10, dir.y);
            sky = mix(sky, cCol, mask * fade * 0.98);
          }
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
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
