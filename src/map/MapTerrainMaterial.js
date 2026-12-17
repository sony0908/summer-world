import * as THREE from 'three';
import { SURFACE_COLORS } from '../core/palette.js';

/**
 * Material cel-shaded limpio para terreno de mapa real (OSM + Elevación Satelital):
 * hereda el pasto gouache, nieve, pozas difuminadas en zonas planas, neblina y relámpagos,
 * y suma caminos reales (canal R de uMapMask) y ríos/agua reales (canal G de uMapMask).
 */
export function createMapTerrainMaterial(preset, mapMaskTex, worldSize = 340) {
  return new THREE.ShaderMaterial({
    lights: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.lights,
      {
        uTime: { value: 0 },
        uSnowAmount: { value: 0 },
        uRainWetness: { value: 0 },
        uFogDensity: { value: 0 },
        uLightning: { value: 0 },
        uWorldSize: { value: worldSize },
        uMapMask: { value: mapMaskTex },
        uSunDir: { value: preset.sunDir.clone() },
        uSunColor: { value: preset.sunColor.clone() },
        uShadowTint: { value: preset.shadowTint.clone() },
        uFogColor: { value: preset.fogColor.clone() },
        uGrassBase: { value: SURFACE_COLORS.grassBase.clone() },
        uGrassLight: { value: SURFACE_COLORS.grassLight.clone() },
        uRoadColor: { value: new THREE.Color(0.83, 0.78, 0.69) },
        uRoadEdge: { value: new THREE.Color(0.73, 0.67, 0.56) },
      },
    ]),
    vertexShader: /* glsl */ `
      #define HAS_NORMAL
      #include <common>
      #include <shadowmap_pars_vertex>

      attribute float aDepression;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vDepression;

      void main() {
        vec3 transformedNormal = normalize(normalMatrix * normal);
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vec4 mvPosition = viewMatrix * worldPosition;

        vWorldPos = worldPosition.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vDepression = aDepression;

        gl_Position = projectionMatrix * mvPosition;
        #include <shadowmap_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <packing>
      #include <shadowmap_pars_fragment>

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vDepression;

      uniform float uTime;
      uniform float uSnowAmount;
      uniform float uRainWetness;
      uniform float uFogDensity;
      uniform float uLightning;
      uniform float uWorldSize;
      uniform sampler2D uMapMask;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uShadowTint;
      uniform vec3 uFogColor;
      uniform vec3 uGrassBase;
      uniform vec3 uGrassLight;
      uniform vec3 uRoadColor;
      uniform vec3 uRoadEdge;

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
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float calcRoundedDirectionalShadow() {
        float shadow = 1.0;
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
          DirectionalLightShadow dirShadow = directionalLightShadows[0];
          vec4 coord = vDirectionalShadowCoord[0];
          vec3 proj = coord.xyz / coord.w;
          float raw = getShadow(
            directionalShadowMap[0],
            dirShadow.shadowMapSize,
            dirShadow.shadowIntensity,
            dirShadow.shadowBias,
            dirShadow.shadowRadius,
            coord
          );
          float rounded = smoothstep(0.45, 0.55, raw);
          vec2 edge = smoothstep(0.02, 0.12, proj.xy) * smoothstep(0.02, 0.12, 1.0 - proj.xy);
          shadow = mix(1.0, rounded, edge.x * edge.y);
        #endif
        return shadow;
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        float slope = 1.0 - clamp(N.y, 0.0, 1.0);

        // Máscara vectorial OSM (R = calle/camino, G = río/agua)
        vec2 mapUv = (vWorldPos.xz / uWorldSize) + 0.5;
        vec4 mapSample = texture2D(uMapMask, clamp(mapUv, 0.0, 1.0));
        float roadMask = smoothstep(0.28, 0.62, mapSample.r);
        float roadBorder = smoothstep(0.08, 0.34, mapSample.r) * (1.0 - roadMask);
        float waterMaskOSM = smoothstep(0.32, 0.62, mapSample.g);

        float broadTone = vnoise(vWorldPos.xz * 0.032);
        vec3 grassCol = mix(uGrassBase, uGrassLight, smoothstep(0.35, 0.75, broadTone) * 0.55);

        // Motas soleadas limpias sobre el prado
        vec2 fleckCell = vWorldPos.xz * 0.55;
        vec2 cellId = floor(fleckCell);
        vec2 cellUv = fract(fleckCell) - 0.5;
        if (hash21(cellId) > 0.82 && roadMask < 0.1 && waterMaskOSM < 0.1) {
          vec2 offset = vec2(hash21(cellId + 13.0) - 0.5, hash21(cellId + 29.0) - 0.5) * 0.45;
          float dotMask = 1.0 - smoothstep(0.06, 0.16, length((cellUv - offset) * vec2(1.0, 1.7)));
          grassCol = mix(grassCol, uGrassLight * 1.07, dotMask * 0.45);
        }

        // Laderas empinadas muestran tono piedra-tierra precordillerana
        float cliffSand = smoothstep(0.16, 0.24, slope);
        vec3 baseCol = mix(grassCol, uRoadEdge * 0.94, cliffSand * 0.75);

        // Caminos y calles reales de Villa San Pedro (tono caliza/ripio limpio estilo Ghibli)
        vec3 roadTone = mix(uRoadColor, uRoadColor * 0.95, vnoise(vWorldPos.xz * 0.25) * 0.4);
        baseCol = mix(baseCol, uRoadEdge, roadBorder * 0.75);
        baseCol = mix(baseCol, roadTone, roadMask);

        // Modo nieve: cubre prados y parcialmente los bordes de caminos
        if (uSnowAmount > 0.001) {
          vec3 snowBright = vec3(0.93, 0.96, 0.99);
          vec3 snowSoft = vec3(0.87, 0.92, 0.97);
          vec3 snowCol = mix(snowSoft, snowBright, smoothstep(0.35, 0.75, broadTone));
          float snowMask = uSnowAmount * (1.0 - waterMaskOSM) * mix(1.0, 0.55, roadMask);
          baseCol = mix(baseCol, snowCol, snowMask);
        }

        // Ríos / esteros reales de OSM con flujo suave azul cielo
        if (waterMaskOSM > 0.01) {
          float flow = sin(vWorldPos.x * 0.55 + vWorldPos.z * 0.55 - uTime * 2.2) * 0.5 + 0.5;
          vec3 riverCol = mix(vec3(0.28, 0.58, 0.80), vec3(0.42, 0.72, 0.90), flow * 0.35);
          float foam = smoothstep(0.86, 0.96, vnoise(vWorldPos.xz * 0.9 - vec2(uTime * 0.6, uTime * 0.4)));
          riverCol = mix(riverCol, vec3(0.95, 0.98, 1.0), foam * 0.45);
          baseCol = mix(baseCol, riverCol, waterMaskOSM);
        }

        float rainOnly = uRainWetness * (1.0 - uSnowAmount);
        baseCol *= mix(1.0, 0.86, rainOnly * 0.75 * (1.0 - waterMaskOSM));

        float ndotl = dot(N, uSunDir);
        float shadow = calcRoundedDirectionalShadow();
        float lightFactor = smoothstep(0.04, 0.18, ndotl) * shadow;

        vec3 litCol = baseCol * uSunColor * 1.02;
        vec3 curShadowTint = mix(uShadowTint, vec3(0.68, 0.78, 0.90), uSnowAmount * 0.85);
        vec3 shadedCol = baseCol * curShadowTint;
        vec3 color = mix(shadedCol, litCol, lightFactor);

        // Pozas de lluvia difuminadas solo en zonas planas (< 9°) y depresiones
        if (rainOnly > 0.01 && waterMaskOSM < 0.2) {
          float strictFlat = 1.0 - smoothstep(0.0035, 0.0135, slope);
          float ultraFlat = 1.0 - smoothstep(0.0015, 0.0075, slope);
          float basinMask = smoothstep(-0.015, 0.22, vDepression);
          float flatMask = strictFlat * max(basinMask, ultraFlat * 0.65);

          if (flatMask > 0.01) {
            float pBig = vnoise(vWorldPos.xz * 0.12 + vec2(4.2, 9.1)) * (0.55 + 0.55 * basinMask);
            float pMed = vnoise(vWorldPos.xz * 0.29 + vec2(17.5, 3.4)) * (0.72 + 0.34 * basinMask);
            float pSml = vnoise(vWorldPos.xz * 0.64 + vec2(8.3, 22.6)) * ultraFlat;
            float puddleField = max(pBig, max(pMed * 0.90, pSml * 0.84));

            float thresh = mix(0.84, 0.60, rainOnly);
            float waterMask = smoothstep(thresh - 0.035, thresh + 0.065, puddleField) * flatMask;

            if (waterMask > 0.005) {
              vec3 viewDir = normalize(cameraPosition - vWorldPos);
              float fresnel = pow(1.0 - max(dot(N, viewDir), 0.0), 1.8);
              vec3 puddleSky = mix(uFogColor * 0.92, vec3(0.74, 0.83, 0.91), 0.50);
              vec3 puddleCol = mix(puddleSky * 0.94, puddleSky * 1.04, fresnel);

              vec2 rCell = vWorldPos.xz * 1.15;
              vec2 rId = floor(rCell);
              vec2 rUv = fract(rCell) - 0.5;
              float rPhase = fract(uTime * 1.35 + hash21(rId + 31.0) * 6.0);
              vec2 rOff = (vec2(hash21(rId + 7.0), hash21(rId + 19.0)) - 0.5) * 0.45;
              float ring = smoothstep(0.032, 0.0, abs(length(rUv - rOff) - rPhase * 0.42)) * (1.0 - rPhase);
              puddleCol = mix(puddleCol, vec3(0.95, 0.98, 1.0), ring * 0.48 * rainOnly);

              color = mix(color, puddleCol, waterMask * rainOnly * 0.88);
            }
          }
        }

        color += baseCol * vec3(0.32, 0.38, 0.48) * uLightning;

        float dist = length(vWorldPos - cameraPosition);
        float fogNear = mix(65.0, 6.0, uFogDensity);
        float fogFar = mix(195.0, 36.0, uFogDensity);
        float fog = smoothstep(fogNear, fogFar, dist);
        color = mix(color, uFogColor, fog * mix(0.85, 0.96, uFogDensity));

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}

export function applyMapTerrainPreset(material, preset) {
  material.uniforms.uSunDir.value.copy(preset.sunDir);
  material.uniforms.uSunColor.value.copy(preset.sunColor);
  material.uniforms.uShadowTint.value.copy(preset.shadowTint);
  material.uniforms.uFogColor.value.copy(preset.fogColor);
}
