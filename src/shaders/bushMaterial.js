import * as THREE from 'three';
import { SURFACE_COLORS } from '../core/palette.js';

/**
 * Material cel-shaded frondoso para arbustos de alta resolución estilo Summer Afternoon:
 * 3 bandas marcadas en tonos verde esmeralda/petróleo + oclusión en hendiduras Voronoi + brisa.
 */
export function createBushMaterial(preset) {
  return new THREE.ShaderMaterial({
    lights: true,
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

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vHeightFactor;
      varying float vColorVar;
      varying float vCreviceAO;

      void main() {
        vec3 pos = position;
        float swayPhase = uTime * 1.65 + pos.x * 0.55 + pos.z * 0.45;
        float sway = sin(swayPhase) * 0.042 * aHeightFactor;
        pos.x += sway;
        pos.z += cos(swayPhase * 0.85) * 0.028 * aHeightFactor;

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
          float rounded = smoothstep(0.36, 0.64, raw);
          vec2 edge = smoothstep(0.02, 0.12, proj.xy) * smoothstep(0.02, 0.12, 1.0 - proj.xy);
          shadow = mix(1.0, rounded, edge.x * edge.y);
        #endif
        return shadow;
      }

      void main() {
        // Normal geométrica nítida mezclada con normal suave para cortes angulares pictóricos
        vec3 flatN = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
        vec3 N = normalize(mix(normalize(vWorldNormal), flatN, 0.68));
        float ndotl = dot(N, uSunDir);
        float shadow = calcRoundedDirectionalShadow();

        // Combinar iluminación solar + altura + oclusión en hendiduras Voronoi
        float crevice = mix(0.46, 1.12, vCreviceAO);
        float heightBoost = mix(0.74, 1.08, vHeightFactor);
        float shadeVal = (ndotl * 0.84 + 0.16 * vHeightFactor) * crevice * heightBoost;

        // 3 bandas cel-shaded nítidas que resaltan cada pliegue y cresta del follaje
        float midBand = smoothstep(-0.04, 0.01, shadeVal);
        float litBand = smoothstep(0.30, 0.35, shadeVal) * shadow;

        vec3 tint = vec3(1.0 + (vColorVar - 0.5) * 0.12, 1.0 + (vColorVar - 0.5) * 0.08, 1.0);
        vec3 darkCol = uBushDark * tint;
        vec3 midCol  = uBushMid * tint;
        vec3 litCol  = uBushLit * tint * mix(vec3(1.0), uSunColor, 0.42);

        vec3 color = mix(darkCol, midCol, midBand);
        color = mix(color, litCol, litBand);

        float dist = length(vWorldPos - cameraPosition);
        float fog = smoothstep(46.0, 126.0, dist);
        color = mix(color, uFogColor, fog * 0.85);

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
