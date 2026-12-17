import * as THREE from 'three';
import { SEA_LEVEL } from '../world/TerrainBuilder.js';

/**
 * Material estilizado luminoso para el mar veraniego estilo Summer Afternoon / Ghibli:
 * - Paleta celeste pastel luminosa (turquesa claro en orilla -> azul cielo suave -> reflejo cálido en horizonte)
 * - Destellos horizontales finos y brillantes de sol bailando sobre el agua
 * - Espuma blanca suave y limpia lamiendo la arena dorada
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
      uCloudMid: { value: preset.cloudMid.clone() },
      uShallowColor: { value: new THREE.Color(0.58, 0.86, 0.90) }, // Aguamarina pastel claro en orilla
      uMidColor: { value: new THREE.Color(0.46, 0.76, 0.92) },     // Celeste luminoso Summer Afternoon
      uDeepColor: { value: new THREE.Color(0.40, 0.69, 0.89) },    // Azul cielo suave mar adentro
      uFoamColor: { value: new THREE.Color(0.99, 0.98, 0.95) },
    },
    vertexShader: /* glsl */ `
      attribute float aWaterDepth;

      uniform float uTime;

      varying vec3 vWorldPos;
      varying float vDepth;

      void main() {
        vec3 pos = position;
        // Ondulación muy suave mar adentro (orilla tranquila)
        float swellMask = smoothstep(0.0, 2.0, aWaterDepth);
        float wave = sin(pos.x * 0.14 + uTime * 1.1) * 0.045
                   + cos(pos.z * 0.12 - uTime * 0.9) * 0.035;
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
      uniform vec3 uCloudMid;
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
        // 1) Gradiente luminoso pastel: aguamarina claro -> celeste veraniego -> azul cielo suave
        float nCoast = (vnoise(vWorldPos.xz * 0.22 + vec2(uTime * 0.10, -uTime * 0.07)) - 0.5) * 0.22;
        float d = max(0.0, vDepth + nCoast);

        vec3 waterCol = mix(uShallowColor, uMidColor, smoothstep(0.35, 1.75, d));
        waterCol = mix(waterCol, uDeepColor, smoothstep(2.0, 4.5, d));

        // Reflejo cálido pastel del cielo y nubes hacia la dirección del sol (como en la foto)
        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        float sunAlign = max(dot(normalize(vec3(viewDir.x, 0.0, viewDir.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0);
        float horizonGlow = smoothstep(25.0, 150.0, length(vWorldPos - cameraPosition)) * pow(sunAlign, 2.2);
        waterCol = mix(waterCol, mix(uFogColor, uCloudMid, 0.45), horizonGlow * 0.52);

        // 2) Trazos horizontales finos y brillantes de luz sobre las olas (estilo Summer Afternoon)
        vec2 dashUv1 = vWorldPos.xz * vec2(0.18, 0.95) + vec2(uTime * 0.16, -uTime * 0.28);
        vec2 dashUv2 = vWorldPos.xz * vec2(0.32, 1.55) + vec2(-uTime * 0.12, -uTime * 0.22);
        float n1 = vnoise(dashUv1);
        float n2 = vnoise(dashUv2);
        float shimmer = smoothstep(0.67, 0.79, n1 * 0.58 + n2 * 0.42);
        waterCol = mix(waterCol, uFoamColor, shimmer * 0.55);

        // 3) Espuma blanca delicada y limpia en el borde de la arena
        float foamEdge = 1.0 - smoothstep(0.02, 0.26, d);
        float waveRing = sin(d * 6.0 - uTime * 1.9 + n1 * 2.2);
        float secondaryFoam = smoothstep(0.80, 0.93, waveRing) * (1.0 - smoothstep(0.28, 1.35, d));
        float foam = clamp(foamEdge * 0.92 + secondaryFoam * 0.55, 0.0, 1.0);
        waterCol = mix(waterCol, uFoamColor, foam);

        // 4) Chispas solares horizontales hacia el sol
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(vec3(0.0, 1.0, 0.0), H), 0.0), 28.0);
        float glint = smoothstep(0.58, 0.78, vnoise(vWorldPos.xz * vec2(0.45, 2.1) + vec2(uTime * 0.35, -uTime * 0.25)));
        waterCol = mix(waterCol, uFoamColor * uSunColor, clamp(spec * (0.35 + 0.75 * glint), 0.0, 0.85));

        // 5) Fundido suave hacia la bruma celeste-crema del horizonte
        float camDist = length(vWorldPos - cameraPosition);
        float fog = smoothstep(75.0, 240.0, camDist);
        vec3 color = mix(waterCol, uFogColor, fog * 0.94);

        // Transición ultra limpia con la arena húmeda
        float alpha = smoothstep(-0.04, 0.10, vDepth);
        gl_FragColor = vec4(color, max(alpha, foam * 0.85));
      }
    `,
  });
}

export function applySeaPreset(material, preset) {
  material.uniforms.uSunDir.value.copy(preset.sunDir);
  material.uniforms.uSunColor.value.copy(preset.sunColor);
  material.uniforms.uFogColor.value.copy(preset.fogColor);
  material.uniforms.uCloudMid.value.copy(preset.cloudMid);
}

/**
 * Construye la malla oceánica extendida hasta el horizonte (560x560m)
 * con el atributo por vértice aWaterDepth = SEA_LEVEL - terrainHeight(x, z).
 */
export function buildSeaGeometry(getTerrainHeight) {
  const size = 560;
  const segs = 140;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const depths = new Float32Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, SEA_LEVEL);
    const th = getTerrainHeight(x, z);
    depths[i] = SEA_LEVEL - th;
  }

  geo.setAttribute('aWaterDepth', new THREE.BufferAttribute(depths, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}
