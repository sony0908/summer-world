import * as THREE from 'three';
import { LIGHTING_PRESETS } from '../core/palette.js';
import { createSketchLines } from './sketchEdges.js';

/**
 * Estilizador Ghibli Gouache unificado para cualquier modelo .glb / .gltf / .obj
 * (modelos generados en Google Colab con Hunyuan3D-2, escaneos o props externos).
 * Sigue exactamente el Protocolo A de la skill juegos-ghibli:
 * - 3 bandas planas antialiasadas (luz solar cálida + sombra azul-petróleo, nunca negro).
 * - Levanta sombras oscuras capturadas en textura (>= 0.20) y armoniza saturación gouache.
 * - Contornos dibujados a mano selectivos (createSketchLines) en mallas rígidas.
 * - Compatible con SkinnedMesh, MorphTargets, clima, noche y opacidad para calcar en Sketch3D.
 */
export function createGhibliTexturedCelMaterial(
  preset = LIGHTING_PRESETS[0],
  mapTexture = null,
  baseColor = new THREE.Color(0.88, 0.85, 0.80),
  { opacity = 1.0, useFog = true } = {}
) {
  const safePreset = preset || LIGHTING_PRESETS[0];
  const mat = new THREE.ShaderMaterial({
    lights: true,
    side: THREE.DoubleSide,
    transparent: opacity < 0.99,
    depthWrite: opacity >= 0.95,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.lights,
      {
        uMap: { value: mapTexture || null },
        uHasMap: { value: mapTexture ? 1.0 : 0.0 },
        uBaseColor: { value: baseColor.clone() },
        uSunDir: { value: safePreset.sunDir.clone() },
        uSunColor: { value: safePreset.sunColor.clone() },
        uShadowTint: { value: safePreset.shadowTint.clone() },
        uFogColor: { value: safePreset.fogColor.clone() },
        uFogDensity: { value: 0.0 },
        uUseFog: { value: useFog ? 1.0 : 0.0 },
        uLightning: { value: 0.0 },
        uOpacity: { value: THREE.MathUtils.clamp(opacity, 0.05, 1.0) },
      },
    ]),
    vertexShader: /* glsl */ `
      #define HAS_NORMAL
      #include <common>
      #include <morphtarget_pars_vertex>
      #include <skinning_pars_vertex>
      #include <shadowmap_pars_vertex>

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        vUv = uv;
        #include <beginnormal_vertex>
        #include <morphnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <defaultnormal_vertex>

        #include <begin_vertex>
        #include <morphtarget_vertex>
        #include <skinning_vertex>

        vec4 worldPosition = modelMatrix * vec4(transformed, 1.0);
        vec4 mvPosition = viewMatrix * worldPosition;
        vWorldPos = worldPosition.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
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
      varying vec2 vUv;

      uniform sampler2D uMap;
      uniform float uHasMap;
      uniform vec3 uBaseColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uShadowTint;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uUseFog;
      uniform float uLightning;
      uniform float uOpacity;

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

      // Filtro Kuwahara rápido (4 cuadrantes de 2x2 = 16 muestras): borra moteado sucio conservando bordes nítidos
      vec3 kuwaharaSample(sampler2D tex, vec2 uv, vec2 r) {
        vec3 m0 = vec3(0.0), s0 = vec3(0.0);
        vec3 m1 = vec3(0.0), s1 = vec3(0.0);
        vec3 m2 = vec3(0.0), s2 = vec3(0.0);
        vec3 m3 = vec3(0.0), s3 = vec3(0.0);

        for (int j = 0; j < 2; j++) {
          for (int i = 0; i < 2; i++) {
            vec2 off = vec2(float(i), float(j)) * r;
            vec3 c0 = texture2D(tex, uv + vec2(-off.x, -off.y)).rgb;
            vec3 c1 = texture2D(tex, uv + vec2( off.x, -off.y)).rgb;
            vec3 c2 = texture2D(tex, uv + vec2(-off.x,  off.y)).rgb;
            vec3 c3 = texture2D(tex, uv + vec2( off.x,  off.y)).rgb;
            m0 += c0; s0 += c0 * c0;
            m1 += c1; s1 += c1 * c1;
            m2 += c2; s2 += c2 * c2;
            m3 += c3; s3 += c3 * c3;
          }
        }

        m0 *= 0.25; s0 = abs(s0 * 0.25 - m0 * m0);
        m1 *= 0.25; s1 = abs(s1 * 0.25 - m1 * m1);
        m2 *= 0.25; s2 = abs(s2 * 0.25 - m2 * m2);
        m3 *= 0.25; s3 = abs(s3 * 0.25 - m3 * m3);

        float v0 = s0.r + s0.g + s0.b;
        float v1 = s1.r + s1.g + s1.b;
        float v2 = s2.r + s2.g + s2.b;
        float v3 = s3.r + s3.g + s3.b;

        vec3 best = m0;
        float minV = v0;
        if (v1 < minV) { minV = v1; best = m1; }
        if (v2 < minV) { minV = v2; best = m2; }
        if (v3 < minV) { best = m3; }
        return best;
      }

      void main() {
        // uBaseColor llega como THREE.Color (lineal); convertir a sRGB para igualar celPropMaterial.js
        vec3 baseSrgb = pow(max(uBaseColor, vec3(0.0)), vec3(1.0 / 2.2));
        vec3 albedo = baseSrgb;

        if (uHasMap > 0.5) {
          // Aplanado pictórico Kuwahara: convierte ruido/óxido de Hunyuan3D-Paint en manchas planas limpias
          vec2 rad = clamp(fwidth(vUv) * 2.4, vec2(0.0016), vec2(0.0065));
          vec3 texCol = kuwaharaSample(uMap, vUv, rad);

          // Simplificación suave de luminancia hacia planos gouache (sin banding brusco)
          texCol = pow(max(texCol, vec3(0.001)), vec3(0.88));
          texCol = mix(texCol, max(texCol, vec3(0.25)), 0.85);
          float luma = dot(texCol, vec3(0.299, 0.587, 0.114));
          float qLuma = floor(luma * 7.0 + 0.5) / 7.0;
          texCol *= mix(1.0, (qLuma + 0.001) / (luma + 0.001), 0.38);
          texCol = mix(vec3(luma), texCol, 1.15);
          albedo = clamp(texCol * baseSrgb, 0.0, 1.0);
        }

        vec3 N = normalize(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 L = normalize(uSunDir);
        float ndotl = dot(N, L);
        float shadow = calcRoundedDirectionalShadow();

        // Mismas 2 bandas limpias que celPropMaterial.js (calza exacto con rocas, casas y árboles)
        float w = max(fwidth(ndotl), 0.015);
        float litBand = min(smoothstep(0.10 - w, 0.10 + w, ndotl), shadow);

        vec3 shadowCol = albedo * mix(uShadowTint, vec3(0.66, 0.68, 0.74), 0.45);
        vec3 litCol    = albedo * mix(vec3(1.0), uSunColor, 0.55) * 1.04;
        vec3 color     = mix(shadowCol, litCol, litBand);
        color += albedo * vec3(0.22, 0.28, 0.38) * uLightning;

        if (uUseFog > 0.5) {
          float dist = length(vWorldPos - cameraPosition);
          float fogNear = mix(54.0, 6.0, uFogDensity);
          float fogFar = mix(165.0, 34.0, uFogDensity);
          float fog = smoothstep(fogNear, fogFar, dist);
          color = mix(color, uFogColor, fog * mix(0.85, 0.94, uFogDensity));
        }

        gl_FragColor = vec4(color, uOpacity);
      }
    `,
  });
  return mat;
}

