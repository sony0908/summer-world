import * as THREE from 'three';
import { SeededNoise } from '../core/noise.js';
import { createCelPropMaterial, applyCelPropPreset } from '../shaders/celPropMaterial.js';
import { createSketchLines } from '../shaders/sketchEdges.js';
import {
  createTreeCanopyMaterial,
  createPineCanopyMaterial,
  createTreeTrunkMaterial,
  applyTreePresets,
} from '../shaders/treeMaterial.js';
import {
  buildCoastalHouseGeometry,
  buildWoodenShedGeometry,
  buildDormerHouseGeometry,
  buildLowPorchHouseGeometry,
  buildLShapedHouseGeometry,
  buildFlatTowerHouseGeometry,
} from '../world/HouseBuilder.js';
import { assembleSnowyTownhouse, assembleSnowyWatermill } from '../world/ModularAssembler.js';
import { buildWoodenWalkwayGeometry } from '../world/HillsideFoundationBuilder.js';
import { buildConicalPine } from '../world/PineBuilder.js';
import { buildSingleTreeArchetype } from '../world/TreeBuilder.js';
import { buildPalmTreeGeometry } from '../world/PalmBuilder.js';
import { buildStreetLampGeometry, buildWoodenBenchGeometry } from '../world/PropBuilder.js';
import { createBirdFlock } from '../world/BirdBuilder.js';
import { buildSummerCharacter } from '../world/CharacterBuilder.js';

/**
 * Mini visor 3D en vivo para previsualizar cualquier estructura/prop del Estudio
 * antes de colocarla en la escena. Encuadra automáticamente con Box3 y solo
 * renderiza cuando el panel de Escena está visible.
 */
export class AssetPreviewer {
  constructor(canvas, initialPreset) {
    this.canvas = canvas;
    this.preset = initialPreset;
    this.isSnowy = false;
    this.currentTypeId = null;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'low-power',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(canvas.clientWidth || 256, canvas.clientHeight || 138, false);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, (canvas.clientWidth || 256) / (canvas.clientHeight || 138), 0.1, 120);

    // Iluminación frontal limpia para el mini visor (sol hacia la cámara)
    this.previewPreset = this._makePreviewPreset(initialPreset);

    this.propMat = createCelPropMaterial(this.previewPreset, { fog: false });
    this.treeCanopyMat = createTreeCanopyMaterial(this.previewPreset);
    this.pineCanopyMat = createPineCanopyMaterial(this.previewPreset);
    this.treeTrunkMat = createTreeTrunkMaterial(this.previewPreset);

