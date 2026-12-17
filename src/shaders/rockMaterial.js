import * as THREE from 'three';

/**
 * Material cel-shaded limpio para rocas estilo Summer Afternoon:
 * al combinarse con normales suaves sobre caras talladas, toda la zona iluminada
 * se funde en una superficie crema continua sin cortes triangulares.
 */
export function createRockMaterial(preset) {
  return new THREE.ShaderMaterial({
    lights: true,
    vertexColors: true,
    shadowSide: THREE.DoubleSide,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.lights,
      {
        uSunDir: { value: preset.sunDir.clone() },
        uSunColor: { value: preset.sunColor.clone() },
        uShadowTint: { value: preset.shadowTint.clone() },
        uFogColor: { value: preset.fogColor.clone() },
        uSnowAmount: { value: 0 },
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
        vec3 N = normalize(vWorldNormal);
        float ndotl = dot(N, uSunDir);
        float shadow = calcRoundedDirectionalShadow();

        // 3 bandas cel-shaded limpias y parejas que abrazan los planos amplios de la roca
        float w = max(fwidth(ndotl), 0.012);
        float midBand = smoothstep(-0.10 - w, -0.10 + w, ndotl);
        float litBand = min(smoothstep(0.22 - w, 0.22 + w, ndotl), shadow);

        // Tono sombra cálido-piedra, tono medio beige suave y cara iluminada crema luminosa
        vec3 darkCol = vRockColor * mix(uShadowTint, vec3(0.56, 0.54, 0.50), 0.65);
        vec3 midCol  = vRockColor * vec3(0.84, 0.81, 0.76) * uSunColor;
        vec3 litCol  = vRockColor * uSunColor * 1.04;

        vec3 baseShade = mix(darkCol, midCol, midBand);
        vec3 color = mix(baseShade, litCol, litBand);

        // Manto limpio de nieve cel-shaded sobre las caras superiores de las rocas
        if (uSnowAmount > 0.001) {
          float gentleEdge = sin(vWorldPos.x * 1.4 + vWorldPos.z * 1.2) * 0.035;
          float snowSignal = N.y + gentleEdge;
          float sw = max(fwidth(snowSignal), 0.014);
          float snowThresh = mix(0.98, 0.52, uSnowAmount);
          float snowCap = smoothstep(snowThresh - sw, snowThresh + sw, snowSignal) * uSnowAmount;

          vec3 snowLit = vec3(0.95, 0.97, 1.00) * mix(vec3(1.0), uSunColor, 0.30);
          vec3 snowMid = vec3(0.84, 0.90, 0.96);
          vec3 snowDark = vec3(0.69, 0.79, 0.90);
          vec3 snowCol = mix(snowDark, snowMid, midBand);
          snowCol = mix(snowCol, snowLit, litBand);
          color = mix(color, snowCol, snowCap);
        }

        color += vec3(0.26, 0.31, 0.40) * uLightning;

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

export function applyRockPreset(material, preset) {
  material.uniforms.uSunDir.value.copy(preset.sunDir);
  material.uniforms.uSunColor.value.copy(preset.sunColor);
  material.uniforms.uShadowTint.value.copy(preset.shadowTint);
  material.uniforms.uFogColor.value.copy(preset.fogColor);
}
