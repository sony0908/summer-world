import * as THREE from 'three';

/**
 * Domo de cielo veraniego estilo Summer Afternoon / Ghibli:
 * - Gradiente azul cielo luminoso y limpio
 * - 3 capas de profundidad de nubes 2D pintadas sobre el horizonte con paralaje sutil:
 *   1) Capa lejana difusa en bruma (profundidad atmosférica)
 *   2) Capa media de grandes torres cúmulo con bordes "lost-and-found" (crestas soleadas
 *      más definidas y base/sombra ampliamente difuminadas tipo acuarela)
 *   3) Capa frontal luminosa con volúmenes superpuestos más nítidos y cálidos
 * - Hash entero (uvec2) seguro para evitar artefactos en GPUs móviles.
 */
export function createSkyDome(preset, { clouds = true } = {}) {
  const geometry = new THREE.SphereGeometry(240, 36, 24);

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
      uniform vec3 uSunDir;
      uniform vec3 uSkyTop;
      uniform vec3 uSkyMid;
      uniform vec3 uSkyHorizon;
      uniform vec3 uCloudLit;
      uniform vec3 uCloudMid;
      uniform vec3 uCloudShadow;
      uniform float uShowClouds;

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
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * vnoise(p);
          p = p * 2.02 + vec2(17.1, 31.7);
          a *= 0.5;
        }
        return v;
      }

      // Devuelve vec2(alpha, crestFactor) de un banco cúmulo 2D con bordes selectivamente definidos
      // (crestas superiores soleadas más nítidas, costados y bases suavemente difuminados).
      vec2 cumulusBank(float az, float elev, float centerAz, float width, float maxH, float seedOff, float crispness) {
        float da = mod(az - centerAz + 3.14159265, 6.2831853) - 3.14159265;
        float nx = da / width;
        if (abs(nx) > 1.75) return vec2(0.0);

        float baseSpan = exp(-nx * nx * 1.40);
        float towerA = exp(-pow((nx - 0.10) * 2.25, 2.0));
        float towerB = exp(-pow((nx + 0.36) * 2.55, 2.0)) * 0.74;
        float towerC = exp(-pow((nx - 0.48) * 2.75, 2.0)) * 0.56;
        float silhouette = max(baseSpan * 0.46, max(towerA, max(towerB, towerC)));

        vec2 np = vec2(da * 4.4 + seedOff, elev * 11.0);
        float billow = (fbm(np) - 0.45) * 0.14;
        float fine = (vnoise(np * 2.6 + 7.0) - 0.5) * 0.042;
        float topH = silhouette * maxH + (billow + fine) * silhouette;

        // "Lost-and-found edges": los bordes más altos y salientes son más definidos;
        // los valles y lados quedan suavemente difuminados.
        float crestMask = smoothstep(0.35, 0.85, silhouette) * smoothstep(0.35, 0.78, fbm(np * 1.2 + 3.0));
        float softness = mix(0.046, 0.008, crestMask * crispness);
        float alpha = 1.0 - smoothstep(topH - softness, topH + softness * 0.45, elev);
        float rimLit = smoothstep(topH - 0.055, topH - 0.004, elev) * alpha;
        return vec2(clamp(alpha, 0.0, 1.0), clamp(rimLit, 0.0, 1.0));
      }

      void main() {
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y, 0.0, 1.0);

        // 1) Gradiente azul cielo veraniego limpio y luminoso
        vec3 sky = mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.24, h));
        sky = mix(sky, uSkyTop, smoothstep(0.20, 0.78, h));

        // Halo solar cálido suave + disco solar limpio
        float sunDot = max(dot(dir, uSunDir), 0.0);
        sky += uCloudLit * pow(sunDot, 9.0) * 0.18;
        float sunDisc = smoothstep(0.9968, 0.9986, sunDot);
        sky = mix(sky, vec3(1.0, 0.98, 0.92), sunDisc * 0.92);

        // 2) 3 capas de nubes 2D pintadas con profundidad y bordes selectivamente definidos
        if (uShowClouds > 0.5 && dir.y > -0.04 && dir.y < 0.48) {
          float elev = max(0.0, dir.y);
          float sunWarmth = pow(max(dot(dir, uSunDir) * 0.5 + 0.5, 0.0), 1.25);
          vec3 softMist = mix(uCloudShadow, uSkyHorizon, 0.50);
          vec3 warmPeach = mix(uCloudMid, uCloudLit, 0.54);

          // --- CAPA 1 (Fondo lejano): grandes masas muy difusas y brumosas ---
          float azFar = atan(dir.x, dir.z) + uTime * 0.0009;
          vec2 f1 = cumulusBank(azFar, elev, -1.75, 0.68, 0.29, 3.1, 0.20);
          vec2 f2 = cumulusBank(azFar, elev,  0.15, 0.72, 0.26, 11.4, 0.20);
          vec2 f3 = cumulusBank(azFar, elev,  1.85, 0.64, 0.28, 19.7, 0.20);
          float farAlpha = clamp(max(f1.x, max(f2.x, f3.x)), 0.0, 1.0);
          if (farAlpha > 0.002) {
            float farFade = smoothstep(0.0, 0.11, elev);
            vec3 farCol = mix(uSkyHorizon, mix(softMist, warmPeach, 0.42 + 0.35 * sunWarmth), 0.65);
            farCol = mix(uSkyHorizon, farCol, farFade);
            sky = mix(sky, farCol, farAlpha * 0.56);
          }

          // --- CAPA 2 (Plano medio protagónico): cúmulos altos con crestas definidas ---
          float azMid = atan(dir.x, dir.z) + uTime * 0.0020;
          vec2 m1 = cumulusBank(azMid, elev, -2.55, 0.52, 0.25, 1.3, 0.82);
          vec2 m2 = cumulusBank(azMid, elev, -0.85, 0.46, 0.22, 7.9, 0.82);
          vec2 m3 = cumulusBank(azMid, elev,  0.95, 0.56, 0.25, 14.2, 0.82);
          vec2 m4 = cumulusBank(azMid, elev,  2.35, 0.42, 0.19, 22.6, 0.82);
          float midAlpha = clamp(max(max(m1.x, m2.x), max(m3.x, m4.x)), 0.0, 1.0);
          float midRim = max(max(m1.y, m2.y), max(m3.y, m4.y));
          if (midAlpha > 0.002) {
            float nShade = fbm(vec2(azMid * 5.2 + 2.0, elev * 13.5));
            float heightGlow = smoothstep(0.02, 0.21, elev);
            vec3 midCol = mix(softMist, warmPeach, smoothstep(0.20, 0.78, sunWarmth * 0.62 + nShade * 0.46));
            midCol = mix(midCol, uCloudLit, clamp(smoothstep(0.45, 0.90, heightGlow * 0.68 + nShade * 0.35) * 0.65 + midRim * 0.48, 0.0, 1.0));
            float horizonFade = smoothstep(0.0, 0.085, elev);
            midCol = mix(mix(uSkyHorizon, warmPeach, 0.35), midCol, horizonFade);
            sky = mix(sky, midCol, midAlpha * mix(0.68, 0.92, horizonFade));
          }

          // --- CAPA 3 (Primer plano luminoso): puffs más cercanos, crema brillante y bordes nítidos ---
          float azNear = atan(dir.x, dir.z) + uTime * 0.0036;
          vec2 n1 = cumulusBank(azNear, elev, -2.18, 0.32, 0.15, 5.4, 0.95);
          vec2 n2 = cumulusBank(azNear, elev, -0.42, 0.30, 0.14, 12.8, 0.95);
          vec2 n3 = cumulusBank(azNear, elev,  1.32, 0.34, 0.16, 18.9, 0.95);
          vec2 n4 = cumulusBank(azNear, elev,  2.72, 0.28, 0.13, 27.1, 0.95);
          float nearAlpha = clamp(max(max(n1.x, n2.x), max(n3.x, n4.x)), 0.0, 1.0);
          float nearRim = max(max(n1.y, n2.y), max(n3.y, n4.y));
          if (nearAlpha > 0.002) {
            float nTex = fbm(vec2(azNear * 7.0 + 9.0, elev * 16.0));
            // Sombra muy suave en la panza inferior para separarse visualmente de la capa media
            vec3 nearShadow = mix(uCloudShadow, uCloudMid, 0.45);
            vec3 nearCol = mix(nearShadow, uCloudLit, smoothstep(0.18, 0.74, elev * 5.2 + nTex * 0.38 + sunWarmth * 0.28));
            nearCol = mix(nearCol, vec3(1.0, 0.98, 0.92), nearRim * 0.42);
            float baseFade = smoothstep(0.0, 0.06, elev);
            nearCol = mix(mix(uSkyHorizon, uCloudMid, 0.40), nearCol, baseFade);
            sky = mix(sky, nearCol, nearAlpha * mix(0.72, 0.95, baseFade));
          }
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
}
