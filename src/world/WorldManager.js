import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SeededNoise } from '../core/noise.js';
import { createTerrainMaterial, applyTerrainPreset } from '../shaders/terrainMaterial.js';
import { createRockMaterial, applyRockPreset } from '../shaders/rockMaterial.js';
import { createHeightSampler, buildTerrainGeometry, WORLD_CONFIG } from './TerrainBuilder.js';
import { buildRocksGeometry } from './RockBuilder.js';

/**
 * Ensambla el mundo procedural (terreno + rocas) y construye un único colisionador MeshBVH
 * para colisiones exactas en primera persona (igual que el pipeline de Summer Afternoon / Messenger).
 */
export class WorldManager {
  constructor(scene, initialPreset) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.terrainMaterial = createTerrainMaterial(initialPreset);
    this.rockMaterial = createRockMaterial(initialPreset);

    this.terrainMesh = null;
    this.rockMesh = null;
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

    // 1) Terreno de colinas
    const terrainGeo = buildTerrainGeometry(this.getHeight);
    this.terrainMesh = new THREE.Mesh(terrainGeo, this.terrainMaterial);
    this.terrainMesh.castShadow = true;
    this.terrainMesh.receiveShadow = true;
    this.group.add(this.terrainMesh);

    // 2) Rocas y piedras procedurales
    const rockGeo = buildRocksGeometry(seed, noise, this.getHeight);
    this.rockMesh = new THREE.Mesh(rockGeo, this.rockMaterial);
    this.rockMesh.castShadow = true;
    this.rockMesh.receiveShadow = true;
    this.group.add(this.rockMesh);

    // 3) Geometría unificada para colisiones BVH (terreno + rocas)
    const tPosOnly = terrainGeo.index ? terrainGeo.toNonIndexed() : terrainGeo.clone();
    const rPosOnly = rockGeo.index ? rockGeo.toNonIndexed() : rockGeo.clone();

    for (const g of [tPosOnly, rPosOnly]) {
      for (const name of Object.keys(g.attributes)) {
        if (name !== 'position') g.deleteAttribute(name);
      }
    }

    this.colliderGeometry = mergeGeometries([tPosOnly, rPosOnly], false);
    tPosOnly.dispose();
    rPosOnly.dispose();

    this.colliderBVH = new MeshBVH(this.colliderGeometry);
    this.colliderGeometry.boundsTree = this.colliderBVH;
  }

  getSpawnPoint() {
    const x = WORLD_CONFIG.spawnX;
    const z = WORLD_CONFIG.spawnZ;
    return new THREE.Vector3(x, this.getHeight(x, z), z);
  }

  applyLightingPreset(preset) {
    applyTerrainPreset(this.terrainMaterial, preset);
    applyRockPreset(this.rockMaterial, preset);
  }

  disposeMeshes() {
    if (this.terrainMesh) {
      this.group.remove(this.terrainMesh);
      this.terrainMesh.geometry.dispose();
      this.terrainMesh = null;
    }
    if (this.rockMesh) {
      this.group.remove(this.rockMesh);
      this.rockMesh.geometry.dispose();
      this.rockMesh = null;
    }
    if (this.colliderGeometry) {
      this.colliderGeometry.dispose();
      this.colliderGeometry = null;
      this.colliderBVH = null;
    }
  }
}
