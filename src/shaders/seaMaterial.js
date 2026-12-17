import * as THREE from 'three';
import { SEA_LEVEL } from '../world/TerrainBuilder.js';

/**
 * Material estilizado luminoso para el mar veraniego estilo Summer Afternoon / Ghibli:
 * - Paleta celeste pastel luminosa (aguamarina claro en orilla -> azul cielo suave)
 * - Reflejo Fresnel real del cielo y las nubes cálidas del horizonte ondulando en el agua
 * - Movimiento vivo de marea subiendo y bajando por la playa con espuma de resaca animada
 * - Destellos horizontales finos y brillantes de sol
 */
export function createSeaMaterial(preset) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: preset.sunDir.clone() },
      uSunColor: { value: preset.sunColor.clone() },
      uSkyTop: { value: preset.skyTop.clone() },
      uSkyMid: { value: preset.skyMid.clone() },
      uSkyHorizon: { value: preset.skyHorizon.clone() },
      uFogColor: { value: preset.fogColor.clone() },
      uCloudLit: { value: preset.cloudLit.clone() },
      uCloudMid: { value: preset.cloudMid.clone() },
      uShallowColor: { value: new THREE.Color(0.58, 0.86, 0.90) },
      uMidColor: { value: new THREE.Color(0.46, 0.76, 0.92) },
      uDeepColor: { value: new THREE.Color(0.40, 0.69, 0.89) },
      uFoamColor: { value: new THREE.Color(0.99, 0.98, 0.95) },
    },
    vertexShader: /* glsl */ `
      attribute float aWaterDepth;

      uniform float uTime;

      varying vec3 vWorldPos;
      varying float vDepth;
      varying float vTideLift;

      void main() {
        vec3 pos = position;

        // Marea viva que entra y retrocede suavemente sobre la playa (~11 s de ciclo + variación costera)
        float tide = sin(uTime * 0.58) * 0.16 + sin(uTime * 0.27 + 1.1) * 0.06;
        float shoreSurge = sin(uTime * 0.92 + pos.x * 0.08 + pos.z * 0.07) * 0.045;
        float totalLift = tide + shoreSurge;

        // Oleaje suave mar adentro
        float swellMask = smoothstep(-0.15, 2.2, aWaterDepth + totalLift);
        float wave = sin(pos.x * 0.14 + uTime * 1.15) * 0.045
                   + cos(pos.z * 0.12 - uTime * 0.92) * 0.035;

        pos.y += totalLift + wave * swellMask;

        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vWorldPos = worldPos.xyz;
        vDepth = aWaterDepth;
        vTideLift = totalLift;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      varying vec3 vWorldPos;
      varying float vDepth;
      varying float vTideLift;

      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyTop;
      uniform vec3 uSkyMid;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      uniform vec3 uCloudLit;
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

      // Reflejo simplificado del cielo + nubes cálidas del horizonte en el agua
      vec3 sampleSkyReflection(vec3 reflDir) {
        float h = clamp(reflDir.y, 0.0, 1.0);
        vec3 col = mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.26, h));
        col = mix(col, uSkyTop, smoothstep(0.22, 0.78, h));

        // Reflejo suave de los bancos de nubes cálidas cerca del horizonte
        float az = atan(reflDir.x, reflDir.z) + uTime * 0.0020;
        float cloudWave = vnoise(vec2(az * 3.2, h * 9.0)) * 0.65
                        + vnoise(vec2(az * 6.5 + 4.0, h * 15.0)) * 0.35;
        float cloudBand = (1.0 - smoothstep(0.04, 0.28, h)) * smoothstep(0.42, 0.72, cloudWave);
        float sunWarm = pow(max(dot(reflDir, uSunDir) * 0.5 + 0.5, 0.0), 1.3);
        vec3 cloudRefl = mix(mix(uSkyHorizon, uCloudMid, 0.55), uCloudLit, sunWarm * 0.75);
        col = mix(col, cloudRefl, cloudBand * 0.78);

        // Columna luminosa del sol reflejada en el mar
        float sunDot = max(dot(reflDir, uSunDir), 0.0);
        col += uCloudLit * pow(sunDot, 12.0) * 0.38;
        return col;
      }

      void main() {
        // Profundidad viva con la marea subiendo y bajando por la playa
        float nCoast = (vnoise(vWorldPos.xz * 0.24 + vec2(uTime * 0.12, -uTime * 0.08)) - 0.5) * 0.18;
        float liveDepth = vDepth + vTideLift;
        float d = max(0.0, liveDepth + nCoast);

        // 1) Color base pastel del agua según profundidad
        vec3 waterCol = mix(uShallowColor, uMidColor, smoothstep(0.32, 1.75, d));
        waterCol = mix(waterCol, uDeepColor, smoothstep(2.0, 4.5, d));

        // 2) Normal de micro-olas animadas + Reflejo Fresnel del cielo y las nubes
        vec2 rUv1 = vWorldPos.xz * vec2(0.22, 0.52) + vec2(uTime * 0.18, -uTime * 0.26);
        vec2 rUv2 = vWorldPos.xz * vec2(0.38, 0.88) + vec2(-uTime * 0.14, -uTime * 0.20);
        float rn1 = vnoise(rUv1) - 0.5;
        float rn2 = vnoise(rUv2) - 0.5;
        vec3 waveN = normalize(vec3((rn1 + rn2 * 0.6) * 0.11, 1.0, (rn1 * 0.7 - rn2) * 0.11));

        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        vec3 reflDir = reflect(viewDir, waveN);
        reflDir.y = max(reflDir.y, 0.01);
        vec3 skyRefl = sampleSkyReflection(reflDir);

        float ndotv = max(dot(waveN, -viewDir), 0.0);
        float fresnel = pow(1.0 - ndotv, 2.8);
        // Más reflejo mar adentro y en ángulos rasantes; agua cristalina cerca de tus pies en la orilla
        float reflStrength = clamp(0.18 + fresnel * 0.64, 0.0, 0.78) * smoothstep(0.05, 0.65, d);
        waterCol = mix(waterCol, skyRefl, reflStrength);

        // 3) Trazos horizontales finos y brillantes de luz sobre las olas
        vec2 dashUv1 = vWorldPos.xz * vec2(0.18, 0.95) + vec2(uTime * 0.16, -uTime * 0.28);
        vec2 dashUv2 = vWorldPos.xz * vec2(0.32, 1.55) + vec2(-uTime * 0.12, -uTime * 0.22);
        float n1 = vnoise(dashUv1);
        float n2 = vnoise(dashUv2);
        float shimmer = smoothstep(0.67, 0.79, n1 * 0.58 + n2 * 0.42);
        waterCol = mix(waterCol, uFoamColor, shimmer * 0.50);

        // 4) Espuma blanca de resaca viva siguiendo la entrada y salida de la marea
        float foamLace = vnoise(vWorldPos.xz * 1.15 + vec2(uTime * 0.25, -uTime * 0.18));
        float foamEdge = (1.0 - smoothstep(0.01, 0.24, d)) * smoothstep(0.22, 0.55, foamLace + (1.0 - d * 3.5));
        float waveRing = sin(d * 6.5 - uTime * 2.0 + n1 * 2.4);
        float secondaryFoam = smoothstep(0.78, 0.92, waveRing) * (1.0 - smoothstep(0.24, 1.35, d));
        float foam = clamp(foamEdge * 0.95 + secondaryFoam * 0.58, 0.0, 1.0);
        waterCol = mix(waterCol, uFoamColor, foam);

        // 5) Chispas solares horizontales hacia el sol
        vec3 V = -viewDir;
        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(waveN, H), 0.0), 32.0);
        float glint = smoothstep(0.56, 0.76, vnoise(vWorldPos.xz * vec2(0.45, 2.1) + vec2(uTime * 0.35, -uTime * 0.25)));
        waterCol = mix(waterCol, uFoamColor * uSunColor, clamp(spec * (0.38 + 0.75 * glint), 0.0, 0.88));

        // 6) Fundido suave hacia la bruma del horizonte
        float camDist = length(vWorldPos - cameraPosition);
        float fog = smoothstep(78.0, 242.0, camDist);
        vec3 color = mix(waterCol, uFogColor, fog * 0.94);

        // Borde ultra limpio y translúcido al deslizarse la marea sobre la arena
        float alpha = smoothstep(-0.03, 0.09, liveDepth);
        gl_FragColor = vec4(color, max(alpha, foam * 0.88));
      }
    `,
  });
}

export function applySeaPreset(material, preset) {
  material.uniforms.uSunDir.value.copy(preset.sunDir);
  material.uniforms.uSunColor.value.copy(preset.sunColor);
  material.uniforms.uSkyTop.value.copy(preset.skyTop);
  material.uniforms.uSkyMid.value.copy(preset.skyMid);
  material.uniforms.uSkyHorizon.value.copy(preset.skyHorizon);
  material.uniforms.uFogColor.value.copy(preset.fogColor);
  material.uniforms.uCloudLit.value.copy(preset.cloudLit);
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
