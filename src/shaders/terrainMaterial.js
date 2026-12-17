import * as THREE from 'three';
import { SURFACE_COLORS } from '../core/palette.js';

/**
 * Material cel-shaded limpio y uniforme para el terreno (pasto gouache + borde nítido de arena).
 * Integra el shadow map nativo de Three.js con reconstrucción de borde redondeado.
 */
export function createTerrainMaterial(preset) {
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
        uSunDir: { value: preset.sunDir.clone() },
        uSunColor: { value: preset.sunColor.clone() },
        uShadowTint: { value: preset.shadowTint.clone() },
        uFogColor: { value: preset.fogColor.clone() },
        uGrassBase: { value: SURFACE_COLORS.grassBase.clone() },
        uGrassLight: { value: SURFACE_COLORS.grassLight.clone() },
        uSandClean: { value: SURFACE_COLORS.sandClean.clone() },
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
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uShadowTint;
      uniform vec3 uFogColor;
      uniform vec3 uGrassBase;
      uniform vec3 uGrassLight;
      uniform vec3 uSandClean;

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
          // Reconstrucción limpia y pareja de borde cel-shaded redondeado
          float rounded = smoothstep(0.45, 0.55, raw);
          vec2 edge = smoothstep(0.02, 0.12, proj.xy) * smoothstep(0.02, 0.12, 1.0 - proj.xy);
          shadow = mix(1.0, rounded, edge.x * edge.y);
        #endif
        return shadow;
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        float slope = 1.0 - clamp(N.y, 0.0, 1.0);

        float broadTone = vnoise(vWorldPos.xz * 0.035);
        vec3 grassCol = mix(uGrassBase, uGrassLight, smoothstep(0.35, 0.75, broadTone) * 0.55);

        // Destellos suaves y dispersos sobre el pasto (detalle pulcro de Summer Afternoon)
        vec2 fleckCell = vWorldPos.xz * 0.55;
        vec2 cellId = floor(fleckCell);
        vec2 cellUv = fract(fleckCell) - 0.5;
        float rnd = hash21(cellId);
        if (rnd > 0.82) {
          vec2 offset = vec2(hash21(cellId + 13.0) - 0.5, hash21(cellId + 29.0) - 0.5) * 0.45;
          vec2 d = (cellUv - offset) * vec2(1.0, 1.7);
          float dotMask = 1.0 - smoothstep(0.06, 0.16, length(d));
          grassCol = mix(grassCol, uGrassLight * 1.07, dotMask * 0.45);
        }

        // Borde pictórico limpio entre pasto y arena en pendientes Y en la playa costera
        float borderWave = (vnoise(vWorldPos.xz * 0.14) - 0.5) * 0.035;
        float slopeSand = smoothstep(0.115, 0.145, slope + borderWave);
        float beachWave = (vnoise(vWorldPos.xz * 0.09) - 0.5) * 0.35;
        float beachSand = 1.0 - smoothstep(1.15, 1.48, vWorldPos.y + beachWave);
        float sandMask = max(slopeSand, beachSand);

        // Arena húmeda sincronizada con el avance y retroceso de la marea en la playa
        float tideHigh = max(0.0, sin(uTime * 0.58) * 0.16 + sin(uTime * 0.27 + 1.1) * 0.06);
        vec3 wetSand = uSandClean * vec3(0.82, 0.78, 0.74);
        vec3 beachCol = mix(wetSand, uSandClean, smoothstep(0.06 + tideHigh * 0.4, 0.44 + tideHigh * 0.8, vWorldPos.y));
        vec3 baseCol = mix(grassCol, beachCol, sandMask);

        // Modo nieve: cubre colinas y pasto con manto limpio de nieve gouache (dejando orilla húmeda)
        if (uSnowAmount > 0.001) {
          vec3 snowBright = vec3(0.93, 0.96, 0.99);
          vec3 snowSoft   = vec3(0.87, 0.92, 0.97);
          vec3 snowCol = mix(snowSoft, snowBright, smoothstep(0.35, 0.75, broadTone));
          float shoreDry = smoothstep(0.18, 0.72, vWorldPos.y);
          float cliffExpose = 1.0 - smoothstep(0.24, 0.36, slope);
          float snowMask = uSnowAmount * shoreDry * mix(0.45, 1.0, cliffExpose);
          baseCol = mix(baseCol, snowCol, snowMask);
        }

        // Humedad general del suelo bajo lluvia (solo cuando no está nevado)
        float rainOnly = uRainWetness * (1.0 - uSnowAmount);
        baseCol *= mix(1.0, 0.86, rainOnly * 0.75);

        float ndotl = dot(N, uSunDir);
        float shadow = calcRoundedDirectionalShadow();
        float lightFactor = smoothstep(0.04, 0.18, ndotl) * shadow;

        vec3 litCol = baseCol * uSunColor * 1.02;
        vec3 snowShadowTint = vec3(0.68, 0.78, 0.90);
        vec3 curShadowTint = mix(uShadowTint, snowShadowTint, uSnowAmount * 0.85);
        vec3 shadedCol = baseCol * curShadowTint;
        vec3 color = mix(shadedCol, litCol, lightFactor);

        // Pozas de lluvia SOLO en áreas verdaderamente planas (< 9°) y depresiones/valles (cero cuestas)
        if (rainOnly > 0.01) {
          // 1 - cos(5°) = 0.0038, 1 - cos(9.5°) = 0.0137 -> elimina completamente cualquier ladera/cuesta
          float strictFlat = 1.0 - smoothstep(0.0035, 0.0135, slope);
          float ultraFlat  = 1.0 - smoothstep(0.0015, 0.0075, slope);
          float aboveBeach = smoothstep(1.30, 1.95, vWorldPos.y);
          // Concavidad real del terreno: favorece depresiones y descarta cimas convexas
          float basinMask = smoothstep(-0.015, 0.22, vDepression);
          float flatMask = strictFlat * aboveBeach * max(basinMask, ultraFlat * 0.65);

          if (flatMask > 0.01) {
            float pBig = vnoise(vWorldPos.xz * 0.12 + vec2(4.2, 9.1)) * (0.55 + 0.55 * basinMask);
            float pMed = vnoise(vWorldPos.xz * 0.29 + vec2(17.5, 3.4)) * (0.72 + 0.34 * basinMask);
            float pSml = vnoise(vWorldPos.xz * 0.64 + vec2(8.3, 22.6)) * ultraFlat;
            float puddleField = max(pBig, max(pMed * 0.90, pSml * 0.84));

            float thresh = mix(0.84, 0.60, rainOnly);
            float rimMask = smoothstep(thresh - 0.045, thresh, puddleField) * flatMask;
            float waterMask = smoothstep(thresh, thresh + 0.018, puddleField) * flatMask;

            // Borde de pasto/tierra más húmedo rodeando cada poza
            color *= mix(1.0, 0.76, rimMask * (1.0 - waterMask) * rainOnly);

            if (waterMask > 0.01) {
              vec3 viewDir = normalize(cameraPosition - vWorldPos);
              float fresnel = pow(1.0 - max(dot(N, viewDir), 0.0), 2.2);
              vec3 puddleSky = mix(uFogColor * 0.86, vec3(0.70, 0.79, 0.88), 0.45);
              vec3 puddleDeep = mix(color * 0.55, puddleSky, clamp(0.48 + fresnel * 0.46, 0.0, 0.92));

              // Aros concéntricos limpios de gotas cayendo sobre la poza
              vec2 rCell = vWorldPos.xz * 1.15;
              vec2 rId = floor(rCell);
              vec2 rUv = fract(rCell) - 0.5;
              float rSeed = hash21(rId + 31.0);
              float rPhase = fract(uTime * 1.35 + rSeed * 6.0);
              vec2 rOff = (vec2(hash21(rId + 7.0), hash21(rId + 19.0)) - 0.5) * 0.45;
              float rDist = length(rUv - rOff);
              float ring = smoothstep(0.032, 0.0, abs(rDist - rPhase * 0.42)) * (1.0 - rPhase);
              puddleDeep = mix(puddleDeep, vec3(0.92, 0.96, 1.0), ring * 0.52 * rainOnly);

              color = mix(color, puddleDeep, waterMask * rainOnly);
            }
          }
        }

        // Destello de relámpago iluminando brevemente el terreno y las pozas
        color += baseCol * vec3(0.32, 0.38, 0.48) * uLightning;

        float dist = length(vWorldPos - cameraPosition);
        float fogNear = mix(54.0, 6.0, uFogDensity);
        float fogFar = mix(155.0, 34.0, uFogDensity);
        float fog = smoothstep(fogNear, fogFar, dist);
        color = mix(color, uFogColor, fog * mix(0.85, 0.96, uFogDensity));

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}

export function applyTerrainPreset(material, preset) {
  material.uniforms.uSunDir.value.copy(preset.sunDir);
  material.uniforms.uSunColor.value.copy(preset.sunColor);
  material.uniforms.uShadowTint.value.copy(preset.shadowTint);
  material.uniforms.uFogColor.value.copy(preset.fogColor);
}
