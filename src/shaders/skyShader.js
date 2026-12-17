import * as THREE from 'three';

/**
 * Domo de cielo veraniego estilo Summer Afternoon / Ghibli:
 * - Gradiente azul cielo luminoso y limpio
 * - Nubes cúmulo 2D pintadas y suavemente difuminadas naciendo desde el horizonte marino
 *   (bordes suaves tipo acuarela/gouache, tonos crema-durazno cálido y bruma pastel en la base)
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

      // Envolvente suave de una gran torre cúmulo 2D pintada sobre el horizonte
      float cumulusBank(float az, float elev, float centerAz, float width, float maxH, float seedOff) {
        // Distancia angular envuelta en [-PI, PI]
        float da = mod(az - centerAz + 3.14159265, 6.2831853) - 3.14159265;
        float nx = da / width;
        if (abs(nx) > 1.65) return 0.0;

        // Perfil ancho en la base + torre abultada suave en el centro (estilo Summer Afternoon)
        float baseSpan = exp(-nx * nx * 1.45);
        float towerA = exp(-pow((nx - 0.12) * 2.3, 2.0));
        float towerB = exp(-pow((nx + 0.34) * 2.6, 2.0)) * 0.72;
        float towerC = exp(-pow((nx - 0.48) * 2.8, 2.0)) * 0.55;
        float silhouette = max(baseSpan * 0.48, max(towerA, max(towerB, towerC)));

        // Ondulación pictórica suave (algodón difuminado, sin bordes duros)
        vec2 np = vec2(da * 4.2 + seedOff, elev * 10.5);
        float billow = (fbm(np) - 0.46) * 0.14;
        float fineSoft = (vnoise(np * 2.3 + 5.0) - 0.5) * 0.04;

        float topH = silhouette * maxH + billow * silhouette + fineSoft * silhouette;
        // Borde superior ampliamente difuminado (acuarela)
        float alpha = 1.0 - smoothstep(topH - 0.048, topH + 0.022, elev);
        return clamp(alpha, 0.0, 1.0);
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

        // 2) Nubes 2D pintadas y muy difuminadas sobre el horizonte marino
        if (uShowClouds > 0.5 && dir.y > -0.04 && dir.y < 0.42) {
          float az = atan(dir.x, dir.z) + uTime * 0.0022;
          float elev = max(0.0, dir.y);

          // 4 grandes bancos de cúmulos veraniegos repartidos por el horizonte
          float c1 = cumulusBank(az, elev, -2.55, 0.52, 0.25, 1.3);
          float c2 = cumulusBank(az, elev, -0.85, 0.46, 0.21, 7.9);
          float c3 = cumulusBank(az, elev,  0.95, 0.56, 0.24, 14.2);
          float c4 = cumulusBank(az, elev,  2.35, 0.42, 0.18, 22.6);
          float cloudMask = clamp(max(max(c1, c2), max(c3, c4)), 0.0, 1.0);

          if (cloudMask > 0.002) {
            // Sombreado pictórico ultra suave (sin cortes duros cel-shaded)
            float nShade = fbm(vec2(az * 5.0 + 2.0, elev * 13.0));
            float sunWarmth = pow(max(dot(dir, uSunDir) * 0.5 + 0.5, 0.0), 1.3);
            float heightGlow = smoothstep(0.02, 0.20, elev);

            // Crema cálido + durazno pastel en la zona soleada, periwinkle-niebla muy suave en sombra
            vec3 softMist = mix(uCloudShadow, uSkyHorizon, 0.48);
            vec3 warmPeach = mix(uCloudMid, uCloudLit, 0.52);
            vec3 cloudCol = mix(softMist, warmPeach, smoothstep(0.22, 0.78, sunWarmth * 0.65 + nShade * 0.45));
            cloudCol = mix(cloudCol, uCloudLit, smoothstep(0.45, 0.92, heightGlow * 0.7 + nShade * 0.35) * 0.68);

            // Difuminar la base suavemente en la bruma del horizonte (efecto acuarela lejana)
            float horizonFade = smoothstep(0.0, 0.085, elev);
            cloudCol = mix(mix(uSkyHorizon, warmPeach, 0.38), cloudCol, horizonFade);

            // Mezcla aérea suave con el cielo (nunca recortada como un sticker duro)
            float aerialOpacity = cloudMask * mix(0.68, 0.90, horizonFade);
            sky = mix(sky, cloudCol, aerialOpacity);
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
