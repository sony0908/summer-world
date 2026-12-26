import * as THREE from 'three';
import { createSketchLines } from '../shaders/sketchEdges.js';

/**
 * Personaje base estilizado inspirado en Summer Afternoon / Studio Ghibli:
 * - Formas redondeadas suaves con vertex colors para celPropMaterial de 2 bandas.
 * - Rig jerárquico articulado (cabeza, torso, brazos, piernas) con 4 animaciones:
 *   'idle', 'walk', 'wave', 'sit'.
 */

function colorizeGeo(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const c = new THREE.Color(hex);
  const count = g.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.computeVertexNormals();
  return g;
}

function makePart(geo, hex, material, { sketch = false, seed = 1, threshold = 34 } = {}) {
  const colored = colorizeGeo(geo, hex);
  geo.dispose();
  const mesh = new THREE.Mesh(colored, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (sketch) {
    mesh.add(createSketchLines(colored, { seed, thresholdAngle: threshold }));
  }
  return mesh;
}

export const CHARACTER_ANIMATIONS = ['idle', 'walk', 'wave', 'sit'];

export function buildSummerCharacter(propMaterial, { seed = 101 } = {}) {
  const pal = {
    skin: '#f2c9a5',
    hair: '#4a3525',
    shirt: '#f6eedc',
    pants: '#4c6d8a',
    shoes: '#8f4b38',
    accent: '#c95443',
    pack: '#a87849',
    hat: '#e6c57a',
    hatBand: '#c95443',
  };

  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const hipY = 0.72;

  // --- PIERNAS ---
  const buildLeg = (side) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(side * 0.11, hipY, 0);

    const upper = makePart(new THREE.CapsuleGeometry(0.082, 0.24, 6, 12), pal.pants, propMaterial);
    upper.position.y = -0.17;
    legPivot.add(upper);

    const lower = makePart(new THREE.CapsuleGeometry(0.066, 0.24, 6, 12), pal.skin, propMaterial);
    lower.position.y = -0.44;
    legPivot.add(lower);

    const shoe = makePart(new THREE.CapsuleGeometry(0.068, 0.11, 6, 10), pal.shoes, propMaterial, {
      sketch: true,
      seed: seed + side * 7,
      threshold: 38,
    });
    shoe.rotation.x = Math.PI * 0.5;
    shoe.position.set(0, -0.65, 0.045);
    legPivot.add(shoe);

    return legPivot;
  };

  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);
  bodyPivot.add(leftLeg, rightLeg);

  // --- TORSO ---
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, hipY, 0);
  bodyPivot.add(torsoGroup);

  const pelvis = makePart(new THREE.SphereGeometry(0.185, 14, 10), pal.pants, propMaterial);
  pelvis.scale.set(1.06, 0.72, 0.88);
  pelvis.position.y = 0.02;
  torsoGroup.add(pelvis);

  const chest = makePart(new THREE.CapsuleGeometry(0.18, 0.26, 8, 14), pal.shirt, propMaterial, {
    sketch: true,
    seed: seed + 11,
    threshold: 38,
  });
  chest.scale.set(1.05, 1.0, 0.84);
  chest.position.y = 0.27;
  torsoGroup.add(chest);

  const collar = makePart(new THREE.TorusGeometry(0.11, 0.032, 8, 16), pal.accent, propMaterial);
  collar.rotation.x = Math.PI * 0.5;
  collar.position.y = 0.48;
  torsoGroup.add(collar);

  // Mochila de viajero
  const pack = makePart(new THREE.BoxGeometry(0.28, 0.32, 0.16), pal.pack, propMaterial, {
    sketch: true,
    seed: seed + 23,
    threshold: 28,
  });
  pack.position.set(0, 0.29, -0.20);
  torsoGroup.add(pack);

  const flap = makePart(new THREE.BoxGeometry(0.29, 0.09, 0.175), pal.accent, propMaterial);
  flap.position.set(0, 0.42, -0.205);
  torsoGroup.add(flap);

  // --- BRAZOS ---
  const buildArm = (side) => {
    const armPivot = new THREE.Group();
    armPivot.position.set(side * 0.23, 0.44, 0);

    const sleeve = makePart(new THREE.CapsuleGeometry(0.068, 0.16, 6, 10), pal.shirt, propMaterial);
    sleeve.position.y = -0.10;
    armPivot.add(sleeve);

    const forearm = makePart(new THREE.CapsuleGeometry(0.056, 0.20, 6, 10), pal.skin, propMaterial);
    forearm.position.y = -0.29;
    armPivot.add(forearm);

    const hand = makePart(new THREE.SphereGeometry(0.055, 10, 8), pal.skin, propMaterial);
    hand.position.y = -0.43;
    armPivot.add(hand);

    return armPivot;
  };

  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);
  torsoGroup.add(leftArm, rightArm);

  // --- CABEZA Y SOMBRERO DE PAJA ---
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.52, 0);
  torsoGroup.add(headPivot);

  const neck = makePart(new THREE.CylinderGeometry(0.062, 0.072, 0.10, 10), pal.skin, propMaterial);
  neck.position.y = 0.03;
  headPivot.add(neck);

  const head = makePart(new THREE.SphereGeometry(0.195, 16, 14), pal.skin, propMaterial);
  head.scale.set(0.96, 1.02, 0.95);
  head.position.y = 0.22;
  headPivot.add(head);

  const eyeL = makePart(new THREE.SphereGeometry(0.022, 8, 8), '#241f1c', propMaterial);
  eyeL.position.set(-0.068, 0.225, 0.172);
  const eyeR = makePart(new THREE.SphereGeometry(0.022, 8, 8), '#241f1c', propMaterial);
  eyeR.position.set(0.068, 0.225, 0.172);
  headPivot.add(eyeL, eyeR);

  const hairCap = makePart(
    new THREE.SphereGeometry(0.208, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62),
    pal.hair,
    propMaterial
  );
  hairCap.position.set(0, 0.24, -0.015);
  hairCap.rotation.x = -0.18;
  headPivot.add(hairCap);

  const hatGroup = new THREE.Group();
  hatGroup.position.set(0, 0.35, -0.01);
  hatGroup.rotation.x = -0.10;

  const brim = makePart(new THREE.CylinderGeometry(0.36, 0.39, 0.028, 22), pal.hat, propMaterial, {
    sketch: true,
    seed: seed + 41,
    threshold: 30,
  });
  hatGroup.add(brim);

  const crown = makePart(new THREE.CylinderGeometry(0.175, 0.205, 0.145, 18), pal.hat, propMaterial, {
    sketch: true,
    seed: seed + 43,
    threshold: 32,
  });
  crown.position.y = 0.075;
  hatGroup.add(crown);

  const band = makePart(new THREE.CylinderGeometry(0.202, 0.208, 0.038, 18), pal.hatBand, propMaterial);
  band.position.y = 0.032;
  hatGroup.add(band);

  headPivot.add(hatGroup);

  let activeAnim = 'idle';

  function resetPose() {
    bodyPivot.position.set(0, 0, 0);
    torsoGroup.rotation.set(0, 0, 0);
    headPivot.rotation.set(0, 0, 0);
    leftArm.rotation.set(0, 0, 0.08);
    rightArm.rotation.set(0, 0, -0.08);
    leftLeg.rotation.set(0, 0, 0);
    rightLeg.rotation.set(0, 0, 0);
  }
  resetPose();

  function setAnimation(name) {
    activeAnim = CHARACTER_ANIMATIONS.includes(name) ? name : 'idle';
    resetPose();
  }

  function update(elapsed) {
    const t = elapsed + (seed % 17) * 0.37;
    if (activeAnim === 'idle') {
      bodyPivot.position.y = Math.sin(t * 2.1) * 0.018;
      torsoGroup.rotation.z = Math.sin(t * 1.05) * 0.025;
      headPivot.rotation.y = Math.sin(t * 0.75) * 0.14;
      headPivot.rotation.x = Math.sin(t * 1.4) * 0.04;
      leftArm.rotation.x = Math.sin(t * 1.6) * 0.06;
      rightArm.rotation.x = -Math.sin(t * 1.6) * 0.06;
      leftLeg.rotation.x = 0;
      rightLeg.rotation.x = 0;
    } else if (activeAnim === 'walk') {
      const cyc = t * 5.2;
      const swing = Math.sin(cyc);
      bodyPivot.position.y = Math.abs(Math.cos(cyc)) * 0.045;
      torsoGroup.rotation.x = 0.07;
      torsoGroup.rotation.y = swing * 0.08;
      headPivot.rotation.y = -swing * 0.05;
      leftLeg.rotation.x = swing * 0.56;
      rightLeg.rotation.x = -swing * 0.56;
      leftArm.rotation.x = -swing * 0.48;
      rightArm.rotation.x = swing * 0.48;
    } else if (activeAnim === 'wave') {
      bodyPivot.position.y = Math.sin(t * 2.4) * 0.02;
      headPivot.rotation.y = Math.sin(t * 1.2) * 0.10;
      headPivot.rotation.z = Math.sin(t * 2.0) * 0.05;
      leftArm.rotation.x = 0.05;
      leftArm.rotation.z = 0.12;
      rightArm.rotation.x = -0.35;
      rightArm.rotation.z = -2.45 + Math.sin(t * 6.8) * 0.32;
    } else if (activeAnim === 'sit') {
      bodyPivot.position.y = -0.34;
      torsoGroup.rotation.x = -0.05;
      headPivot.rotation.y = Math.sin(t * 0.7) * 0.16;
      leftLeg.rotation.x = -1.35;
      rightLeg.rotation.x = -1.35;
      leftArm.rotation.x = -0.38;
      rightArm.rotation.x = -0.38;
    }
  }

  return {
    group: root,
    animations: [...CHARACTER_ANIMATIONS],
    getAnimation: () => activeAnim,
    setAnimation,
    update,
  };
}