/**
 * Normaliza un modelo 3D importado (apoyado en y = 0, centrado en XZ, tamaño objetivo)
 * y aplica el shader cel-shaded gouache + líneas dibujadas a mano (opcionales en rígidos).
 */
export function stylizeGlbToGhibli(
  objRoot,
  {
    preset = LIGHTING_PRESETS[0],
    targetSize = 3.2,
    sketchLines = true,
    seed = 101,
    opacity = 1.0,
    useFog = false,
  } = {}
) {
  const box = new THREE.Box3().setFromObject(objRoot);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scale = targetSize / maxDim;

  const wrapper = new THREE.Group();
  objRoot.scale.multiplyScalar(scale);
  objRoot.position.set(
    -center.x * scale,
    -box.min.y * scale,
    -center.z * scale
  );
  wrapper.add(objRoot);

  const meshes = [];
  const materials = [];

  objRoot.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    const srcMat = Array.isArray(child.material) ? child.material[0] : child.material;
    const mapTex = srcMat?.map || null;
    if (mapTex) {
      // NoColorSpace para leer sRGB directo, igual que celPropMaterial.js y paperPost RenderTarget
      mapTex.colorSpace = THREE.NoColorSpace;
      mapTex.needsUpdate = true;
    }
    const baseCol = srcMat?.color ? srcMat.color.clone() : new THREE.Color(1, 1, 1);

    const celMat = createGhibliTexturedCelMaterial(preset, mapTex, baseCol, { opacity, useFog });
    child.material = celMat;
    child.castShadow = true;
    child.receiveShadow = true;
    meshes.push(child);
    materials.push(celMat);

    // En mallas orgánicas/decimadas (>3000 triángulos, como Hunyuan3D-2), usar umbral alto (58°)
    // para no ensuciar la textura pintada con rayas de triángulos
    if (sketchLines && !child.isSkinnedMesh) {
      const triCount = child.geometry.index
        ? child.geometry.index.count / 3
        : child.geometry.attributes.position.count / 3;
      const angle = triCount > 3000 ? 58 : 32;
      child.add(createSketchLines(child.geometry, { seed, thresholdAngle: angle }));
    }
  });

  return { root: wrapper, meshes, materials };
}
