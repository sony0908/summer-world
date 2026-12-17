import * as THREE from 'three';
import { SEA_LEVEL } from '../world/TerrainBuilder.js';
import { SKY_CLOUD_GLSL } from './skyCloudGLSL.js';

/**
 * Material espejo-oceánico estilo Summer Afternoon:
 * - Refleja 1-a-1 EXACTAMENTE las mismas nubes crema-durazno del cielo (evalSummerSkyAndClouds)
 *   onduladas en bandas horizontales limpias sobre el agua azul cielo vibrante
 * - Marea viva entrando y saliendo suavemente sobre la playa dorada
 * - Líneas finas y limpias de oleaje blanco cerca de la orilla (sin manchas borrosas)
 * - Pequeños destellos nítidos de sol bailando sobre el reflejo del mar
 */
export function createSeaMaterial(preset) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: 1.042 },
      uSunDir: { value: preset.sunDir.clone() },
      uSunColor: { value: preset.sunColor.clone() },
      uSkyTop: { value: preset.skyTop.clone() },
      uSkyMid: { value: preset.skyMid.clone() },
      uSkyHorizon: { value: preset.skyHorizon.clone() },
      uFogColor: { value: preset.fogColor.clone() },
      uCloudLit: { value: preset.cloudLit.clone() },
      uCloudMid: { value: preset.cloudMid.clone() },
      uCloudShadow: { value: preset.cloudShadow.clone() },
      uShallowColor: { value: new THREE.Color(0.36, 0.67, 0.89) }, // Azul cielo limpio cerca de la orilla
      uDeepColor: { value: new THREE.Color(0.28, 0.58, 0.84) },    // Azul veraniego saturado bajo cielo despejado
      uFoamColor: { value: new THREE.Color(0.99, 0.99, 0.97) },
    },
    vertexShader: /* glsl */ `
      attribute float aWaterDepth;

      uniform float uTime;

      varying vec3 vWorldPos;
      varying float vDepth;
      varying float vTideLift;

      void main() {
        vec3 pos = position;

        // Marea viva que sube y baja suavemente por la arena (~11 s de ciclo)
        float tide = sin(uTime * 0.58) * 0.16 + sin(uTime * 0.27 + 1.1) * 0.06;
        float shoreSurge = sin(uTime * 0.92 + pos.x * 0.08 + pos.z * 0.07) * 0.04;
        float totalLift = tide + shoreSurge;

        float swellMask = smoothstep(-0.15, 2.2, aWaterDepth + totalLift);
        float wave = sin(pos.x * 0.14 + uTime * 1.1) * 0.035
                   + cos(pos.z * 0.12 - uTime * 0.9) * 0.030;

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
      uniform float uSeed;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyTop;
      uniform vec3 uSkyMid;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      uniform vec3 uCloudLit;
      uniform vec3 uCloudMid;
      uniform vec3 uCloudShadow;
      uniform vec3 uShallowColor;
      uniform vec3 uDeepColor;
      uniform vec3 uFoamColor;

      ${SKY_CLOUD_GLSL}

      void main() {
        float liveDepth = vDepth + vTideLift;
        float d = max(0.0, liveDepth);

        // 1) Color base azul veraniego limpio (visible entre los reflejos de nubes)
        vec3 waterBase = mix(uShallowColor, uDeepColor, smoothstep(0.25, 3.2, d));

        // 2) Micro-ondulación horizontal limpia para que el reflejo de las nubes se corte
        //    en cintas horizontales suaves (igual que en Summer Afternoon)
        vec2 rippleUv1 = vWorldPos.xz * vec2(0.16, 0.72) + vec2(uTime * 0.14, -uTime * 0.24);
        vec2 rippleUv2 = vWorldPos.xz * vec2(0.30, 1.35) + vec2(-uTime * 0.10, -uTime * 0.18);
        float r1 = skyNoise(rippleUv1) - 0.5;
        float r2 = skyNoise(rippleUv2) - 0.5;
        // Perturbación principalmente en inclinación vertical (para espejar nubes en bandas horizontales)
        vec3 waveN = normalize(vec3(r1 * 0.055, 1.0, (r1 * 0.095 + r2 * 0.065)));

        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        vec3 reflDir = reflect(viewDir, waveN);
        reflDir.y = max(reflDir.y, 0.004);

        // Reflejo EXACTO 1-a-1 de las nubes y cielo del domo (con leve suavizado en el agua)
        vec3 skyRefl = evalSummerSkyAndClouds(
          reflDir,
          uTime,
          uSeed,
          uSunDir,
          uSkyTop,
          uSkyMid,
          uSkyHorizon,
          uCloudLit,
          uCloudMid,
          uCloudShadow,
          1.0,
          0.010
        );

        // Mezcla espejo fuerte estilo Summer Afternoon: deja leer nítidamente las nubes crema-durazno
        // reflejadas sobre el azul del mar
        float ndotv = max(dot(waveN, -viewDir), 0.0);
        float fresnel = pow(1.0 - ndotv, 2.0);
        float mirrorFactor = clamp(0.42 + fresnel * 0.52, 0.0, 0.90) * smoothstep(0.02, 0.35, d);
        vec3 waterCol = mix(waterBase, skyRefl, mirrorFactor);

        // 3) Pequeños destellos nítidos blancos bailando sobre las olas lejanas (como en la captura)
        float dist = length(vWorldPos - cameraPosition);
        float sparkNoise = skyNoise(vWorldPos.xz * vec2(0.55, 2.8) + vec2(uTime * 0.32, -uTime * 0.42));
        float sparkNoise2 = skyNoise(vWorldPos.xz * vec2(1.1, 4.6) - vec2(uTime * 0.22, uTime * 0.35));
        float sparkle = smoothstep(0.76, 0.86, sparkNoise * 0.6 + sparkNoise2 * 0.4)
                      * smoothstep(10.0, 42.0, dist) * (1.0 - smoothstep(125.0, 210.0, dist));
        waterCol = mix(waterCol, uFoamColor, sparkle * 0.72);

        // 4) Líneas finas y nítidas de oleaje blanco cerca de la orilla (sin manchas borrosas)
        float nEdge = (skyNoise(vWorldPos.xz * 0.35 + vec2(uTime * 0.12, -uTime * 0.10)) - 0.5) * 0.09;
        float dWave = max(0.0, d + nEdge);
        // Línea fina pegada al borde de la arena que avanza y retrocede con la marea
        float shoreLine = 1.0 - smoothstep(0.015, 0.095, dWave);
        // 2 líneas delgadas de olas rompiendo paralelas a la costa
        float ripplePhase = sin(dWave * 9.5 - uTime * 1.9 + r1 * 1.8);
        float thinLines = smoothstep(0.90, 0.97, ripplePhase) * (1.0 - smoothstep(0.18, 1.15, dWave));
        float foam = clamp(shoreLine * 0.88 + thinLines * 0.78, 0.0, 1.0);
        waterCol = mix(waterCol, uFoamColor, foam);

        // 5) Fundido limpio con el horizonte lejano
        float fog = smoothstep(90.0, 245.0, dist);
        vec3 color = mix(waterCol, uFogColor, fog * 0.90);

        // Borde nítido donde la marea toca la arena dorada
        float alpha = smoothstep(-0.02, 0.05, liveDepth);
        gl_FragColor = vec4(color, max(alpha, shoreLine * 0.9));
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
  material.uniforms.uCloudShadow.value.copy(preset.cloudShadow);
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
