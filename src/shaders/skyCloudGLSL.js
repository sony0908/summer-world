/**
 * Shader GLSL compartido entre skyShader.js y seaMaterial.js:
 * - 100% SIN COSTURAS en los 360°: todo el ruido 3D y las muestras hacia el sol se evalúan
 *   en coordenadas cilíndricas continuas (cos(az), sin(az), elev) sin usar nunca atan() crudo.
 * - Variación orgánica dual-phase (las formas mutan y se reinician suavemente).
 * - Volumen interno 2.5D con 3 muestras direccionales hacia el sol.
 * - Control dinámico de clima (uWeather: 0.0 Despejado -> 0.35 Pocas nubes -> 0.70 Nublado -> 1.0 Lluvia).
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

float skyHash31(vec3 p) {
  uvec3 q = uvec3(ivec3(floor(p)) + 32768);
  q = q * 1664525u + 1013904223u;
  q.x += q.y * q.z;
  q.y += q.z * q.x;
  q.z += q.x * q.y;
  q ^= q >> 16u;
  q.x += q.y * q.z;
  return float(q.x & 0x00ffffffu) / 16777216.0;
}

// Ruido 3D suave 100% continuo en la esfera/cilindro (cero costuras en ±PI)
float skyNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = skyHash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = skyHash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = skyHash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = skyHash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = skyHash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = skyHash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = skyHash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = skyHash31(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

// FBM 3D estilo coliflor (abultado con 1 - abs(2*n - 1) para lóbulos redondeados sin costuras)
float skyBillowFbm3(vec3 p) {
  float v = 0.0;
  float n1 = skyNoise3(p);
  float n2 = skyNoise3(p * 2.05 + vec3(11.3, 5.7, 19.1));
  float n3 = skyNoise3(p * 4.10 + vec3(23.7, 17.2, 7.4));
  // Lóbulos suaves tipo coliflor
  v += 0.54 * (1.0 - abs(n1 * 2.0 - 1.0) * 0.72);
  v += 0.30 * (1.0 - abs(n2 * 2.0 - 1.0) * 0.78);
  v += 0.16 * n3;
  return v;
}

// Morfología viva dual-phase 100% continua en 3D (evoluciona y se reinicia sin cortes)
float sampleMorphingBillows3D(vec3 p3, float time, float seedOff) {
  float cycle = fract(time * 0.015 + seedOff * 0.13);
  float pA = cycle;
  float pB = fract(cycle + 0.5);
  float blend = smoothstep(0.0, 1.0, 1.0 - abs(2.0 * cycle - 1.0));

  vec3 sA = p3 + vec3(seedOff * 3.1, -pA * 0.55, seedOff * 1.7 + pA * 0.25);
  vec3 sB = p3 + vec3(seedOff * 3.1 + 17.3, -pB * 0.55, seedOff * 1.7 + 9.4 + pB * 0.25);

  return mix(skyBillowFbm3(sA), skyBillowFbm3(sB), blend);
}

vec2 rot2D(vec2 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec2(v.x * c - v.y * s, v.x * s + v.y * c);
}

/**
 * Campo continuo 100% SIN COSTURAS de densidad de cúmulos en 360°.
 * hDir = normalize(dir.xz) rotado por deriva temporal.
 */
