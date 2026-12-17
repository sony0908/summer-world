import * as THREE from 'three';
import { SURFACE_COLORS } from '../core/palette.js';

/**
 * Material cel-shaded frondoso para arbustos de alta resolución estilo Summer Afternoon:
 * 3 bandas marcadas en tonos verde esmeralda/petróleo + oclusión en hendiduras Voronoi + brisa.
 */
export function createBushMaterial(preset) {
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
        uBushLit: { value: SURFACE_COLORS.bushLit.clone() },
        uBushMid: { value: SURFACE_COLORS.bushMid.clone() },
        uBushDark: { value: SURFACE_COLORS.bushDark.clone() },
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
        float windSpeed = mix(1.4, 4.4, uWindStrength);
        float windAmp = mix(0.032, 0.16, uWindStrength);
        float swayPhase = uTime * windSpeed + pos.x * 0.55 + pos.z * 0.45;
        float gust = sin(uTime * (windSpeed * 0.65) - pos.x * 0.18) * 0.5 + 0.5;
        float sway = (sin(swayPhase) + gust * uWindStrength * 0.9) * windAmp * aHeightFactor;
        pos.x += sway;
        pos.z += cos(swayPhase * 0.85) * windAmp * 0.65 * aHeightFactor;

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
      uniform vec3 uBushLit;
      uniform vec3 uBushMid;
      uniform vec3 uBushDark;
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
        // Desvanecimiento por franjas horizontales al acercarse o entrar en el arbusto
        float camDist = length(vWorldPos - cameraPosition);
        float fade = smoothstep(0.55, 2.35, camDist);
        if (fade < 0.999) {
          float stripe = fract(gl_FragCoord.y * 0.22);
          if (stripe > fade) discard;
        }

        // Normal geométrica nítida mezclada con normal suave para cortes angulares pictóricos
        vec3 flatN = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
        if (!gl_FrontFacing) flatN = -flatN;
        vec3 N = normalize(mix(normalize(vWorldNormal), flatN, 0.72));
        float ndotl = dot(N, uSunDir);
        float shadow = calcRoundedDirectionalShadow();

        // Combinar luz solar + oclusión en hendiduras Voronoi en un solo valor limpio
        float crevice = mix(0.58, 1.08, vCreviceAO);
        float shadeVal = (ndotl * 0.85 + 0.15 * vHeightFactor) * crevice;

        // 3 bandas cel-shaded completamente pulidas y parejas (sin degradados)
        float w = max(fwidth(shadeVal), 0.008);
        float midBand = smoothstep(-0.02 - w, -0.02 + w, shadeVal);
        float litRaw  = smoothstep(0.32 - w, 0.32 + w, shadeVal);
        float litBand = min(litRaw, shadow);

        vec3 tint = vec3(1.0 + (vColorVar - 0.5) * 0.10, 1.0 + (vColorVar - 0.5) * 0.07, 1.0);
        vec3 darkCol = uBushDark * tint;
        vec3 midCol  = uBushMid * tint;
        vec3 litCol  = uBushLit * tint * mix(vec3(1.0), uSunColor, 0.42);

        vec3 color = mix(darkCol, midCol, midBand);
        color = mix(color, litCol, litBand);

        // Nieve cel-shaded limpia sobre las crestas superiores de los arbustos
        if (uSnowAmount > 0.001) {
          float snowSignal = N.y * 0.84 + vHeightFactor * 0.22;
          float sw = max(fwidth(snowSignal), 0.012);
          float snowThresh = mix(0.95, 0.36, uSnowAmount);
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

export function applyBushPreset(material, preset) {
  material.uniforms.uSunDir.value.copy(preset.sunDir);
  material.uniforms.uSunColor.value.copy(preset.sunColor);
  material.uniforms.uFogColor.value.copy(preset.fogColor);
}
