/**
 * Código GLSL compartido entre skyShader.js y seaMaterial.js para que
 * el cielo y el reflejo en el mar muestreen EXACTAMENTE las mismas nubes 2D
 * estilo Summer Afternoon (siluetas nítidas tipo gouache con lóbulos coliflor,
 * crema-durazno cálido luminoso y base difuminada en la bruma del horizonte).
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

float skySmin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float puffEllipse(vec2 p, vec2 c, vec2 r) {
  vec2 q = (p - c) / r;
  return (length(q) - 1.0) * min(r.x, r.y);
}

/**
 * SDF de un banco cúmulo estilo Summer Afternoon compuesto por lóbulos redondeados
 * tipo coliflor (borde pictórico limpio y definido, sin ruido borroso).
 * p.x = distancia angular normalizada, p.y = elevación (dir.y).
 */
float evalCumulusBankSDF(float az, float elev, float centerAz, float scaleX, float scaleY, float variant) {
  float da = mod(az - centerAz + 3.14159265, 6.2831853) - 3.14159265;
  if (abs(da) > scaleX * 1.45) return 1.0;

  vec2 p = vec2(da / scaleX, elev / scaleY);
  // Variación sutil de asimetría por banco
  float flip = (mod(variant, 2.0) < 1.0) ? 1.0 : -1.0;
  p.x *= flip;

  // 8 lóbulos coliflor superpuestos (base ancha + hombro izquierdo + torre principal + hombro derecho)
  float d = puffEllipse(p, vec2(0.02, 0.56), vec2(0.34, 0.38));
  d = skySmin(d, puffEllipse(p, vec2(-0.28, 0.42), vec2(0.30, 0.30)), 0.06);
  d = skySmin(d, puffEllipse(p, vec2( 0.32, 0.44), vec2(0.28, 0.28)), 0.06);
  d = skySmin(d, puffEllipse(p, vec2(-0.56, 0.22), vec2(0.28, 0.22)), 0.06);
  d = skySmin(d, puffEllipse(p, vec2( 0.58, 0.24), vec2(0.26, 0.22)), 0.06);
  d = skySmin(d, puffEllipse(p, vec2( 0.14, 0.76), vec2(0.22, 0.22)), 0.05);
  d = skySmin(d, puffEllipse(p, vec2(-0.14, 0.68), vec2(0.20, 0.20)), 0.05);
  // Base ancha conectada al horizonte
  d = skySmin(d, puffEllipse(p, vec2(0.0, 0.06), vec2(0.86, 0.24)), 0.08);

  // Pequeña nubecita satélite flotando junto a algunos bancos (detalle clásico de Summer Afternoon)
  if (variant > 1.5) {
    float sat = puffEllipse(p, vec2(0.92, 0.46), vec2(0.075, 0.048));
    d = min(d, sat);
  }

  // Irregularidad pictórica muy sutil en el contorno (pincelada gouache limpia, no borrosa)
  float edgeBump = (skyNoise(vec2(p.x * 5.5 + variant * 7.3, p.y * 6.5)) - 0.5) * 0.045
                 + (skyNoise(vec2(p.x * 12.0 + variant * 3.1, p.y * 14.0)) - 0.5) * 0.018;
  return d + edgeBump;
}

/**
 * Evalúa el color completo del cielo + nubes 2D estilo Summer Afternoon para cualquier
 * dirección 3D (usado tanto en el domo del cielo como en el reflejo exacto del mar).
 */
vec3 evalSummerSkyAndClouds(
  vec3 dir,
  float time,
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

  // 1) Gradiente azul cielo vibrante y limpio de Summer Afternoon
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

  // Paleta fiel a Summer Afternoon: crema-durazno cálido luminoso + interior celeste-bruma suave
  vec3 peachLit = mix(cloudLit, cloudMid, 0.36);
  vec3 peachWarm = mix(cloudLit, cloudMid, 0.56);
  vec3 bellyMist = mix(skyHorizon, cloudShadow, 0.28);

  // --- CAPA TRASERA (profundidad lejana, más pálida y difusa) ---
  float azBack = azBase + time * 0.0008;
  float db1 = evalCumulusBankSDF(azBack, elev, -1.95, 0.56, 0.28, 0.0);
  float db2 = evalCumulusBankSDF(azBack, elev, -0.25, 0.52, 0.24, 1.0);
  float db3 = evalCumulusBankSDF(azBack, elev,  1.45, 0.58, 0.27, 2.0);
  float db4 = evalCumulusBankSDF(azBack, elev,  2.75, 0.48, 0.21, 3.0);
  float dBack = min(min(db1, db2), min(db3, db4));
  float backAlpha = smoothstep(0.028 + edgeBlur, -0.012, dBack);
  if (backAlpha > 0.002) {
    float backH = smoothstep(0.02, 0.24, elev);
    vec3 backCol = mix(skyHorizon, mix(bellyMist, peachLit, 0.48), backH);
    sky = mix(sky, backCol, backAlpha * 0.62);
  }

  // --- CAPA PROTAGÓNICA (siluetas nítidas tipo gouache con lóbulos crema-durazno) ---
  float azHero = azBase + time * 0.0016;
  float dh1 = evalCumulusBankSDF(azHero, elev, -2.65, 0.46, 0.25, 1.0);
  float dh2 = evalCumulusBankSDF(azHero, elev, -1.42, 0.40, 0.22, 2.0);
  float dh3 = evalCumulusBankSDF(azHero, elev, -0.18, 0.48, 0.27, 3.0);
  float dh4 = evalCumulusBankSDF(azHero, elev,  1.12, 0.42, 0.23, 0.0);
  float dh5 = evalCumulusBankSDF(azHero, elev,  2.38, 0.44, 0.24, 2.0);
  float dHero = min(min(min(dh1, dh2), min(dh3, dh4)), dh5);

  // Borde bien definido en la silueta superior (como en la captura del juego)
  float heroEdge = mix(0.007, 0.024, 1.0 - smoothstep(0.04, 0.14, elev)) + edgeBlur;
  float heroAlpha = smoothstep(heroEdge, -0.004, dHero);

  if (heroAlpha > 0.002) {
    // Sombreado interno gouache: parte superior y bordes en crema-durazno cálido,
    // interior bajo en celeste-bruma pastel que se funde con el horizonte
    float innerTex = skyNoise(vec2(azHero * 7.5 + 3.0, elev * 16.0));
    float topSun = smoothstep(0.04, 0.20, elev + (innerTex - 0.5) * 0.06);
    float rimGlow = smoothstep(-0.09, -0.005, dHero); // Borde exterior iluminado

    vec3 cloudCol = mix(bellyMist, peachWarm, smoothstep(0.18, 0.72, topSun * 0.75 + rimGlow * 0.55));
    cloudCol = mix(cloudCol, peachLit, smoothstep(0.45, 0.92, topSun * 0.65 + rimGlow * 0.60) * 0.72);

    // Base disuelta suavemente en la bruma luminosa del horizonte
    float baseFade = smoothstep(0.0, 0.065, elev);
    cloudCol = mix(mix(skyHorizon, peachLit, 0.32), cloudCol, baseFade);

    sky = mix(sky, cloudCol, heroAlpha * mix(0.75, 0.98, baseFade));
  }

  return sky;
}
`;
