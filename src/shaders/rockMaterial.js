import * as THREE from 'three';

/**
 * Material cel-shaded limpio y mate para rocas crema/marfil estilo Summer Afternoon.
 * Usa colores por vértice (vertex colors) y sombras direccionales redondeadas de Three.js.
 */
export function createRockMaterial(preset) {
  return new THREE.ShaderMaterial({
    lights: true,
    vertexColors: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.lights,
      {
        uSunDir: { value: preset.sunDir.clone() },
        uSunColor: { value: preset.sunColor.clone() },
        uShadowTint: { value: preset.shadowTint.clone() },
        uFogColor: { value: preset.fogColor.clone() },
      },
    ]),
    vertexShader: /* glsl */ `
      #define HAS_NORMAL
      #include <common>
      #include <shadowmap_pars_vertex>

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vRockColor;

      void main() {
        vec3 transformedNormal = normalize(normalMatrix * normal);
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vec4 mvPosition = viewMatrix * worldPosition;

        vWorldPos = worldPosition.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vRockColor = color;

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
      varying vec3 vRockColor;

      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uShadowTint;
      uniform vec3 uFogColor;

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
          float rounded = smoothstep(0.28, 0.72, raw);
          vec2 edge = smoothstep(0.02, 0.12, proj.xy) * smoothstep(0.02, 0.12, 1.0 - proj.xy);
          shadow = mix(1.0, rounded, edge.x * edge.y);
        #endif
        return shadow;
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        float ndotl = dot(N, uSunDir);
        float shadow = calcRoundedDirectionalShadow();

        float litBand = smoothstep(0.02, 0.14, ndotl) * shadow;
        float topBand = smoothstep(0.50, 0.66, ndotl) * shadow;

        vec3 shadowCol = vRockColor * mix(uShadowTint, vec3(0.62, 0.60, 0.57), 0.55);
        vec3 midCol    = vRockColor * uSunColor * 0.94;
        vec3 highCol   = vRockColor * uSunColor * 1.05;

        vec3 litCol = mix(midCol, highCol, topBand);
        vec3 color = mix(shadowCol, litCol, litBand);

        float dist = length(vWorldPos - cameraPosition);
        float fog = smoothstep(46.0, 126.0, dist);
        color = mix(color, uFogColor, fog * 0.85);

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}

export function applyRockPreset(material, preset) {
  material.uniforms.uSunDir.value.copy(preset.sunDir);
  material.uniforms.uSunColor.value.copy(preset.sunColor);
  material.uniforms.uShadowTint.value.copy(preset.shadowTint);
  material.uniforms.uFogColor.value.copy(preset.fogColor);
}
