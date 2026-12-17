import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SeededNoise } from '../core/noise.js';
import { createTerrainMaterial, applyTerrainPreset } from '../shaders/terrainMaterial.js';
import { createRockMaterial, applyRockPreset } from '../shaders/rockMaterial.js';
import { createBushMaterial, applyBushPreset } from '../shaders/bushMaterial.js';
import { createGrassMaterial, applyGrassPreset } from '../shaders/grassMaterial.js';
import { createSeaMaterial, applySeaPreset, buildSeaGeometry } from '../shaders/seaMaterial.js';
import {
  createTreeCanopyMaterial,
  createTreeTrunkMaterial,
  applyTreePresets,
} from '../shaders/treeMaterial.js';
import { createHeightSampler, buildTerrainGeometry, WORLD_CONFIG } from './TerrainBuilder.js';
import { buildRocksGeometry } from './RockBuilder.js';
import { buildTrees } from './TreeBuilder.js';
import { buildBushes } from './BushBuilder.js';
import { buildGrassMesh } from './GrassBuilder.js';

/**
 * Ensambla el mundo costero procedural (isla/terreno, mar con espuma, rocas, árboles,
 * arbustos y pasto instanciado) y construye un único colisionador MeshBVH.
 */
export class WorldManager {
  constructor(scene, initialPreset) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.terrainMaterial = createTerrainMaterial(initialPreset);
    this.seaMaterial = createSeaMaterial(initialPreset);
    this.rockMaterial = createRockMaterial(initialPreset);
    this.bushMaterial = createBushMaterial(initialPreset);
    this.grassMaterial = createGrassMaterial(initialPreset);
    this.treeCanopyMaterial = createTreeCanopyMaterial(initialPreset);
    this.treeTrunkMaterial = createTreeTrunkMaterial(initialPreset);

