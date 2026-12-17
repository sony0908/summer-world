/**
 * Shader GLSL compartido entre skyShader.js y seaMaterial.js:
 * Fiel a la filosofía visual limpia y prolija del mundo (gouache / cel-shaded estilo Ghibli):
 * - Cero ruido sucio o borroso: lóbulos coliflor redondeados y lisos (sin costuras en 360°).
 * - Sombras limpias y prolijas usadas únicamente para definir volumen 3D (bandas claras y parejas:
 *   crema mantequilla luminoso + suave giro durazno + sombra celeste-lavanda limpia en pliegues).
 * - Variación orgánica dual-phase suave y no repetitiva por semilla (uSeed).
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

// Ruido 3D quintico ultra-suave (continuo en 360°, cero costuras, cero aristas cuadradas)
float skyNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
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

// Solo 2 octavas limpias y redondeadas (lóbulos coliflor lisos sin grano ni ruido sucio)
float skyCleanPuffs3D(vec3 p) {
  float n1 = skyNoise3(p);
  float n2 = skyNoise3(p * 1.95 + vec3(11.3, 5.7, 19.1));
  float lobe1 = 1.0 - pow(abs(n1 * 2.0 - 1.0), 1.35) * 0.72;
  float lobe2 = 1.0 - pow(abs(n2 * 2.0 - 1.0), 1.35) * 0.65;
  return lobe1 * 0.68 + lobe2 * 0.32;
}

// Morfología viva dual-phase suave (pequeñas variaciones limpias que se reinician sin cortes)
float sampleCleanMorphingPuffs(vec3 p3, float time, float seedOff) {
  float cycle = fract(time * 0.012 + seedOff * 0.13);
  float pA = cycle;
  float pB = fract(cycle + 0.5);
  float blend = smoothstep(0.0, 1.0, 1.0 - abs(2.0 * cycle - 1.0));

  vec3 sA = p3 + vec3(seedOff * 3.1, -pA * 0.36, seedOff * 1.7 + pA * 0.16);
  vec3 sB = p3 + vec3(seedOff * 3.1 + 17.3, -pB * 0.36, seedOff * 1.7 + 9.4 + pB * 0.16);

  return mix(skyCleanPuffs3D(sA), skyCleanPuffs3D(sB), blend);
}

vec2 rot2D(vec2 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec2(v.x * c - v.y * s, v.x * s + v.y * c);
}

/**
 * Campo continuo 100% sin costuras de cúmulos lisos y redondeados en 360°.
 */
float evalCloudDensity3D(vec2 hDir, float elev, float time, float seedOff, float maxH, float freqScale, float weather) {
  float m1 = skyNoise3(vec3(hDir * (1.70 * freqScale), seedOff * 2.3));
  float m2 = skyNoise3(vec3(hDir * (3.35 * freqScale) + vec2(9.2, 4.7), seedOff * 3.9 + 5.0));
  float macro = m1 * 0.65 + m2 * 0.35;

  float threshold = mix(0.84, 0.16, clamp(weather, 0.0, 1.0));
  float towerMask = smoothstep(threshold, min(0.99, threshold + 0.34), macro);
  float heightMult = mix(0.72, 1.42, clamp(weather, 0.0, 1.0));
  float spire = pow(towerMask, 1.15) * maxH * heightMult;

  // Lóbulos coliflor limpios y amplios (sin micro-ruido borroso)
  vec3 p3 = vec3(hDir.x * (3.1 * freqScale), elev * 11.5, hDir.y * (3.1 * freqScale));
  float puffs = sampleCleanMorphingPuffs(p3, time, seedOff);

  float cloudTop = spire + (puffs - 0.56) * (0.105 * (0.28 + towerMask));
  return (cloudTop - elev) * 4.8 + (puffs - 0.58) * 0.42 * smoothstep(0.0, 0.12, spire);
}

/**
 * Evalúa una capa de nubes con textura completamente limpia y sombras prolijas en bandas
 * cel-shaded usadas únicamente para esculpir el volumen 3D.
 */
