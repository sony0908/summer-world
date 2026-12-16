import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';

/**
 * Material cel-shaded escultórico para nubes cúmulos 3D estilo Summer Afternoon / Ghibli:
 * cima crema cálida brillante, banda media durazno suave y base lavanda-celeste plana.
 */
export function createCloudMaterial(preset) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: preset.sunDir.clone() },
      uCloudLit: { value: preset.cloudLit.clone() },
      uCloudMid: { value: preset.cloudMid.clone() },
      uCloudShadow: { value: preset.cloudShadow.clone() },
      uFogColor: { value: preset.fogColor.clone() },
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
      uniform vec3 uFogColor;

      void main() {
        vec3 N = normalize(vWorldNormal);
        float ndotl = dot(N, uSunDir);

        // Iluminación combinada: dirección solar + altura dentro del cúmulo (base más fresca)
        float shade = ndotl * 0.58 + vCloudY * 0.52;

        // 3 bandas suaves pero nítidas estilo pintura Ghibli (crema -> durazno -> sombra fría)
        float midBand = smoothstep(0.18, 0.34, shade);
        float litBand = smoothstep(0.50, 0.64, shade);

        vec3 color = mix(uCloudShadow, uCloudMid, midBand);
        color = mix(color, uCloudLit, litBand);

        // Leve integración atmosférica para nubes muy lejanas
        float dist = length(vWorldPos - cameraPosition);
        float fog = smoothstep(140.0, 260.0, dist);
        color = mix(color, uFogColor, fog * 0.45);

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
  material.uniforms.uFogColor.value.copy(preset.fogColor);
}

/**
 * Construye una sola nube cúmulo 3D escultórica (base plana + torre de puffs abultados)
 * reutilizable tanto en el cielo del juego como en el catálogo 3D.
 */
export function buildSingleCloudGeometry(seed = 101, scale = 1.0) {
  const rand = mulberry32(seed);
  const baseSphere = new THREE.SphereGeometry(1, 14, 10);
  const sPos = baseSphere.attributes.position;
  const sIdx = baseSphere.index;

  // Definir 7 a 11 puffs formando un cúmulo clásico de tarde de verano (ancho abajo, abultado arriba)
  const puffs = [
    // Torre central principal
    { x: 0, y: 0.62, z: 0, rx: 1.15, ry: 1.05, rz: 0.95 },
    { x: -0.95, y: 0.22, z: 0.12, rx: 0.95, ry: 0.72, rz: 0.85 },
    { x: 0.95, y: 0.28, z: -0.10, rx: 1.02, ry: 0.78, rz: 0.86 },
  ];

  const extra = 5 + Math.floor(rand() * 4);
  for (let i = 0; i < extra; i++) {
    const side = (i % 2 === 0 ? 1 : -1) * (0.45 + rand() * 1.55);
    const isTop = rand() > 0.55;
    puffs.push({
      x: side,
      y: isTop ? 0.55 + rand() * 0.65 : 0.05 + rand() * 0.35,
      z: (rand() - 0.5) * 0.95,
      rx: 0.58 + rand() * 0.58,
      ry: 0.45 + rand() * 0.50,
      rz: 0.55 + rand() * 0.50,
    });
  }

  const positions = [];
  const normals = [];
  const cloudYs = [];
  const indices = [];

  let minY = Infinity;
  let maxY = -Infinity;
  const puffVerts = [];

  for (const pf of puffs) {
    const pts = [];
    for (let i = 0; i < sPos.count; i++) {
      const vx = sPos.getX(i);
      const vy = sPos.getY(i);
      const vz = sPos.getZ(i);

      // Aplanar suavemente la parte inferior de cada cúmulo (base plana de nube real)
      let py = pf.y + vy * pf.ry;
      if (py < -0.15) py = -0.15 + (py + 0.15) * 0.18;

      const px = (pf.x + vx * pf.rx) * scale;
      py *= scale;
      const pz = (pf.z + vz * pf.rz) * scale;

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
      // Normal suavemente mezclada entre el puff y el domo general del cúmulo
      const l = Math.hypot(vx, vy * 1.15 + 0.25, vz) || 1;
      normals.push(vx / l, (vy * 1.15 + 0.25) / l, vz / l);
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
 * Crea un anillo panorámico de nubes cúmulos 3D flotando alrededor del horizonte
 * dejando abundante cielo azul despejado (como en Summer Afternoon).
 */
export function createCloudRing(seed, preset) {
  const rand = mulberry32(seed ^ 0x6a09e667);
  const material = createCloudMaterial(preset);
  const group = new THREE.Group();

  const cloudCount = 14;
  for (let i = 0; i < cloudCount; i++) {
    const ang = (i / cloudCount) * Math.PI * 2 + (rand() - 0.5) * 0.32;
    const dist = 128 + rand() * 52;
    const height = 22 + rand() * 28;
    const scale = 8.5 + rand() * 8.5;

    const geo = buildSingleCloudGeometry(seed + i * 97, scale);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(Math.cos(ang) * dist, height, Math.sin(ang) * dist);
    // Orientar las nubes mirando hacia el centro para máxima presencia escultórica
    mesh.rotation.y = -ang + Math.PI * 0.5 + (rand() - 0.5) * 0.4;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  return { group, material };
}
