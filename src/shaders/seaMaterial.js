import * as THREE from 'three';
import { SEA_LEVEL } from '../world/TerrainBuilder.js';

/**
 * Material estilizado cel-shaded para el mar veraniego (estilo Summer Afternoon / Ghibli):
 * - Agua turquesa cristalina en la orilla -> azul cerúleo luminoso mar adentro
 * - Bandas de espuma blanca animadas lamiendo la costa según la profundidad exacta (aWaterDepth)
 * - Destellos suaves de sol y pinceladas de olas deslizándose con el viento
 */
export function createSeaMaterial(preset) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: preset.sunDir.clone() },
      uSunColor: { value: preset.sunColor.clone() },
      uFogColor: { value: preset.fogColor.clone() },
      uShallowColor: { value: new THREE.Color(0.36, 0.79, 0.80) },
      uMidColor: { value: new THREE.Color(0.20, 0.58, 0.83) },
      uDeepColor: { value: new THREE.Color(0.16, 0.45, 0.74) },
      uFoamColor: { value: new THREE.Color(0.98, 0.98, 0.95) },
    },
    vertexShader: /* glsl */ `
      attribute float aWaterDepth;

      uniform float uTime;

      varying vec3 vWorldPos;
      varying float vDepth;

      void main() {
        vec3 pos = position;
        // Ondulación muy sutil mar adentro (calma en la orilla)
        float swellMask = smoothstep(0.0, 2.2, aWaterDepth);
        float wave = sin(pos.x * 0.14 + uTime * 1.15) * 0.055
                   + cos(pos.z * 0.12 - uTime * 0.95) * 0.045;
        pos.y += wave * swellMask;

        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vWorldPos = worldPos.xyz;
        vDepth = aWaterDepth;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      varying vec3 vWorldPos;
      varying float vDepth;

      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform vec3 uShallowColor;
      uniform vec3 uMidColor;
      uniform vec3 uDeepColor;
      uniform vec3 uFoamColor;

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
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        // 1) Bandas limpias de profundidad: turquesa costero -> azul verano -> azul profundo
        float nCoast = (vnoise(vWorldPos.xz * 0.22 + vec2(uTime * 0.12, -uTime * 0.08)) - 0.5) * 0.25;
        float d = max(0.0, vDepth + nCoast);

        vec3 waterCol = mix(uShallowColor, uMidColor, smoothstep(0.45, 1.85, d));
        waterCol = mix(waterCol, uDeepColor, smoothstep(2.2, 4.2, d));

        // 2) Pinceladas suaves de olas deslizándose por el mar
        vec2 waveUv1 = vWorldPos.xz * vec2(0.24, 0.58) + vec2(uTime * 0.22, -uTime * 0.35);
        vec2 waveUv2 = vWorldPos.xz * vec2(0.42, 0.85) + vec2(-uTime * 0.16, -uTime * 0.26);
        float w1 = vnoise(waveUv1);
        float w2 = vnoise(waveUv2);
        float ripple = smoothstep(0.68, 0.78, w1 * 0.6 + w2 * 0.4);
        waterCol = mix(waterCol, mix(waterCol, uFoamColor, 0.42), ripple * 0.45);

        // 3) Espuma blanca estilizada lamiendo la orilla (2 líneas de espuma ondulantes)
        float foamEdge = 1.0 - smoothstep(0.02, 0.32, d);
        float waveRing = sin(d * 6.5 - uTime * 2.1 + w1 * 2.4);
        float secondaryFoam = smoothstep(0.76, 0.90, waveRing) * (1.0 - smoothstep(0.35, 1.65, d));
        float foam = clamp(foamEdge + secondaryFoam * 0.72, 0.0, 1.0);
        waterCol = mix(waterCol, uFoamColor, foam);

        // 4) Destellos solares estilo anime sobre el agua mirando hacia el sol
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(vec3(0.0, 1.0, 0.0), H), 0.0), 42.0);
        float sparkle = smoothstep(0.55, 0.76, vnoise(vWorldPos.xz * 0.9 + vec2(uTime * 0.4, -uTime * 0.3)));
        waterCol += uSunColor * spec * (0.45 + 0.65 * sparkle);

        // 5) Fundido suave hacia el horizonte veraniego
        float camDist = length(vWorldPos - cameraPosition);
        float fog = smoothstep(68.0, 235.0, camDist);
        vec3 color = mix(waterCol, uFogColor, fog * 0.92);

        // Borde ultra limpio justo al tocar la arena
        float alpha = smoothstep(-0.04, 0.08, vDepth);
        gl_FragColor = vec4(color, max(alpha, foam * 0.9));
      }
    `,
  });
}

export function applySeaPreset(material, preset) {
  material.uniforms.uSunDir.value.copy(preset.sunDir);
  material.uniforms.uSunColor.value.copy(preset.sunColor);
  material.uniforms.uFogColor.value.copy(preset.fogColor);
}

/**
 * Construye la malla del océano (580x580m) precalculando la profundidad exacta
 * del terreno en cada vértice para generar turquesa costero y espuma de orilla.
 */
export function buildSeaGeometry(getTerrainHeight) {
  const size = 560;
  const segs = 140;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI * 0.5);
  geo.translate(0, SEA_LEVEL, 0);

  const pos = geo.attributes.position;
  const depths = new Float32Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    // Fuera del área del terreno el fondo marino es profundo (4.2m)
    const inTerrain = Math.abs(x) < 92 && Math.abs(z) < 92;
    const h = inTerrain ? getTerrainHeight(x, z) : -4.2;
    depths[i] = SEA_LEVEL - h;
  }

  geo.setAttribute('aWaterDepth', new THREE.BufferAttribute(depths, 1));
  return geo;
}