vec4 evalCleanCloudLayer(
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

  // Silueta exterior prolija y definida (coherente con colinas, árboles y rocas)
  float edgeW = mix(0.022, 0.010, smoothstep(0.03, 0.12, elev)) + edgeBlur * 2.0;
  float alpha = smoothstep(-edgeW, edgeW * 0.5, d0);
  if (alpha < 0.002) return vec4(0.0);

  // 2 muestras limpias hacia el sol para definir volumen sin ensuciar la textura
  vec2 tang = vec2(-hDir.y, hDir.x);
  float sunTang = dot(sunDir.xz, tang);
  float stepAz = clamp(sunTang * 0.85 + 0.25, -1.0, 1.0);
  float stepEl = max(0.42, sunDir.y);

  float d1 = evalCloudDensity3D(rot2D(hDir, stepAz * 0.038), elev + stepEl * 0.018, time, seedOff, maxH, freqScale, weather);
  float d2 = evalCloudDensity3D(rot2D(hDir, stepAz * 0.095), elev + stepEl * 0.044, time, seedOff, maxH, freqScale, weather);

  // Señal de volumen limpia: cara soleada del lóbulo + ausencia de oclusión superior
  float facing = clamp((d0 - d1) * 2.2 + 0.52, 0.0, 1.0);
  float openSky = 1.0 - smoothstep(0.06, 0.48, max(0.0, d2));
  float volumeShade = clamp(facing * 0.58 + openSky * 0.42 + smoothstep(0.18, 0.0, d0) * 0.22, 0.0, 1.0);

  // Bandas de volumen prolijas y parejas (estilo cel-shaded / gouache limpio, sin manchas)
  float midBand = smoothstep(0.36, 0.52, volumeShade);
  float litBand = smoothstep(0.58, 0.74, volumeShade);

  // Paleta limpia: crema mantequilla + giro durazno suave + sombra celeste-lavanda pareja
  float storm = smoothstep(0.62, 1.0, weather);
  vec3 shadowCol = mix(mix(skyHorizon, cloudShadow, 0.45), vec3(0.44, 0.51, 0.59), storm * 0.88);
  vec3 midCol    = mix(mix(cloudLit, cloudMid, 0.48), vec3(0.62, 0.68, 0.74), storm * 0.88);
  vec3 litCol    = mix(mix(cloudLit, vec3(1.0, 0.97, 0.88), 0.32), vec3(0.76, 0.81, 0.85), storm * 0.88);

  vec3 col = mix(shadowCol, midCol, midBand);
  col = mix(col, litCol, litBand);

  // Solo la base inferior se funde suavemente con la bruma del horizonte
  float baseMist = smoothstep(0.0, 0.065, elev);
  col = mix(mix(skyHorizon, litCol, 0.28), col, baseMist);

  // Plano trasero más aéreo y uniforme para profundidad sin ruido
  col = mix(col, mix(skyHorizon, shadowCol, 0.45), depthFade * 0.52);
  float finalAlpha = alpha * mix(0.80, 0.98, baseMist) * (1.0 - depthFade * 0.34);

  return vec4(col, finalAlpha);
}

/**
 * Evalúa el cielo completo + 2 capas limpias de nubes gouache + cielo de lluvia (100% sin costuras).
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

  vec3 curTop = mix(skyTop, vec3(0.38, 0.46, 0.56), storm * 0.82);
  vec3 curMid = mix(skyMid, vec3(0.50, 0.58, 0.66), storm * 0.82);
  vec3 curHor = mix(skyHorizon, vec3(0.66, 0.72, 0.78), storm * 0.82);

  vec3 sky = mix(curHor, curMid, smoothstep(0.0, 0.22, h));
  sky = mix(sky, curTop, smoothstep(0.18, 0.76, h));

  float sunDot = max(dot(dir, sunDir), 0.0);
  sky += cloudLit * pow(sunDot, 10.0) * 0.13 * (1.0 - storm * 0.85);

  if (showClouds < 0.5 || weather <= 0.01) {
    return sky;
  }

  float hLen = length(dir.xz);
  vec2 hDir = hLen > 0.0001 ? (dir.xz / hLen) : vec2(1.0, 0.0);
  float elev = max(0.0, dir.y);

  if (dir.y > -0.02 && dir.y < 0.58) {
    float visFade = smoothstep(0.01, 0.10, weather);

    // Capa trasera (profundidad limpia)
    vec2 hBack = rot2D(hDir, time * 0.0006);
    vec4 backLayer = evalCleanCloudLayer(
      hBack, elev, time, seed + 17.3, 0.23, 0.88, weather,
      sunDir, curHor, cloudLit, cloudMid, cloudShadow,
      edgeBlur + 0.008, 0.75
    );
    sky = mix(sky, backLayer.rgb, backLayer.a * visFade);

    // Capa protagónica (silueta nítida y sombras limpias de volumen)
    vec2 hHero = rot2D(hDir, time * 0.0012);
    vec4 heroLayer = evalCleanCloudLayer(
      hHero, elev, time, seed + 3.1, 0.24, 1.02, weather,
      sunDir, curHor, cloudLit, cloudMid, cloudShadow,
      edgeBlur, 0.0
    );
    sky = mix(sky, heroLayer.rgb, heroLayer.a * visFade);
  }

  // Manto superior limpio de lluvia cuando weather -> 1.0
  if (storm > 0.01 && dir.y > 0.02) {
    vec2 domeUV = dir.xz / (dir.y + 0.38);
    float ov = skyNoise(domeUV * 1.8 + vec2(time * 0.02, -time * 0.012) + seed * 3.0);
    vec3 overcastCol = mix(vec3(0.47, 0.54, 0.62), vec3(0.67, 0.73, 0.79), smoothstep(0.35, 0.65, ov));
    overcastCol = mix(curHor, overcastCol, smoothstep(0.02, 0.22, dir.y));
    float ovAlpha = storm * smoothstep(0.20, 0.62, ov + storm * 0.55) * 0.88;
    sky = mix(sky, overcastCol, ovAlpha);
  }

  return sky;
}
`;
