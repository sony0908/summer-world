import * as THREE from 'three';

/**
 * Domo de cielo azul veraniego limpio y luminoso (sin ruido borroso).
 * Las nubes ahora son esculturas 3D reales en CloudBuilder.js para bordes nítidos estilo Ghibli.
 */
export function createSkyDome(preset) {
  const geometry = new THREE.SphereGeometry(240, 32, 20);

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    uniforms: {
      uSunDir: { value: preset.sunDir.clone() },
      uSkyTop: { value: preset.skyTop.clone() },
      uSkyMid: { value: preset.skyMid.clone() },
      uSkyHorizon: { value: preset.skyHorizon.clone() },
      uCloudLit: { value: preset.cloudLit.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec3 vDir;

      uniform vec3 uSunDir;
      uniform vec3 uSkyTop;
      uniform vec3 uSkyMid;
      uniform vec3 uSkyHorizon;
      uniform vec3 uCloudLit;

      void main() {
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y, 0.0, 1.0);

        // Gradiente limpio y vibrante de tarde de verano
        vec3 sky = mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.24, h));
        sky = mix(sky, uSkyTop, smoothstep(0.20, 0.78, h));

        // Halo solar cálido suave + disco solar limpio
        float sunDot = max(dot(dir, uSunDir), 0.0);
        sky += uCloudLit * pow(sunDot, 10.0) * 0.16;
        float sunDisc = smoothstep(0.9968, 0.9986, sunDot);
        sky = mix(sky, vec3(1.0, 0.98, 0.92), sunDisc * 0.92);

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;
  return mesh;
}

export function applySkyPreset(skyMesh, preset) {
  const u = skyMesh.material.uniforms;
  u.uSunDir.value.copy(preset.sunDir);
  u.uSkyTop.value.copy(preset.skyTop);
  u.uSkyMid.value.copy(preset.skyMid);
  u.uSkyHorizon.value.copy(preset.skyHorizon);
  u.uCloudLit.value.copy(preset.cloudLit);
}