float evalCloudDensity3D(vec2 hDir, float elev, float time, float seedOff, float maxH, float freqScale, float weather) {
  // 1) Envolvente macro no repetitiva sobre el círculo unitario hDir
  float m1 = skyNoise3(vec3(hDir * (1.75 * freqScale), seedOff * 2.3));
  float m2 = skyNoise3(vec3(hDir * (3.60 * freqScale) + vec2(9.2, 4.7), seedOff * 3.9 + 5.0));
  float m3 = skyNoise3(vec3(hDir * (6.80 * freqScale) + vec2(21.4, 13.1), seedOff * 1.7 + 11.0));
  float macro = m1 * 0.58 + m2 * 0.29 + m3 * 0.13;

  // uWeather controla cuántas nubes hay:
  // 0.0 = despejado, 0.35 = pocas nubes bien separadas, 0.7 = nublado, 1.0 = tormenta cubierta
  float threshold = mix(0.86, 0.14, clamp(weather, 0.0, 1.0));
  float towerMask = smoothstep(threshold, min(0.99, threshold + 0.36), macro);
  float heightMult = mix(0.70, 1.45, clamp(weather, 0.0, 1.0));
  float spire = pow(towerMask, 1.15) * maxH * heightMult;

  // 2) Lóbulos coliflor 3D continuos (cero costuras)
  vec3 p3 = vec3(hDir.x * (3.6 * freqScale), elev * 13.5, hDir.y * (3.6 * freqScale));
  float billows = sampleMorphingBillows3D(p3, time, seedOff);
  float finePuff = skyNoise3(p3 * 2.4 + vec3(4.1, -time * 0.05, 8.3));

  float cloudTop = spire + (billows - 0.56) * (0.115 * (0.25 + towerMask))
                         + (finePuff - 0.5) * (0.025 * towerMask);

  float density = (cloudTop - elev) * 4.6 + (billows - 0.58) * 0.55 * smoothstep(0.0, 0.12, spire);
  return density;
}

/**
 * Evalúa una capa de nubes con volumen interno 2.5D y sombras direccionales sin costuras.
 */
vec4 evalVolumetricCloudLayer(
  vec2 hDir,
  float elev,
  float time,
  float seedOff,
  float maxH,
  float freqScale,
  float weather,
  vec3 sunDir,
  vec3 skyHorizon,
  vec3 cloudLit,
  vec3 cloudMid,
  vec3 cloudShadow,
  float edgeBlur,
  float depthFade
) {
  float d0 = evalCloudDensity3D(hDir, elev, time, seedOff, maxH, freqScale, weather);
  float baseSoft = mix(0.060, 0.018, smoothstep(0.03, 0.14, elev)) + edgeBlur * 2.5;
  float alpha = smoothstep(-baseSoft, baseSoft * 0.42, d0);
  if (alpha < 0.002) return vec4(0.0);

  // Dirección tangente continua hacia el sol (sin atan, 100% libre de costuras)
  vec2 tang = vec2(-hDir.y, hDir.x);
  float sunTang = dot(sunDir.xz, tang);
  float stepAz = clamp(sunTang * 0.9 + 0.22, -1.0, 1.0);
  float stepEl = max(0.38, sunDir.y);

  float d1 = evalCloudDensity3D(rot2D(hDir, stepAz * 0.030), elev + stepEl * 0.014, time, seedOff, maxH, freqScale, weather);
  float d2 = evalCloudDensity3D(rot2D(hDir, stepAz * 0.072), elev + stepEl * 0.032, time, seedOff, maxH, freqScale, weather);
  float d3 = evalCloudDensity3D(rot2D(hDir, stepAz * 0.130), elev + stepEl * 0.058, time, seedOff, maxH, freqScale, weather);

  float localSlope = clamp((d0 - d1) * 2.7 + 0.48, 0.0, 1.0);
  float occ = smoothstep(0.02, 0.50, max(0.0, d2) * 0.55 + max(0.0, d3) * 0.45);
  float rimSun = smoothstep(0.32, 0.0, d0) * smoothstep(-0.02, 0.12, elev);

  float litAmount = clamp(localSlope * 0.62 + (1.0 - occ) * 0.48 + rimSun * 0.34, 0.0, 1.0);

  // Transición de paleta veraniega cálida -> nubes grises de lluvia cuando weather > 0.65
  float storm = smoothstep(0.62, 1.0, weather);
  vec3 stormDark = vec3(0.42, 0.49, 0.57);
  vec3 stormMid  = vec3(0.60, 0.66, 0.72);
  vec3 stormLit  = vec3(0.76, 0.80, 0.84);

  vec3 shadowCol = mix(mix(mix(skyHorizon, cloudShadow, 0.52), cloudMid, 0.14), stormDark, storm * 0.88);
  vec3 midWarmCol = mix(mix(cloudLit, cloudMid, 0.44), stormMid, storm * 0.88);
  vec3 brightCream = mix(mix(cloudLit, vec3(1.0, 0.97, 0.88), 0.35), stormLit, storm * 0.88);

  vec3 col = mix(shadowCol, midWarmCol, smoothstep(0.24, 0.64, litAmount));
  col = mix(col, brightCream, smoothstep(0.62, 0.92, litAmount) * 0.78);

  float baseMist = smoothstep(0.0, 0.075, elev);
  col = mix(mix(skyHorizon, midWarmCol, 0.34), col, baseMist);

  col = mix(col, mix(skyHorizon, shadowCol, 0.55), depthFade * 0.46);
  float finalAlpha = alpha * mix(0.76, 0.98, baseMist) * (1.0 - depthFade * 0.32);

  return vec4(col, finalAlpha);
}

