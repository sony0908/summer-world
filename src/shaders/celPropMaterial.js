import * as THREE from 'three';

/**
 * Material cel-shaded universal de 2 bandas limpias para arquitectura y props
 * (casas, cobertizos, palmeras, faroles, bancas) estilo Summer Afternoon.
 */
export function createCelPropMaterial(preset, { fog = true, doubleSide = false } = {}) {
  return new THREE.ShaderMaterial({
    lights: true,
    vertexColors: true,
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    shadowSide: THREE.DoubleSide,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.lights,
      {
        uSunDir: { value: preset.sunDir.clone() },
        uSunColor: { value: preset.sunColor.clone() },
        uShadowTint: { value: preset.shadowTint.clone() },
        uFogColor: { value: preset.fogColor.clone() },
        uUseFog: { value: fog ? 1.0 : 0.0 },
      },
    ]),
    vertexShader: /* glsl */ `
      #define HAS_NORMAL
      #include <common>
      #include <shadowmap_pars_vertex>

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vColor;

      void main() {
        vec3 transformedNormal = normalize(normalMatrix * normal);
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vec4 mvPosition = viewMatrix * worldPosition;

        vWorldPos = worldPosition.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vColor = color;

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
      varying vec3 vColor;

      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uShadowTint;
      uniform vec3 uFogColor;
      uniform float uUseFog;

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

        float w = max(fwidth(ndotl), 0.012);
        float litBand = min(smoothstep(0.10 - w, 0.10 + w, ndotl), shadow);

        vec3 shadowCol = vColor * mix(uShadowTint, vec3(0.62, 0.62, 0.66), 0.40);
        vec3 litCol = vColor * uSunColor * 1.03;
        vec3 color = mix(shadowCol, litCol, litBand);

        if (uUseFog > 0.5) {
          float dist = length(vWorldPos - cameraPosition);
          float fog = smoothstep(48.0, 130.0, dist);
          color = mix(color, uFogColor, fog * 0.85);
        }

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}

export function applyCelPropPreset(material, preset) {
  material.uniforms.uSunDir.value.copy(preset.sunDir);
  material.uniforms.uSunColor.value.copy(preset.sunColor);
  material.uniforms.uShadowTint.value.copy(preset.shadowTint);
  material.uniforms.uFogColor.value.copy(preset.fogColor);
}

/**
 * Helper: pinta una BufferGeometry con un color uniforme (vertex colors)
 * y la prepara no-indexada para combinarla en 1 solo mesh.
 */
export function colorizeGeometry(geo, hexOrColor) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const attr of Object.keys(g.attributes)) {
    if (attr !== 'position' && attr !== 'normal') g.deleteAttribute(attr);
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  const c = hexOrColor instanceof THREE.Color ? hexOrColor : new THREE.Color(hexOrColor);
  const count = g.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}
