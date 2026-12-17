import * as THREE from 'three';
import { SURFACE_COLORS } from '../core/palette.js';

/**
 * Material para matitas de pasto instanciado (InstancedMesh) estilo Summer Afternoon:
 * hojas anchas y redondeadas cuya base se funde con el terreno, se mecen con el viento
 * y reciben las sombras reales de rocas y arbustos.
 */
export function createGrassMaterial(preset) {
  return new THREE.ShaderMaterial({
    lights: true,
    side: THREE.DoubleSide,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.lights,
      {
        uTime: { value: 0 },
        uSunDir: { value: preset.sunDir.clone() },
        uSunColor: { value: preset.sunColor.clone() },
        uShadowTint: { value: preset.shadowTint.clone() },
        uFogColor: { value: preset.fogColor.clone() },
        uGrassBase: { value: SURFACE_COLORS.grassBase.clone() },
        uTuftDark: { value: SURFACE_COLORS.grassTuftDark.clone() },
        uTuftLight: { value: SURFACE_COLORS.grassTuftLight.clone() },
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

      attribute float aBladeT;
      attribute float aTone;

      uniform float uTime;
      uniform float uWindStrength;

      varying vec3 vWorldPos;
      varying float vBladeT;
      varying float vTone;

      void main() {
        vec3 localPos = position;

        // Extraer posición base de la instancia para onda de viento coherente en el campo
        vec4 instOrigin = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float wSpeed = mix(1.9, 5.4, uWindStrength);
        float wAmp = mix(0.07, 0.34, uWindStrength);
        float windWave = sin(uTime * wSpeed + instOrigin.x * 0.28 + instOrigin.z * 0.22);
        float gust = cos(uTime * (wSpeed * 0.55) + instOrigin.x * 0.11 - instOrigin.z * 0.14);
        float lean = uWindStrength * 0.22;
        float bend = (windWave * wAmp + gust * (wAmp * 0.5) + lean) * aBladeT * aBladeT;

        localPos.x += bend;
        localPos.z += bend * 0.65;
        localPos.y -= abs(bend) * 0.22;

        // Usar normal hacia arriba para iluminación limpia uniforme como el terreno
        vec3 upNormal = vec3(0.0, 1.0, 0.0);
        vec3 transformedNormal = normalize(normalMatrix * upNormal);

        vec4 worldPosition = modelMatrix * instanceMatrix * vec4(localPos, 1.0);
        vec4 mvPosition = viewMatrix * worldPosition;

        vWorldPos = worldPosition.xyz;
        vBladeT = aBladeT;
        vTone = aTone;

        gl_Position = projectionMatrix * mvPosition;
        #include <shadowmap_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <packing>
      #include <shadowmap_pars_fragment>

      varying vec3 vWorldPos;
      varying float vBladeT;
      varying float vTone;

      uniform vec3 uSunColor;
      uniform vec3 uShadowTint;
      uniform vec3 uFogColor;
      uniform vec3 uGrassBase;
      uniform vec3 uTuftDark;
      uniform vec3 uTuftLight;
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
          float rounded = smoothstep(0.45, 0.55, raw);
          vec2 edge = smoothstep(0.02, 0.12, proj.xy) * smoothstep(0.02, 0.12, 1.0 - proj.xy);
          shadow = mix(1.0, rounded, edge.x * edge.y);
        #endif
        return shadow;
      }

      void main() {
        // Alterna matitas ligeramente más oscuras y más luminosas, con la base fundida al suelo
        vec3 tipCol = mix(uTuftDark, uTuftLight, vTone);
        vec3 baseCol = mix(uGrassBase, tipCol, smoothstep(0.05, 0.55, vBladeT));

        // En modo nieve el pasto se escarcha y se integra limpiamente con las colinas nevadas
        if (uSnowAmount > 0.001) {
          vec3 snowBase = vec3(0.91, 0.95, 0.99);
          vec3 snowTip  = mix(vec3(0.82, 0.89, 0.96), vec3(0.96, 0.98, 1.00), vTone);
          vec3 winterBase = mix(snowBase, snowTip, smoothstep(0.05, 0.60, vBladeT));
          baseCol = mix(baseCol, winterBase, uSnowAmount * 0.88);
        }

        float shadow = calcRoundedDirectionalShadow();
        vec3 litCol = baseCol * mix(uSunColor, vec3(1.0), uSnowAmount * 0.35) * 1.02;
        vec3 shadowMul = mix(uShadowTint, vec3(0.68, 0.78, 0.90), uSnowAmount);
        vec3 shadedCol = baseCol * shadowMul;
        vec3 color = mix(shadedCol, litCol, shadow);

        color += baseCol * vec3(0.28, 0.34, 0.44) * uLightning;

        float dist = length(vWorldPos - cameraPosition);
        float fogNear = mix(42.0, 5.0, uFogDensity);
        float fogFar = mix(118.0, 30.0, uFogDensity);
        float fog = smoothstep(fogNear, fogFar, dist);
        color = mix(color, uFogColor, fog * mix(0.85, 0.96, uFogDensity));

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}

export function applyGrassPreset(material, preset) {
  material.uniforms.uSunDir.value.copy(preset.sunDir);
  material.uniforms.uSunColor.value.copy(preset.sunColor);
  material.uniforms.uShadowTint.value.copy(preset.shadowTint);
  material.uniforms.uFogColor.value.copy(preset.fogColor);
}