    this.terrainMesh = null;
    this.seaMesh = null;
    this.rockMesh = null;
    this.treeCanopyMesh = null;
    this.treeTrunkMesh = null;
    this.bushMesh = null;
    this.grassMesh = null;
    this.colliderGeometry = null;
    this.colliderBVH = null;
    this.getHeight = () => 0;
    this.seed = 1042;
  }

  generate(seed) {
    this.seed = seed;
    this.disposeMeshes();

    const noise = new SeededNoise(seed);
    this.getHeight = createHeightSampler(noise);

    // 1) Terreno costero de colinas y playa
    const terrainGeo = buildTerrainGeometry(this.getHeight);
    this.terrainMesh = new THREE.Mesh(terrainGeo, this.terrainMaterial);
    this.terrainMesh.castShadow = true;
    this.terrainMesh.receiveShadow = true;
    this.group.add(this.terrainMesh);

    // 2) Mar estilizado con profundidad de costa y espuma animada
    const seaGeo = buildSeaGeometry(this.getHeight);
    this.seaMesh = new THREE.Mesh(seaGeo, this.seaMaterial);
    this.seaMesh.renderOrder = 1;
    this.group.add(this.seaMesh);

    // 3) Rocas y piedras procedurales
    const { geometry: rockGeo, footprints: rockFootprints } = buildRocksGeometry(seed, noise, this.getHeight);
    this.rockMesh = new THREE.Mesh(rockGeo, this.rockMaterial);
    this.rockMesh.castShadow = true;
    this.rockMesh.receiveShadow = true;
    this.group.add(this.rockMesh);

    // 4) Árboles frondosos (troncos curvos + copas Voronoi)
    const { canopyGeometry, trunkGeometry, trunkFootprints } = buildTrees(
      seed,
      noise,
      this.getHeight,
      rockFootprints
    );
    this.treeCanopyMesh = new THREE.Mesh(canopyGeometry, this.treeCanopyMaterial);
    this.treeCanopyMesh.castShadow = true;
    this.treeCanopyMesh.receiveShadow = true;
    this.group.add(this.treeCanopyMesh);

    this.treeTrunkMesh = new THREE.Mesh(trunkGeometry, this.treeTrunkMaterial);
    this.treeTrunkMesh.castShadow = true;
    this.treeTrunkMesh.receiveShadow = true;
    this.group.add(this.treeTrunkMesh);

    // 5) Arbustos frondosos
    const { geometry: bushGeo, footprints: bushFootprints } = buildBushes(
      seed,
      noise,
      this.getHeight,
      [...rockFootprints, ...trunkFootprints]
    );
    this.bushMesh = new THREE.Mesh(bushGeo, this.bushMaterial);
    this.bushMesh.castShadow = true;
    this.bushMesh.receiveShadow = true;
    this.group.add(this.bushMesh);

    // 6) Matitas de pasto instanciado (1 draw call)
    this.grassMesh = buildGrassMesh(
      seed,
      noise,
      this.getHeight,
      this.grassMaterial,
      [...rockFootprints, ...trunkFootprints],
      bushFootprints
    );
    this.group.add(this.grassMesh);

    // 7) Geometría unificada para colisiones BVH (terreno + rocas + troncos)
    const colliders = [terrainGeo, rockGeo, trunkGeometry].map((geo) => {
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      for (const name of Object.keys(g.attributes)) {
        if (name !== 'position') g.deleteAttribute(name);
      }
      return g;
    });

    this.colliderGeometry = mergeGeometries(colliders, false);
    colliders.forEach((g) => g.dispose());

    this.colliderBVH = new MeshBVH(this.colliderGeometry);
    this.colliderGeometry.boundsTree = this.colliderBVH;
  }

  update(elapsedTime) {
    this.terrainMaterial.uniforms.uTime.value = elapsedTime;
    this.seaMaterial.uniforms.uTime.value = elapsedTime;
    this.bushMaterial.uniforms.uTime.value = elapsedTime;
    this.grassMaterial.uniforms.uTime.value = elapsedTime;
    this.treeCanopyMaterial.uniforms.uTime.value = elapsedTime;
  }

  getSpawnPoint() {
    const x = WORLD_CONFIG.spawnX;
    const z = WORLD_CONFIG.spawnZ;
    return new THREE.Vector3(x, this.getHeight(x, z), z);
  }

  applyLightingPreset(preset) {
    applyTerrainPreset(this.terrainMaterial, preset);
    applySeaPreset(this.seaMaterial, preset);
    applyRockPreset(this.rockMaterial, preset);
    applyBushPreset(this.bushMaterial, preset);
    applyGrassPreset(this.grassMaterial, preset);
    applyTreePresets(this.treeCanopyMaterial, this.treeTrunkMaterial, preset);
  }

  setSnowAmount(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    this.terrainMaterial.uniforms.uSnowAmount.value = v;
    this.rockMaterial.uniforms.uSnowAmount.value = v;
    this.treeCanopyMaterial.uniforms.uSnowAmount.value = v;
    this.bushMaterial.uniforms.uSnowAmount.value = v;
    this.grassMaterial.uniforms.uSnowAmount.value = v;
  }

  setRainWetness(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    this.terrainMaterial.uniforms.uRainWetness.value = v;
  }

  setFogDensity(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    this.terrainMaterial.uniforms.uFogDensity.value = v;
    this.seaMaterial.uniforms.uFogDensity.value = v;
    this.rockMaterial.uniforms.uFogDensity.value = v;
    this.treeCanopyMaterial.uniforms.uFogDensity.value = v;
    this.treeTrunkMaterial.uniforms.uFogDensity.value = v;
    this.bushMaterial.uniforms.uFogDensity.value = v;
    this.grassMaterial.uniforms.uFogDensity.value = v;
  }

  setWindStrength(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    this.seaMaterial.uniforms.uWindStrength.value = v;
    this.treeCanopyMaterial.uniforms.uWindStrength.value = v;
    this.bushMaterial.uniforms.uWindStrength.value = v;
    this.grassMaterial.uniforms.uWindStrength.value = v;
  }

  setLightningFlash(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    this.terrainMaterial.uniforms.uLightning.value = v;
    this.seaMaterial.uniforms.uLightning.value = v;
    this.rockMaterial.uniforms.uLightning.value = v;
    this.treeCanopyMaterial.uniforms.uLightning.value = v;
    this.treeTrunkMaterial.uniforms.uLightning.value = v;
    this.bushMaterial.uniforms.uLightning.value = v;
    this.grassMaterial.uniforms.uLightning.value = v;
  }

  disposeMeshes() {
    for (const key of [
      'terrainMesh',
      'seaMesh',
      'rockMesh',
      'treeCanopyMesh',
      'treeTrunkMesh',
      'bushMesh',
      'grassMesh',
    ]) {
      const mesh = this[key];
      if (mesh) {
        this.group.remove(mesh);
        mesh.geometry.dispose();
        this[key] = null;
      }
    }
    if (this.colliderGeometry) {
      this.colliderGeometry.dispose();
      this.colliderGeometry = null;
      this.colliderBVH = null;
    }
  }
}
