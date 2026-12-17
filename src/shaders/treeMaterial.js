import * as THREE from 'three';
import { SURFACE_COLORS } from '../core/palette.js';

/**
 * Material cel-shaded frondoso para copas de árboles estilo Summer Afternoon:
 * 3 bandas planas y pulidas (sin degradados), normales geométricas mezcladas para crestas nítidas,
 * oclusión ambiental en hendiduras Voronoi y suave balanceo con la brisa.
 */
export function createTreeCanopyMaterial(preset, colors = null) {
  const lit = colors?.lit ?? SURFACE_COLORS.treeLit;
  const mid = colors?.mid ?? SURFACE_COLORS.treeMid;
  const dark = colors?.dark ?? SURFACE_COLORS.treeDark;

  return new THREE.ShaderMaterial({
    lights: true,
    side: THREE.DoubleSide,
    shadowSide: THREE.DoubleSide,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.lights,
      {
        uTime: { value: 0 },
        uSunDir: { value: preset.sunDir.clone() },
        uSunColor: { value: preset.sunColor.clone() },
        uFogColor: { value: preset.fogColor.clone() },
        uTreeLit: { value: lit.clone() },
        uTreeMid: { value: mid.clone() },
        uTreeDark: { value: dark.clone() },
        uSnowAmount: { value: 0 },
        uWindStrength: { value: 0.15 },
        uFogDensity: { value: 0 },
        uLightning: { value: 0 },
      },
    ]),
    vertexShader: /* glsl */ `
      #define HAS_NORMAL
      #include <common>
      #include <shadowmap_pars_vertex>

      attribute float aHeightFactor;
      attribute float aColorVar;
      attribute float aCreviceAO;

      uniform float uTime;
      uniform float uWindStrength;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vHeightFactor;
      varying float vColorVar;
      varying float vCreviceAO;

      void main() {
        vec3 pos = position;
        // Brisa veraniega o ráfagas fuertes en la copa
        float windSpeed = mix(1.25, 3.8, uWindStrength);
        float swayPhase = uTime * windSpeed + pos.x * 0.28 + pos.z * 0.24;
        float gust = sin(uTime * (windSpeed * 0.55) - pos.x * 0.08) * 0.5 + 0.5;
        float amp = mix(0.035, 0.22, uWindStrength) + mix(0.045, 0.28, uWindStrength) * aHeightFactor;
        pos.x += (sin(swayPhase) + gust * uWindStrength * 0.85) * amp;
        pos.z += cos(swayPhase * 0.8) * amp * 0.7;

        vec3 transformedNormal = normalize(normalMatrix * normal);
        vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
        vec4 mvPosition = viewMatrix * worldPosition;

        vWorldPos = worldPosition.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vHeightFactor = aHeightFactor;
        vColorVar = aColorVar;
        vCreviceAO = aCreviceAO;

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
      varying float vHeightFactor;
      varying float vColorVar;
      varying float vCreviceAO;

      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform vec3 uTreeLit;
      uniform vec3 uTreeMid;
      uniform vec3 uTreeDark;
      uniform float uSnowAmount;
      uniform float uFogDensity;
      uniform float uLightning;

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
          float rounded = smoothstep(0.46, 0.54, raw);
          vec2 edge = smoothstep(0.02, 0.12, proj.xy) * smoothstep(0.02, 0.12, 1.0 - proj.xy);
          shadow = mix(1.0, rounded, edge.x * edge.y);
        #endif
        return shadow;
      }

      void main() {
        // Desvanecimiento por franjas horizontales al acercarse o atravesar el follaje
        float camDist = length(vWorldPos - cameraPosition);
        float fade = smoothstep(0.65, 2.6, camDist);
        if (fade < 0.999) {
          float stripe = fract(gl_FragCoord.y * 0.22);
          if (stripe > fade) discard;
        }

        vec3 flatN = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
        if (!gl_FrontFacing) flatN = -flatN;
        vec3 N = normalize(mix(normalize(vWorldNormal), flatN, 0.70));
        float ndotl = dot(N, uSunDir);
        float shadow = calcRoundedDirectionalShadow();

        // Combinar orientación solar, altura en la copa y oclusión en pliegues Voronoi
        float crevice = mix(0.54, 1.10, vCreviceAO);
        float shadeVal = (ndotl * 0.80 + 0.20 * vHeightFactor) * crevice;

        // 3 bandas cel-shaded completamente pulidas y parejas (sin degradados)
        float w = max(fwidth(shadeVal), 0.008);
        float midBand = smoothstep(0.00 - w, 0.00 + w, shadeVal);
        float litRaw  = smoothstep(0.34 - w, 0.34 + w, shadeVal);
        float litBand = min(litRaw, shadow);

        vec3 tint = vec3(1.0 + (vColorVar - 0.5) * 0.12, 1.0 + (vColorVar - 0.5) * 0.09, 1.0);
        vec3 darkCol = uTreeDark * tint;
        vec3 midCol  = uTreeMid * tint;
        vec3 litCol  = uTreeLit * tint * mix(vec3(1.0), uSunColor, 0.45);

        vec3 color = mix(darkCol, midCol, midBand);
        color = mix(color, litCol, litBand);

        // Nieve cel-shaded limpia sobre las caras superiores de la copa (árboles y pinos)
        if (uSnowAmount > 0.001) {
          float snowSignal = N.y * 0.82 + vHeightFactor * 0.24;
          float sw = max(fwidth(snowSignal), 0.012);
          float snowThresh = mix(0.95, 0.34, uSnowAmount);
          float snowCap = smoothstep(snowThresh - sw, snowThresh + sw, snowSignal) * uSnowAmount;

          vec3 snowLit = vec3(0.95, 0.97, 1.00) * mix(vec3(1.0), uSunColor, 0.32);
          vec3 snowMid = vec3(0.84, 0.90, 0.96);
          vec3 snowDark = vec3(0.69, 0.79, 0.90);
          vec3 snowCol = mix(snowDark, snowMid, midBand);
          snowCol = mix(snowCol, snowLit, litBand);
          color = mix(color, snowCol, snowCap);
        }

        color += vec3(0.20, 0.26, 0.34) * uLightning;

        float dist = length(vWorldPos - cameraPosition);
        float fogNear = mix(46.0, 5.0, uFogDensity);
        float fogFar = mix(126.0, 32.0, uFogDensity);
        float fog = smoothstep(fogNear, fogFar, dist);
        color = mix(color, uFogColor, fog * mix(0.85, 0.96, uFogDensity));

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}

/**
 * Material cel-shaded limpio de 2 bandas para troncos y ramas orgánicas.
 */
export function createTreeTrunkMaterial(preset) {
  return new THREE.ShaderMaterial({
    lights: true,
    shadowSide: THREE.DoubleSide,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.lights,
      {
        uSunDir: { value: preset.sunDir.clone() },
        uSunColor: { value: preset.sunColor.clone() },
        uFogColor: { value: preset.fogColor.clone() },
        uTrunkLit: { value: SURFACE_COLORS.trunkLit.clone() },
        uTrunkDark: { value: SURFACE_COLORS.trunkDark.clone() },
        uFogDensity: { value: 0 },
        uLightning: { value: 0 },
      },
    ]),
    vertexShader: /* glsl */ `
      #define HAS_NORMAL
      #include <common>
      #include <shadowmap_pars_vertex>

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec3 transformedNormal = normalize(normalMatrix * normal);
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vec4 mvPosition = viewMatrix * worldPosition;

        vWorldPos = worldPosition.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);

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

      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform vec3 uTrunkLit;
      uniform vec3 uTrunkDark;
      uniform float uFogDensity;
      uniform float uLightning;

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
          float rounded = smoothstep(0.46, 0.54, raw);
          vec2 edge = smoothstep(0.02, 0.12, proj.xy) * smoothstep(0.02, 0.12, 1.0 - proj.xy);
          shadow = mix(1.0, rounded, edge.x * edge.y);
        #endif
        return shadow;
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        float ndotl = dot(N, uSunDir);
        float shadow = calcRoundedDirectionalShadow();

        float w = max(fwidth(ndotl), 0.012);
        float litBand = min(smoothstep(0.12 - w, 0.12 + w, ndotl), shadow);

        vec3 color = mix(uTrunkDark, uTrunkLit * uSunColor, litBand);
        color += vec3(0.20, 0.24, 0.30) * uLightning;

        float dist = length(vWorldPos - cameraPosition);
        float fogNear = mix(46.0, 5.0, uFogDensity);
        float fogFar = mix(126.0, 32.0, uFogDensity);
        float fog = smoothstep(fogNear, fogFar, dist);
        color = mix(color, uFogColor, fog * mix(0.85, 0.96, uFogDensity));

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}

