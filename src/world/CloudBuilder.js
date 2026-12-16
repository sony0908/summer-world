import * as THREE from 'three';
import { mulberry32, SeededNoise } from '../core/noise.js';

/**
 * Material cel-shaded luminoso para nubes cúmulos estilo Summer Afternoon:
 * - Predomina el crema-mantequilla luminoso (#FFF2C9) y durazno cálido (#F7CFA0)
 * - Sombra lavanda-celeste muy suave solo en la parte baja e interior
 * - Fundido pictórico en la base para integrarse con la bruma del horizonte marino
 */
export function createCloudMaterial(preset) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uSunDir: { value: preset.sunDir.clone() },
      uCloudLit: { value: preset.cloudLit.clone() },
      uCloudMid: { value: preset.cloudMid.clone() },
      uCloudShadow: { value: preset.cloudShadow.clone() },
      uSkyHorizon: { value: preset.skyHorizon.clone() },
    },
    vertexShader: /* glsl */ `
      attribute float aCloudY;

      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying float vCloudY;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vCloudY = aCloudY;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying float vCloudY;

      uniform vec3 uSunDir;
      uniform vec3 uCloudLit;
      uniform vec3 uCloudMid;
      uniform vec3 uCloudShadow;
      uniform vec3 uSkyHorizon;

      void main() {
        vec3 N = normalize(vWorldNormal);
        // Iluminación envuelta (half-Lambert) para que las nubes siempre se vean
        // luminosas y cálidas como en Summer Afternoon, incluso a contraluz
        float sunWrap = dot(N, uSunDir) * 0.5 + 0.5;
        float upBias = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
        float shade = sunWrap * 0.34 + vCloudY * 0.48 + upBias * 0.24;

        // 3 bandas pictóricas cálidas: sombra pastel suave -> durazno dorado -> crema mantequilla
        float midBand = smoothstep(0.28, 0.46, shade);
        float litBand = smoothstep(0.54, 0.72, shade);

        vec3 color = mix(uCloudShadow, uCloudMid, midBand);
        color = mix(color, uCloudLit, litBand);

        // Integración suave de la base de la nube con el cielo del horizonte
        float baseMist = 1.0 - smoothstep(0.0, 0.22, vCloudY);
        color = mix(color, mix(uCloudShadow, uSkyHorizon, 0.55), baseMist * 0.42);

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}

export function applyCloudPreset(material, preset) {
  material.uniforms.uSunDir.value.copy(preset.sunDir);
  material.uniforms.uCloudLit.value.copy(preset.cloudLit);
  material.uniforms.uCloudMid.value.copy(preset.cloudMid);
  material.uniforms.uCloudShadow.value.copy(preset.cloudShadow);
  material.uniforms.uSkyHorizon.value.copy(preset.skyHorizon);
}

/**
 * Construye una nube cúmulo alta y esponjosa estilo Summer Afternoon / Ghibli:
 * 14–18 puffs desplazados con ruido orgánico formando torres abultadas con base plana.
 */
export function buildSingleCloudGeometry(seed = 101, scale = 1.0) {
  const rand = mulberry32(seed);
  const noise = new SeededNoise(seed ^ 0x4f1bbcdc);
  const baseSphere = new THREE.SphereGeometry(1, 14, 10);
  const sPos = baseSphere.attributes.position;
  const sIdx = baseSphere.index;

  // Silueta clásica de cúmulo de tarde de verano: base ancha y torre central abultada
  const puffs = [
    // Torre central alta (como la nube protagónica del horizonte en Summer Afternoon)
    { x: 0.0,  y: 1.05, z: 0.0,  rx: 1.25, ry: 1.18, rz: 1.05 },
    { x: 0.55, y: 1.48, z: -0.15, rx: 0.92, ry: 0.88, rz: 0.85 },
    { x: -0.65, y: 0.88, z: 0.15, rx: 1.05, ry: 0.95, rz: 0.90 },
    // Hombros laterales amplios
    { x: -1.65, y: 0.42, z: 0.12, rx: 1.15, ry: 0.72, rz: 0.92 },
    { x:  1.55, y: 0.52, z: -0.10, rx: 1.20, ry: 0.78, rz: 0.95 },
    { x: -2.65, y: 0.18, z: 0.05, rx: 0.92, ry: 0.52, rz: 0.78 },
    { x:  2.60, y: 0.22, z: -0.08, rx: 0.95, ry: 0.54, rz: 0.80 },
  ];

  const extra = 8 + Math.floor(rand() * 5);
  for (let i = 0; i < extra; i++) {
    const spread = (rand() - 0.5) * 4.4;
    const centerBias = Math.max(0, 1.0 - Math.abs(spread) / 2.6);
    puffs.push({
      x: spread,
      y: 0.18 + centerBias * (0.45 + rand() * 0.95),
      z: (rand() - 0.5) * 1.15,
      rx: 0.55 + rand() * 0.65,
      ry: 0.45 + rand() * 0.55,
      rz: 0.55 + rand() * 0.55,
    });
  }

  const positions = [];
  const normals = [];
  const cloudYs = [];
  const indices = [];

  let minY = Infinity;
  let maxY = -Infinity;
  const puffVerts = [];

  for (let pIdx = 0; pIdx < puffs.length; pIdx++) {
    const pf = puffs[pIdx];
    const pts = [];
    for (let i = 0; i < sPos.count; i++) {
      const vx = sPos.getX(i);
      const vy = sPos.getY(i);
      const vz = sPos.getZ(i);

      // Leve desplazamiento orgánico para romper la geometría perfecta de esfera
      const n = noise.noise3D(vx * 1.9 + pIdx * 3.1, vy * 1.9, vz * 1.9 - pIdx * 2.3);
      const disp = 1.0 + n * 0.16;

      let py = pf.y + vy * pf.ry * disp;
      // Base plana característica de los cúmulos de verano
      if (py < -0.08) py = -0.08 + (py + 0.08) * 0.14;

      const px = (pf.x + vx * pf.rx * disp) * scale;
      py *= scale;
      const pz = (pf.z + vz * pf.rz * disp) * scale;

      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      pts.push([px, py, pz, vx, vy, vz]);
    }
    puffVerts.push(pts);
  }

  const spanY = Math.max(0.001, maxY - minY);
  let vOffset = 0;

  for (const pts of puffVerts) {
    for (const [px, py, pz, vx, vy, vz] of pts) {
      positions.push(px, py, pz);
      // Normal suavemente elevada hacia arriba para iluminación cálida envolvente
      const l = Math.hypot(vx, vy * 1.2 + 0.35, vz) || 1;
      normals.push(vx / l, (vy * 1.2 + 0.35) / l, vz / l);
      cloudYs.push((py - minY) / spanY);
    }
    for (let i = 0; i < sIdx.count; i++) {
      indices.push(vOffset + sIdx.getX(i));
    }
    vOffset += pts.length;
  }

  baseSphere.dispose();

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('aCloudY', new THREE.Float32BufferAttribute(cloudYs, 1));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Crea un banco panorámico de grandes cúmulos cálidos en el horizonte marino
 * (como las torres de nubes luminosas sobre el horizonte de Summer Afternoon).
 */
export function createCloudRing(seed, preset) {
  const rand = mulberry32(seed ^ 0x6a09e667);
  const material = createCloudMaterial(preset);
  const group = new THREE.Group();

  const cloudCount = 12;
  for (let i = 0; i < cloudCount; i++) {
    const ang = (i / cloudCount) * Math.PI * 2 + (rand() - 0.5) * 0.28;
    const dist = 165 + rand() * 55;
    // Nubes descansando cerca del horizonte marino como grandes cúmulos de verano
    const height = 10 + rand() * 18;
    const scale = 12.0 + rand() * 9.5;

    const geo = buildSingleCloudGeometry(seed + i * 97, scale);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(Math.cos(ang) * dist, height, Math.sin(ang) * dist);
    mesh.rotation.y = -ang + Math.PI * 0.5 + (rand() - 0.5) * 0.35;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  return { group, material };
}
