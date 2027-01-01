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

      void main() {
        vec3 albedo = uBaseColor;
        if (uHasMap > 0.5) {
          // texture2D sobre una textura SRGBColorSpace (GLTFLoader) ya entrega color en espacio lineal
          vec3 texCol = texture2D(uMap, vUv).rgb;
          // Levantar solo sombras muy oscuras en espacio lineal (0.035 lineal ≈ 0.21 sRGB, sin lavar tonos medios)
          texCol = max(texCol, vec3(0.035));
          // Mantener fidelidad cromática gouache con un toque muy sutil de viveza
          float luma = dot(texCol, vec3(0.2126, 0.7152, 0.0722));
          texCol = mix(vec3(luma), texCol, 1.06);
          albedo = texCol * uBaseColor;
        }

        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        float ndotl = dot(N, L);
        float shadow = calcRoundedDirectionalShadow();

        // 3 bandas suaves tipo gouache Studio Ghibli (respetando los colores originales de la textura)
        float w = max(fwidth(ndotl), 0.025);
        float midBand = smoothstep(-0.12 - w, -0.12 + w, ndotl);
        float litBand = min(smoothstep(0.18 - w, 0.18 + w, ndotl), shadow);

        vec3 darkCol = albedo * mix(uShadowTint, vec3(0.56, 0.62, 0.72), 0.50);
        vec3 midCol  = albedo * mix(vec3(0.88, 0.87, 0.86), uSunColor, 0.25);
        vec3 litCol  = albedo * mix(vec3(1.0), uSunColor, 0.35) * 1.04;

        vec3 color = mix(darkCol, midCol, midBand);
        color = mix(color, litCol, litBand);
        color += albedo * vec3(0.22, 0.28, 0.38) * uLightning;

        if (uUseFog > 0.5) {
          float dist = length(vWorldPos - cameraPosition);
          float fogNear = mix(54.0, 6.0, uFogDensity);
          float fogFar = mix(165.0, 34.0, uFogDensity);
          float fog = smoothstep(fogNear, fogFar, dist);
          color = mix(color, uFogColor, fog * mix(0.85, 0.94, uFogDensity));
        }

        gl_FragColor = vec4(color, uOpacity);
        // Convertir correctamente de espacio lineal a sRGB de salida (evita colores oscuros/quemados en .glb)
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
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
      mapTex.colorSpace = THREE.SRGBColorSpace;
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
