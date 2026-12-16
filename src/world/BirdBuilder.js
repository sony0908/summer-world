import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';

/**
 * Bandada de pájaros estilizados volando en círculos suaves con aleteo animado en GPU.
 * Ideal para dar vida al cielo tanto en el catálogo como sobre las colinas del juego.
 */
export function createBirdFlock(count = 7, seed = 303) {
  const rand = mulberry32(seed);

  // Geometría estilizada de un pájaro (cuerpo + 2 alas con atributo aWing para aletear)
  const positions = [
    // Ala izquierda (2 triángulos formando ala elegante)
    0.0, 0.0,  0.14,  -0.42, 0.05, -0.02,   0.0, 0.0, -0.14,
   -0.42, 0.05, -0.02, -0.78, 0.02, -0.16,  -0.18, 0.0, -0.10,
    // Ala derecha
    0.0, 0.0,  0.14,   0.0, 0.0, -0.14,    0.42, 0.05, -0.02,
    0.42, 0.05, -0.02,  0.18, 0.0, -0.10,   0.78, 0.02, -0.16,
    // Cuerpo y cola estilizados
    0.0, 0.03,  0.26,  -0.07, 0.0, -0.22,   0.07, 0.0, -0.22,
  ];
  const wingWeights = [
    0.0, 0.55, 0.0,
    0.55, 1.0, 0.25,
    0.0, 0.0, 0.55,
    0.55, 0.25, 1.0,
    0.0, 0.0, 0.0,
  ];

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aWing', new THREE.Float32BufferAttribute(wingWeights, 1));
  geometry.computeVertexNormals();

  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColorLit: { value: new THREE.Color(0xfaf5e8) },
      uColorDark: { value: new THREE.Color(0x526273) },
    },
    vertexShader: /* glsl */ `
      attribute float aWing;
      attribute float aPhase;

      uniform float uTime;

      varying float vWing;

      void main() {
        vec3 pos = position;
        float flap = sin(uTime * 6.8 + aPhase) * 0.34;
        pos.y += flap * aWing;
        pos.x *= 1.0 - abs(flap) * 0.14 * aWing;

        vWing = aWing;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying float vWing;
      uniform vec3 uColorLit;
      uniform vec3 uColorDark;

      void main() {
        // Cuerpo crema luminoso y puntas de alas gris-azulado suave
        vec3 col = mix(uColorLit, uColorDark, smoothstep(0.55, 0.95, vWing));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false;

  const birds = [];
  const phases = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    phases[i] = rand() * Math.PI * 2;
    birds.push({
      radius: 1.6 + rand() * 2.2,
      speed: 0.45 + rand() * 0.32,
      angle: rand() * Math.PI * 2,
      height: (rand() - 0.5) * 1.4,
      bobAmp: 0.18 + rand() * 0.22,
      scale: 0.72 + rand() * 0.42,
    });
  }
  geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));

  const dummy = new THREE.Object3D();

  function update(elapsed) {
    material.uniforms.uTime.value = elapsed;
    for (let i = 0; i < count; i++) {
      const b = birds[i];
      const ang = b.angle + elapsed * b.speed;
      const x = Math.cos(ang) * b.radius;
      const z = Math.sin(ang) * b.radius;
      const y = b.height + Math.sin(elapsed * 1.4 + b.angle) * b.bobAmp;

      dummy.position.set(x, y, z);
      // Orientar en la dirección tangente del vuelo circular con suave alabeo
      dummy.rotation.set(0, -ang, 0.22);
      dummy.scale.setScalar(b.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  update(0);
  return { mesh, update };
}
