/**
 * Shader GLSL compartido entre skyShader.js y seaMaterial.js para nubes 2D estilo Summer Afternoon:
 * - Generación procedural continua en coordenadas cilíndricas (sin repetición en 360° y sin costuras).
 * - Variación orgánica continua con ciclo dual-phase (las formas evolucionan suavemente y se reinician sin saltos).
 * - Volumen interno real 2.5D mediante muestreo direccional hacia el sol (3 pasos):
 *   cada lóbulo coliflor proyecta sombras azul-lavanda suaves sobre los lóbulos inferiores e interiores,
 *   mientras sus crestas soleadas brillan en crema-durazno cálido.
 * - Silueta exterior limpia tipo gouache contra el cielo azul + base disuelta en la bruma del horizonte.
 */
export const SKY_CLOUD_GLSL = /* glsl */ `
float skyHash21(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)) + 32768);
  q = (q * 1664525u + 1013904223u);
  q.x += q.y * 1664525u;
  q.y += q.x * 1664525u;
  q ^= q >> 16u;
  q.x += q.y * 1664525u;
  return float(q.x & 0x00ffffffu) / 16777216.0;
}

vec2 skyHash22(vec2 p) {
  return vec2(skyHash21(p), skyHash21(p + vec2(37.2, 91.7)));
}

float skyNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(skyHash21(i), skyHash21(i + vec2(1.0, 0.0)), u.x),
    mix(skyHash21(i + vec2(0.0, 1.0)), skyHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

// Ruido celular redondeado (forma lóbulos tipo coliflor suaves, nunca ruido pixelado)
float skyBillowCellular(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float minD = 1.5;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = skyHash22(n + g);
      vec2 r = g + 0.18 + 0.64 * o - f;
      float d = dot(r, r);
      minD = min(minD, d);
    }
  }
  return clamp(1.0 - sqrt(minD), 0.0, 1.0);
}

// FBM suave de 3 octavas para detalle interno y contornos orgánicos
float skyFbm3(vec2 p) {
  float v = 0.0;
  v += 0.54 * skyNoise(p);
  v += 0.30 * skyNoise(p * 2.03 + vec2(13.4, 27.1));
  v += 0.16 * skyNoise(p * 4.11 + vec2(41.2, 11.9));
  return v;
}

// Muestrea el relieve coliflor con ciclo dual-phase (evoluciona suavemente y se reinicia sin cortes)
float sampleMorphingBillows(vec2 uv, float time, float seedOff) {
  float cycle = fract(time * 0.016 + seedOff * 0.13);
  float pA = cycle;
  float pB = fract(cycle + 0.5);
  float blend = 1.0 - abs(2.0 * cycle - 1.0); // Triángulo suave 0->1->0

  // Cada fase sube y se expande levemente antes de reiniciarse
  vec2 uvA = uv + vec2(pA * 0.18, -pA * 0.32) + vec2(seedOff * 3.7, seedOff * 1.9);
  vec2 uvB = uv + vec2(pB * 0.18, -pB * 0.32) + vec2(seedOff * 3.7 + 19.3, seedOff * 1.9 + 7.1);

  float bA = skyBillowCellular(uvA) * 0.68 + skyFbm3(uvA * 1.55) * 0.32;
  float bB = skyBillowCellular(uvB) * 0.68 + skyFbm3(uvB * 1.55) * 0.32;
  return mix(bA, bB, smoothstep(0.0, 1.0, blend));
}

/**
 * Campo continuo y NO REPETITIVO de densidad de cúmulos alrededor de los 360° del horizonte.
 * Devuelve un valor > 0 dentro de la nube y <= 0 fuera (cuanto mayor, más espeso/profundo).
 */
float evalCloudDensityField(float az, float elev, float time, float seedOff, float maxH, float freqScale) {
  // Coordenadas continuas sin costura en 360° (cos/sin del azimut)
  vec2 ring = vec2(cos(az), sin(az));

  // 1) Envolvente macro NO REPETITIVA de torres de cúmulos (distintas alturas, anchos y huecos de cielo)
  float macro1 = skyNoise(ring * (1.85 * freqScale) + vec2(seedOff * 5.1, seedOff * 2.3));
  float macro2 = skyNoise(ring * (3.70 * freqScale) + vec2(seedOff * 8.7 + 11.0, seedOff * 4.1));
  float macro3 = skyNoise(ring * (6.90 * freqScale) + vec2(seedOff * 3.3 + 23.0, seedOff * 6.9));

  // Crear separación real entre bancos de nubes (cielo azul despejado entre torres)
  float towerMask = smoothstep(0.30, 0.78, macro1 * 0.58 + macro2 * 0.30 + macro3 * 0.12);
  // Picos altos asimétricos
  float spire = pow(towerMask, 1.18) * maxH;

  // 2) Lóbulos coliflor morfeando suavemente con el tiempo
  vec2 billowUV = vec2(az * 3.4 * freqScale, elev * 14.5);
  float billows = sampleMorphingBillows(billowUV, time, seedOff);
  float finePuff = skyNoise(vec2(az * 10.5 * freqScale + seedOff * 4.0, elev * 32.0 - time * 0.04));

  // Combinar la altura de la torre con los abultamientos redondeados coliflor
  float cloudTop = spire + (billows - 0.36) * (0.095 * (0.35 + towerMask))
                         + (finePuff - 0.5) * (0.022 * towerMask);

  // Base conectada al horizonte con leve elevación donde no hay nube
  float density = (cloudTop - elev) * 4.5 + (billows - 0.42) * 0.55 * smoothstep(0.0, 0.15, spire);
  return density;
}

/**
 * Evalúa una capa completa de nubes con volumen interno 2.5D (sombras propias direccionales)
 * y devuelve vec4(color.rgb, alpha).
 */
vec4 evalVolumetricCloudLayer(
  float az,
  float elev,
  float time,
  float seedOff,
  float maxH,
  float freqScale,
  vec2 lightDir2D,
  vec3 skyHorizon,
  vec3 cloudLit,
  vec3 cloudMid,
  vec3 cloudShadow,
  float edgeBlur,
  float depthFade
) {
  float d0 = evalCloudDensityField(az, elev, time, seedOff, maxH, freqScale);
  // Silueta exterior nítida tipo gouache arriba, más difusa cerca de la base
  float baseSoft = mix(0.065, 0.018, smoothstep(0.03, 0.14, elev)) + edgeBlur * 2.5;
  float alpha = smoothstep(-baseSoft, baseSoft * 0.45, d0);
  if (alpha < 0.002) return vec4(0.0);

  // 3 muestras hacia el sol para calcular sombras internas reales entre lóbulos coliflor
  float d1 = evalCloudDensityField(az + lightDir2D.x * 0.032, elev + lightDir2D.y * 0.014, time, seedOff, maxH, freqScale);
  float d2 = evalCloudDensityField(az + lightDir2D.x * 0.075, elev + lightDir2D.y * 0.034, time, seedOff, maxH, freqScale);
  float d3 = evalCloudDensityField(az + lightDir2D.x * 0.135, elev + lightDir2D.y * 0.062, time, seedOff, maxH, freqScale);

  // 1) Relieve local del lóbulo (cara hacia el sol vs cara en sombra propia)
  float localSlope = clamp((d0 - d1) * 2.6 + 0.48, 0.0, 1.0);
  // 2) Oclusión proyectada por lóbulos más altos/salientes hacia el sol
  float occ = smoothstep(0.02, 0.52, max(0.0, d2) * 0.55 + max(0.0, d3) * 0.45);
  // 3) Altura y cercanía al borde soleado superior
  float rimSun = smoothstep(0.32, 0.0, d0) * smoothstep(-0.02, 0.12, elev);

  float litAmount = clamp(localSlope * 0.62 + (1.0 - occ) * 0.48 + rimSun * 0.35, 0.0, 1.0);

  // Paleta Summer Afternoon fiel a la captura:
  // Sombras internas en celeste-lavanda pastel suave, medios en durazno-crema, crestas en crema mantequilla
  vec3 shadowCol = mix(mix(skyHorizon, cloudShadow, 0.52), cloudMid, 0.16);
  vec3 midWarmCol = mix(cloudLit, cloudMid, 0.44);
  vec3 brightCream = mix(cloudLit, vec3(1.0, 0.97, 0.88), 0.35);

  vec3 col = mix(shadowCol, midWarmCol, smoothstep(0.24, 0.64, litAmount));
  col = mix(col, brightCream, smoothstep(0.62, 0.92, litAmount) * 0.78);

  // Suave desvanecimiento atmosférico en la base (fusión con la bruma del horizonte marino)
  float baseMist = smoothstep(0.0, 0.075, elev);
  col = mix(mix(skyHorizon, midWarmCol, 0.34), col, baseMist);

  // Atenuación aérea para capas más lejanas
  col = mix(col, mix(skyHorizon, shadowCol, 0.55), depthFade * 0.48);
  float finalAlpha = alpha * mix(0.76, 0.98, baseMist) * (1.0 - depthFade * 0.32);

  return vec4(col, finalAlpha);
}

/**
 * Evalúa el cielo completo + 2 capas de nubes volumétricas 2.5D no repetitivas
 * (usado exactamente igual por skyShader.js y el reflejo espejo de seaMaterial.js).
 */
vec3 evalSummerSkyAndClouds(
  vec3 dir,
  float time,
  float seed,
  vec3 sunDir,
  vec3 skyTop,
  vec3 skyMid,
  vec3 skyHorizon,
  vec3 cloudLit,
  vec3 cloudMid,
  vec3 cloudShadow,
  float showClouds,
  float edgeBlur
) {
  float h = clamp(dir.y, 0.0, 1.0);

  // Gradiente azul cielo vibrante y limpio de Summer Afternoon
  vec3 sky = mix(skyHorizon, skyMid, smoothstep(0.0, 0.22, h));
  sky = mix(sky, skyTop, smoothstep(0.18, 0.76, h));

  // Halo solar suave
  float sunDot = max(dot(dir, sunDir), 0.0);
  sky += cloudLit * pow(sunDot, 10.0) * 0.14;

  if (showClouds < 0.5 || dir.y < -0.02 || dir.y > 0.48) {
    return sky;
  }

  float elev = max(0.0, dir.y);
  float azBase = atan(dir.x, dir.z);

  // Proyectar dirección del sol al plano tangente del horizonte para sombras direccionales coherentes
  vec3 tangentAz = vec3(cos(azBase), 0.0, -sin(azBase));
  float sunAzProj = dot(sunDir, tangentAz);
  vec2 lightDir2D = normalize(vec2(sunAzProj * 0.85 + 0.25, max(0.42, sunDir.y)));

  // Capa 1 (Fondo lejano): bancos más altos y brumosos para profundidad real
  float azBack = azBase + time * 0.0007;
  vec4 backLayer = evalVolumetricCloudLayer(
    azBack, elev, time, seed + 17.3, 0.26, 0.92,
    lightDir2D, skyHorizon, cloudLit, cloudMid, cloudShadow,
    edgeBlur + 0.012, 0.72
  );
  sky = mix(sky, backLayer.rgb, backLayer.a);

  // Capa 2 (Plano principal protagónico): cúmulos no repetitivos con volumen 2.5D y sombras internas
  float azHero = azBase + time * 0.0014;
  vec4 heroLayer = evalVolumetricCloudLayer(
    azHero, elev, time, seed + 3.1, 0.25, 1.08,
    lightDir2D, skyHorizon, cloudLit, cloudMid, cloudShadow,
    edgeBlur, 0.0
  );
  sky = mix(sky, heroLayer.rgb, heroLayer.a);

  return sky;
}
`;