/**
 * Material cel-shaded oscuro dedicado a pinos y coníferas de bosque profundo.
 */
export function createPineCanopyMaterial(preset) {
  return createTreeCanopyMaterial(preset, {
    lit: SURFACE_COLORS.pineLit,
    mid: SURFACE_COLORS.pineMid,
    dark: SURFACE_COLORS.pineDark,
  });
}

/**
 * Material para líneas dibujadas a mano sobre pinos:
 * sincroniza el mismo balanceo de brisa (uTime + aHeightFactor) en el follaje
 * mientras mantiene firmes las líneas de corteza del tronco (aSwayMask = 0).
 */
export function createPineInkLineMaterial(preset, {
  color = 0x0a1c19,
  opacity = 0.56,
} = {}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uFogColor: { value: preset.fogColor.clone() },
    },
    vertexShader: /* glsl */ `
      attribute float aHeightFactor;
      attribute float aSwayMask;
      uniform float uTime;
      varying float vDist;

      void main() {
        vec3 pos = position;
        if (aSwayMask > 0.5) {
          float swayPhase = uTime * 1.35 + pos.x * 0.28 + pos.z * 0.24;
          float amp = (0.04 + 0.055 * aHeightFactor);
          pos.x += sin(swayPhase) * amp;
          pos.z += cos(swayPhase * 0.8) * amp * 0.7;
        }
        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vDist = length(worldPos.xyz - cameraPosition);
        vec4 clipPos = projectionMatrix * viewMatrix * worldPos;
        // Pequeño sesgo hacia cámara para evitar z-fighting sobre las agujas
        clipPos.z -= 0.0012 * clipPos.w;
        gl_Position = clipPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform vec3 uFogColor;
      varying float vDist;

      void main() {
        float fog = smoothstep(46.0, 126.0, vDist);
        vec3 col = mix(uColor, uFogColor, fog * 0.85);
        float alpha = uOpacity * (1.0 - fog * 0.75);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export function applyTreePresets(canopyMat, trunkMat, preset) {
  if (canopyMat) {
    canopyMat.uniforms.uSunDir.value.copy(preset.sunDir);
    canopyMat.uniforms.uSunColor.value.copy(preset.sunColor);
    canopyMat.uniforms.uFogColor.value.copy(preset.fogColor);
  }
  if (trunkMat) {
    trunkMat.uniforms.uSunDir.value.copy(preset.sunDir);
    trunkMat.uniforms.uSunColor.value.copy(preset.sunColor);
    trunkMat.uniforms.uFogColor.value.copy(preset.fogColor);
  }
}