/**
 * Evalúa el cielo completo + nubes volumétricas 2.5D sin costuras + cielo cubierto de lluvia.
 */
vec3 evalSummerSkyAndClouds(
  vec3 dir,
  float time,
  float seed,
  float weather,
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
  float storm = smoothstep(0.62, 1.0, weather);

  // Cielo azul vibrante que se vuelve gris-azulado atmosférico cuando llega la lluvia
  vec3 curTop = mix(skyTop, vec3(0.38, 0.46, 0.56), storm * 0.82);
  vec3 curMid = mix(skyMid, vec3(0.50, 0.58, 0.66), storm * 0.82);
  vec3 curHor = mix(skyHorizon, vec3(0.66, 0.72, 0.78), storm * 0.82);

  vec3 sky = mix(curHor, curMid, smoothstep(0.0, 0.22, h));
  sky = mix(sky, curTop, smoothstep(0.18, 0.76, h));

  // Halo solar (se atenúa cuando está muy nublado o lloviendo)
  float sunDot = max(dot(dir, sunDir), 0.0);
  sky += cloudLit * pow(sunDot, 10.0) * 0.14 * (1.0 - storm * 0.85);

  if (showClouds < 0.5 || weather <= 0.01) {
    return sky;
  }

  // Dirección horizontal normalizada 100% continua (sin costura en ±PI)
  float hLen = length(dir.xz);
  vec2 hDir = hLen > 0.0001 ? (dir.xz / hLen) : vec2(1.0, 0.0);
  float elev = max(0.0, dir.y);

  // 1) Capa de cúmulos en el horizonte (2 capas de profundidad sin costuras)
  if (dir.y > -0.02 && dir.y < 0.58) {
    float visFade = smoothstep(0.01, 0.10, weather);

    vec2 hBack = rot2D(hDir, time * 0.0007);
    vec4 backLayer = evalVolumetricCloudLayer(
      hBack, elev, time, seed + 17.3, 0.24, 0.90, weather,
      sunDir, curHor, cloudLit, cloudMid, cloudShadow,
      edgeBlur + 0.012, 0.72
    );
    sky = mix(sky, backLayer.rgb, backLayer.a * visFade);

    vec2 hHero = rot2D(hDir, time * 0.0014);
    vec4 heroLayer = evalVolumetricCloudLayer(
      hHero, elev, time, seed + 3.1, 0.24, 1.06, weather,
      sunDir, curHor, cloudLit, cloudMid, cloudShadow,
      edgeBlur, 0.0
    );
    sky = mix(sky, heroLayer.rgb, heroLayer.a * visFade);
  }

  // 2) Manto superior de nubes de tormenta cubriendo todo el cielo cuando weather -> 1.0 (Lluvia)
  if (storm > 0.01 && dir.y > 0.02) {
    vec2 domeUV = dir.xz / (dir.y + 0.35);
    float ov1 = skyNoise(domeUV * 2.2 + vec2(time * 0.025, -time * 0.015) + seed * 3.0);
    float ov2 = skyNoise(domeUV * 4.8 - vec2(time * 0.035, time * 0.02) + seed * 7.0);
    float ov = ov1 * 0.62 + ov2 * 0.38;
    vec3 overcastCol = mix(vec3(0.44, 0.51, 0.59), vec3(0.68, 0.74, 0.80), smoothstep(0.25, 0.78, ov));
    overcastCol = mix(curHor, overcastCol, smoothstep(0.02, 0.22, dir.y));
    float ovAlpha = storm * smoothstep(0.18, 0.68, ov + storm * 0.55) * 0.88;
    sky = mix(sky, overcastCol, ovAlpha);
  }

  return sky;
}
`;