    this.root = null;
    this.updater = null;
    this.angle = 0.45;
  }

  _makePreviewPreset(base) {
    return {
      ...base,
      sunDir: new THREE.Vector3(-base.sunDir.x, Math.max(0.45, base.sunDir.y), -base.sunDir.z).normalize(),
    };
  }

  _disposeCurrent() {
    if (!this.root) return;
    this.scene.remove(this.root);
    this.root.traverse((c) => {
      if ((c.isMesh || c.isLineSegments) && c.geometry) c.geometry.dispose();
      if (c.isLineSegments && c.material) c.material.dispose();
    });
    this.root = null;
    this.updater = null;
  }

  showAsset(typeId) {
    this.currentTypeId = typeId;
    this._disposeCurrent();

    const seed = 1042;
    const noise = new SeededNoise(seed);
    let obj = null;

    const makeCel = (geo, threshold = 26) => {
      const m = new THREE.Mesh(geo, this.propMat);
      m.add(createSketchLines(geo, { seed, thresholdAngle: threshold }));
      return m;
    };

    switch (typeId) {
      case 'coastal_house': obj = makeCel(buildCoastalHouseGeometry(seed)); break;
      case 'dormer_house': obj = makeCel(buildDormerHouseGeometry(seed)); break;
      case 'porch_house': obj = makeCel(buildLowPorchHouseGeometry(seed)); break;
      case 'l_house': obj = makeCel(buildLShapedHouseGeometry(seed)); break;
      case 'tower_house': obj = makeCel(buildFlatTowerHouseGeometry(seed)); break;
      case 'shed': obj = makeCel(buildWoodenShedGeometry(seed), 28); break;
      case 'snowy_townhouse': obj = makeCel(assembleSnowyTownhouse(seed)); break;
      case 'snowy_watermill': obj = makeCel(assembleSnowyWatermill(seed)); break;
      case 'wooden_walkway': obj = makeCel(buildWoodenWalkwayGeometry(6.4, 1.7, 2.2), 28); break;
      case 'lamp': obj = makeCel(buildStreetLampGeometry(), 26); break;
      case 'bench': obj = makeCel(buildWoodenBenchGeometry({ snowy: this.isSnowy }), 26); break;
      case 'palm': obj = new THREE.Mesh(buildPalmTreeGeometry(seed), this.propMat); break;
      case 'pine': {
        const p = buildConicalPine(seed);
        const g = new THREE.Group();
        g.add(new THREE.Mesh(p.canopyGeometry, this.pineCanopyMat));
        g.add(new THREE.Mesh(p.trunkGeometry, this.treeTrunkMat));
        obj = g;
        break;
      }
      case 'tree': {
        const tr = buildSingleTreeArchetype(0, seed, noise);
        const g = new THREE.Group();
        g.add(new THREE.Mesh(tr.canopyGeometry, this.treeCanopyMat));
        g.add(new THREE.Mesh(tr.trunkGeometry, this.treeTrunkMat));
        obj = g;
        break;
      }
      case 'birds': {
        const flock = createBirdFlock(7, seed);
        obj = flock.mesh;
        this.updater = flock.update;
        break;
      }
      case 'char_summer': {
        const ch = buildSummerCharacter(this.propMat, { seed });
        obj = ch.group;
        this.updater = ch.update;
        break;
      }
      default:
        return;
    }

    // Centrar automáticamente en el origen y calcular distancia óptima de cámara
    const wrapper = new THREE.Group();
    wrapper.add(obj);
    const box = new THREE.Box3().setFromObject(wrapper);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    if (typeId !== 'birds') {
      obj.position.set(-center.x, -center.y, -center.z);
    }
    const radius = Math.max(1.2, Math.hypot(size.x, size.y, size.z) * 0.5);
    const dist = typeId === 'birds' ? 8.5 : (radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov * 0.5))) * 1.08;

    this.camera.position.set(dist * 0.72, dist * 0.44, dist * 0.78);
    this.camera.lookAt(0, 0, 0);

    this.root = wrapper;
    this.angle = 0.45;
    this.scene.add(this.root);
    this.render(0, 0);
  }

  applyLightingPreset(preset) {
    this.preset = preset;
    this.previewPreset = this._makePreviewPreset(preset);
    applyCelPropPreset(this.propMat, this.previewPreset);
    applyTreePresets(this.treeCanopyMat, this.treeTrunkMat, this.previewPreset);
    applyTreePresets(this.pineCanopyMat, null, this.previewPreset);
  }

  setSnowAmount(amount) {
    const snowy = amount > 0.5;
    this.treeCanopyMat.uniforms.uSnowAmount.value = amount;
    this.pineCanopyMat.uniforms.uSnowAmount.value = amount;
    if (snowy !== this.isSnowy) {
      this.isSnowy = snowy;
      if (this.currentTypeId === 'bench') {
        this.showAsset('bench');
      }
    }
  }

  render(dt, elapsed) {
    if (!this.root) return;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w > 0 && h > 0 && (this.canvas.width !== Math.round(w * this.renderer.getPixelRatio()) || this.canvas.height !== Math.round(h * this.renderer.getPixelRatio()))) {
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }

    this.angle += dt * 0.55;
    this.root.rotation.y = this.angle;
    this.treeCanopyMat.uniforms.uTime.value = elapsed;
    this.pineCanopyMat.uniforms.uTime.value = elapsed;
    if (this.updater) this.updater(elapsed);

    this.renderer.render(this.scene, this.camera);
  }
}
