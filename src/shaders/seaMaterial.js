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
      uWeather: { value: 0.35 },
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
      uWindStrength: { value: 0.15 },
      uFogDensity: { value: 0 },
      uNightAmount: { value: preset.isNight ? 1.0 : 0.0 },
      uLightning: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aWaterDepth;

      uniform float uTime;
      uniform float uWindStrength;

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
        float wAmp = mix(1.0, 2.8, uWindStrength);
        float wSpd = mix(1.0, 2.1, uWindStrength);
        float wave = sin(pos.x * 0.14 + uTime * 1.1 * wSpd) * 0.035 * wAmp
                   + cos(pos.z * 0.12 - uTime * 0.9 * wSpd) * 0.030 * wAmp;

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
      uniform float uWeather;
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
      uniform float uWindStrength;
      uniform float uFogDensity;
      uniform float uNightAmount;
      uniform float uLightning;

      ${SKY_CLOUD_GLSL}

      void main() {
        float liveDepth = vDepth + vTideLift;
        float d = max(0.0, liveDepth);
        float storm = smoothstep(0.62, 1.0, uWeather);

        // 1) Color base azul veraniego limpio (se torna pizarra en tormenta o índigo de noche)
        vec3 shallowC = mix(uShallowColor, vec3(0.32, 0.44, 0.53), storm * 0.72);
        vec3 deepC = mix(uDeepColor, vec3(0.22, 0.32, 0.42), storm * 0.78);
        shallowC = mix(shallowC, vec3(0.08, 0.16, 0.30), uNightAmount * 0.85);
        deepC = mix(deepC, vec3(0.04, 0.09, 0.20), uNightAmount * 0.88);
        vec3 waterBase = mix(shallowC, deepC, smoothstep(0.25, 3.2, d));

        // 2) Ondulación horizontal limpia y prolija (más picada con viento fuerte)
        float chop = mix(1.0, 2.2, uWindStrength);
        vec2 rippleUv1 = vWorldPos.xz * vec2(0.11, 0.56) + vec2(uTime * 0.12 * chop, -uTime * 0.20 * chop);
        float r1 = skyNoise(rippleUv1) - 0.5;
        float swellBand = sin(vWorldPos.z * 0.65 - uTime * 1.15 * chop + r1 * 2.2) * 0.5;
        vec3 waveN = normalize(vec3(r1 * 0.032 * chop, 1.0, (r1 * 0.075 + swellBand * 0.045) * chop));

        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        vec3 reflDir = reflect(viewDir, waveN);
        reflDir.y = max(reflDir.y, 0.004);

        // Reflejo EXACTO 1-a-1 de las nubes limpias, clima y cielo del domo
        vec3 skyRefl = evalSummerSkyAndClouds(
          reflDir,
          uTime,
          uSeed,
          uWeather,
          uSunDir,
          uSkyTop,
          uSkyMid,
          uSkyHorizon,
          uCloudLit,
          uCloudMid,
          uCloudShadow,
          1.0,
          0.006
        );
        skyRefl = mix(skyRefl, vec3(0.84, 0.91, 1.0), uLightning * 0.65);

        float ndotv = max(dot(waveN, -viewDir), 0.0);
        float fresnel = pow(1.0 - ndotv, 2.0);
        float mirrorFactor = clamp(0.46 + fresnel * 0.48, 0.0, 0.90) * smoothstep(0.02, 0.32, d);
        vec3 waterCol = mix(waterBase, skyRefl, mirrorFactor);

        // 3) Destellos horizontales finos y nítidos sobre el agua (estilo gouache limpio)
        float dist = length(vWorldPos - cameraPosition);
        float sparkNoise = skyNoise(vWorldPos.xz * vec2(0.42, 2.4) + vec2(uTime * 0.28, -uTime * 0.36));
        float sparkle = smoothstep(0.79, 0.85, sparkNoise)
                      * smoothstep(10.0, 38.0, dist) * (1.0 - smoothstep(120.0, 200.0, dist));
        vec3 foamC = mix(uFoamColor, vec3(0.72, 0.80, 0.92), uNightAmount * 0.65);
        waterCol = mix(waterCol, foamC, sparkle * 0.72 * (1.0 - storm * 0.65));

        // 4) Líneas finas y nítidas de oleaje blanco cerca de la orilla
        float nEdge = (skyNoise(vWorldPos.xz * 0.35 + vec2(uTime * 0.12, -uTime * 0.10)) - 0.5) * 0.09;
        float dWave = max(0.0, d + nEdge);
        float shoreLine = 1.0 - smoothstep(0.015, 0.095, dWave);
        float ripplePhase = sin(dWave * 9.5 - uTime * 1.9 * chop + r1 * 1.8);
        float thinLines = smoothstep(0.90, 0.97, ripplePhase) * (1.0 - smoothstep(0.18, 1.15, dWave));
        float foam = clamp(shoreLine * 0.88 + thinLines * 0.78, 0.0, 1.0);
        waterCol = mix(waterCol, foamC, foam);

        // 5) Fundido limpio con el horizonte lejano (ajustado a bruma gris en lluvia o neblina densa)
        vec3 curFog = mix(uFogColor, vec3(0.66, 0.72, 0.78), storm * 0.82 * (1.0 - uNightAmount));
        float fogNear = mix(90.0, 8.0, uFogDensity);
        float fogFar = mix(245.0, 42.0, uFogDensity);
        float fog = smoothstep(fogNear, fogFar, dist);
        vec3 color = mix(waterCol, curFog, fog * mix(0.90, 0.97, uFogDensity));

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
  material.uniforms.uNightAmount.value = preset.isNight ? 1.0 : 0.0;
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
