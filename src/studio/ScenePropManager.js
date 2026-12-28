import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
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
import { buildConicalPine } from '../world/PineBuilder.js';
import { buildSingleTreeArchetype } from '../world/TreeBuilder.js';
import { buildPalmTreeGeometry } from '../world/PalmBuilder.js';
import { buildStreetLampGeometry, buildWoodenBenchGeometry } from '../world/PropBuilder.js';
import { createBirdFlock } from '../world/BirdBuilder.js';
import { buildSummerCharacter } from '../world/CharacterBuilder.js';
import {
  sampleFootprintHeights,
  buildHillsideFoundationGeometry,
  buildWoodenWalkwayGeometry,
} from '../world/HillsideFoundationBuilder.js';

const HOUSE_ASSET_IDS = new Set([
  'coastal_house',
  'dormer_house',
  'porch_house',
  'l_house',
  'tower_house',
  'shed',
  'snowy_townhouse',
  'snowy_watermill',
]);

export const STUDIO_ASSET_CATALOG = [
  { id: 'char_summer', label: 'Viajero de Verano', group: 'Personajes' },
  { id: 'coastal_house', label: 'Cabaña costera', group: 'Casas' },
  { id: 'dormer_house', label: 'Casa buhardillas', group: 'Casas' },
  { id: 'porch_house', label: 'Casita con porche', group: 'Casas' },
  { id: 'l_house', label: 'Casa en L', group: 'Casas' },
  { id: 'tower_house', label: 'Torre mirador', group: 'Casas' },
  { id: 'shed', label: 'Cobertizo', group: 'Casas' },
  { id: 'snowy_townhouse', label: 'Casa alpina nevada', group: 'Casas' },
  { id: 'snowy_watermill', label: 'Molino nevado', group: 'Casas' },
  { id: 'wooden_walkway', label: 'Pasadizo de madera', group: 'Estructuras' },
  { id: 'pine', label: 'Pino oscuro', group: 'Naturaleza' },
  { id: 'tree', label: 'Árbol frondoso', group: 'Naturaleza' },
  { id: 'palm', label: 'Palmera costera', group: 'Naturaleza' },
  { id: 'lamp', label: 'Farol', group: 'Props' },
  { id: 'bench', label: 'Banca madera', group: 'Props' },
  { id: 'birds', label: 'Pájaros volando', group: 'Fauna' },
];

/**
 * Crea un ShaderMaterial cel-shaded gouache de 3 bandas para modelos .glb importados
 * (soporta textura difusa, SkinnedMesh de Mixamo/VRoid y MorphTargets), siguiendo la skill juegos-ghibli.
 */
function createGhibliTexturedCelMaterial(preset, mapTexture, baseColor = new THREE.Color(0.88, 0.85, 0.80)) {
  return new THREE.ShaderMaterial({
    lights: true,
    side: THREE.DoubleSide,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.lights,
      {
        uMap: { value: mapTexture || null },
        uHasMap: { value: mapTexture ? 1.0 : 0.0 },
        uBaseColor: { value: baseColor.clone() },
        uSunDir: { value: preset.sunDir.clone() },
        uSunColor: { value: preset.sunColor.clone() },
        uShadowTint: { value: preset.shadowTint.clone() },
        uFogColor: { value: preset.fogColor.clone() },
        uFogDensity: { value: 0.0 },
        uLightning: { value: 0.0 },
      },
    ]),
    vertexShader: /* glsl */ `
      #define HAS_NORMAL
      #include <common>
      #include <morphtarget_pars_vertex>
      #include <skinning_pars_vertex>
      #include <shadowmap_pars_vertex>

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        vUv = uv;
        #include <beginnormal_vertex>
        #include <morphnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <defaultnormal_vertex>

        #include <begin_vertex>
        #include <morphtarget_vertex>
        #include <skinning_vertex>

        vec4 worldPosition = modelMatrix * vec4(transformed, 1.0);
        vec4 mvPosition = viewMatrix * worldPosition;
        vWorldPos = worldPosition.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        gl_Position = projectionMatrix * mvPosition;
        #include <shadowmap_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <packing>
      #include <shadowmap_pars_fragment>

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      uniform sampler2D uMap;
      uniform float uHasMap;
      uniform vec3 uBaseColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uShadowTint;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uLightning;

      float calcRoundedDirectionalShadow() {
        float shadow = 1.0;
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
          DirectionalLightShadow dirShadow = directionalLightShadows[0];
          vec4 coord = vDirectionalShadowCoord[0];
          vec3 proj = coord.xyz / coord.w;
          float raw = getShadow(
            directionalShadowMap[0],
            dirShadow.shadowMapSize,
            dirShadow.shadowIntensity,
            dirShadow.shadowBias,
            dirShadow.shadowRadius,
            coord
          );
          float rounded = smoothstep(0.45, 0.55, raw);
          vec2 edge = smoothstep(0.02, 0.12, proj.xy) * smoothstep(0.02, 0.12, 1.0 - proj.xy);
          shadow = mix(1.0, rounded, edge.x * edge.y);
        #endif
        return shadow;
      }

      void main() {
        vec3 albedo = uBaseColor;
        if (uHasMap > 0.5) {
          vec3 texCol = texture2D(uMap, vUv).rgb;
          // Levantar sombras oscuras capturadas en foto y suavizar hacia paleta gouache limpia
          texCol = max(texCol, vec3(0.20));
          float luma = dot(texCol, vec3(0.299, 0.587, 0.114));
          texCol = mix(vec3(luma), texCol, 1.12);
          albedo = texCol * uBaseColor;
        }

        vec3 N = normalize(vWorldNormal);
        float ndotl = dot(N, uSunDir);
        float shadow = calcRoundedDirectionalShadow();

        float w = max(fwidth(ndotl), 0.014);
        float midBand = smoothstep(-0.08 - w, -0.08 + w, ndotl);
        float litBand = min(smoothstep(0.22 - w, 0.22 + w, ndotl), shadow);

        vec3 darkCol = albedo * mix(uShadowTint, vec3(0.54, 0.60, 0.68), 0.45);
        vec3 midCol  = albedo * mix(vec3(0.86, 0.85, 0.84), uSunColor, 0.35);
        vec3 litCol  = albedo * uSunColor * 1.05;

        vec3 color = mix(darkCol, midCol, midBand);
        color = mix(color, litCol, litBand);
        color += albedo * vec3(0.26, 0.32, 0.42) * uLightning;

        float dist = length(vWorldPos - cameraPosition);
        float fogNear = mix(54.0, 6.0, uFogDensity);
        float fogFar = mix(165.0, 34.0, uFogDensity);
        float fog = smoothstep(fogNear, fogFar, dist);
        color = mix(color, uFogColor, fog * mix(0.85, 0.96, uFogDensity));

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}

/**
 * Administra los objetos 3D colocados en el Estudio de Grabación:
 * colocación en terreno, selección, mover/rotar/escalar/borrar, animación de pájaros
 * e importación de archivos .glb externos con estilizado automático Ghibli.
 */
export class ScenePropManager {
  constructor(scene, initialPreset) {
    this.scene = scene;
    this.preset = initialPreset;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.propMaterial = createCelPropMaterial(initialPreset, { fog: true });
    this.treeCanopyMaterial = createTreeCanopyMaterial(initialPreset);
    this.pineCanopyMaterial = createPineCanopyMaterial(initialPreset);
    this.treeTrunkMaterial = createTreeTrunkMaterial(initialPreset);

    this.items = []; // { id, type, label, object, updater, customMats }
    this.selectedId = null;
    this.nextSeed = 2026;
    this.isSnowy = false;
    this.gltfLoader = new GLTFLoader();
    this._onSelectChange = () => {};

    // Aro indicador del objeto seleccionado (se oculta durante la grabación)
    const ringGeo = new THREE.RingGeometry(1.4, 1.65, 36);
    ringGeo.rotateX(-Math.PI * 0.5);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x2f7d5b,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.selectionRing = new THREE.Mesh(ringGeo, ringMat);
    this.selectionRing.visible = false;
    this.selectionRing.renderOrder = 8;
    this.scene.add(this.selectionRing);
  }

  onSelectChange(cb) {
    this._onSelectChange = cb;
  }

  setSelectionVisible(visible) {
    if (!visible) {
      this.selectionRing.visible = false;
    } else {
      this._syncSelectionRing();
    }
  }

  _syncSelectionRing() {
    const item = this.getSelected();
    if (!item) {
      this.selectionRing.visible = false;
      return;
    }
    this.selectionRing.visible = true;
    this.selectionRing.position.set(
      item.object.position.x,
      item.object.position.y + 0.08,
      item.object.position.z
    );
    const s = Math.max(1.0, item.object.scale.x * 1.35);
    this.selectionRing.scale.set(s, 1, s);
  }

  getSelected() {
    return this.items.find((x) => x.id === this.selectedId) || null;
  }

  selectItem(id) {
    this.selectedId = id;
    this._syncSelectionRing();
    this._onSelectChange(this.getSelected(), this.items);
  }

  placeAsset(typeId, worldPos, getHeight = null) {
    const seed = this.nextSeed++;
    const noise = new SeededNoise(seed);
    let root = null;
    let updater = null;
    let baseW = 0;
    let baseD = 0;

    const makeCelMesh = (geo, threshold = 26) => {
      geo.computeBoundingBox();
      if (geo.boundingBox) {
        baseW = geo.boundingBox.max.x - geo.boundingBox.min.x;
        baseD = geo.boundingBox.max.z - geo.boundingBox.min.z;
      }
      const m = new THREE.Mesh(geo, this.propMaterial);
      m.castShadow = m.receiveShadow = true;
      m.add(createSketchLines(geo, { seed, thresholdAngle: threshold }));
      return m;
    };

    switch (typeId) {
      case 'coastal_house': root = makeCelMesh(buildCoastalHouseGeometry(seed)); break;
      case 'dormer_house': root = makeCelMesh(buildDormerHouseGeometry(seed)); break;
      case 'porch_house': root = makeCelMesh(buildLowPorchHouseGeometry(seed)); break;
      case 'l_house': root = makeCelMesh(buildLShapedHouseGeometry(seed)); break;
      case 'tower_house': root = makeCelMesh(buildFlatTowerHouseGeometry(seed)); break;
      case 'shed': root = makeCelMesh(buildWoodenShedGeometry(seed), 28); break;
      case 'snowy_townhouse': root = makeCelMesh(assembleSnowyTownhouse(seed)); break;
      case 'snowy_watermill': root = makeCelMesh(assembleSnowyWatermill(seed)); break;
      case 'wooden_walkway': root = makeCelMesh(buildWoodenWalkwayGeometry(6.4, 1.7, 3.4), 28); break;
      case 'lamp': root = makeCelMesh(buildStreetLampGeometry(), 26); break;
      case 'bench': root = makeCelMesh(buildWoodenBenchGeometry({ snowy: this.isSnowy }), 26); break;
      case 'palm': {
        const g = buildPalmTreeGeometry(seed);
        const m = new THREE.Mesh(g, this.propMaterial);
        m.castShadow = m.receiveShadow = true;
        root = m;
        break;
      }
      case 'pine': {
        const p = buildConicalPine(seed);
        const grp = new THREE.Group();
        const c = new THREE.Mesh(p.canopyGeometry, this.pineCanopyMaterial);
        const t = new THREE.Mesh(p.trunkGeometry, this.treeTrunkMaterial);
        c.castShadow = c.receiveShadow = true;
        t.castShadow = t.receiveShadow = true;
        grp.add(c, t);
        root = grp;
        break;
      }
      case 'tree': {
        const tr = buildSingleTreeArchetype(seed % 5, seed, noise);
        const grp = new THREE.Group();
        const c = new THREE.Mesh(tr.canopyGeometry, this.treeCanopyMaterial);
        const t = new THREE.Mesh(tr.trunkGeometry, this.treeTrunkMaterial);
        c.castShadow = c.receiveShadow = true;
        t.castShadow = t.receiveShadow = true;
        grp.add(c, t);
        root = grp;
        break;
      }
      case 'birds': {
        const flock = createBirdFlock(9, seed);
        const grp = new THREE.Group();
        flock.mesh.position.y = 7.5;
        grp.add(flock.mesh);
        root = grp;
        updater = flock.update;
        break;
      }
      case 'char_summer': {
        const ch = buildSummerCharacter(this.propMaterial, { seed });
        root = ch.group;
        updater = ch.update;
        root.userData._charApi = ch;
        break;
      }
      default:
        return null;
    }

    const cat = STUDIO_ASSET_CATALOG.find((c) => c.id === typeId);
    const id = `obj_${Date.now()}_${Math.floor(Math.random() * 9999)}`;

    // Si es casa, envolver en Group para acoplar su cimentación de piedra + balcón sin alterar su escala
    let container = root;
    const isHouse = HOUSE_ASSET_IDS.has(typeId);
    if (isHouse) {
      container = new THREE.Group();
      container.add(root);
    }

    const initY =
      typeId === 'wooden_walkway'
        ? worldPos.y + 0.55
        : typeId === 'char_summer'
          ? worldPos.y
          : worldPos.y - 0.08;
    container.position.set(worldPos.x, initY, worldPos.z);
    container.userData.studioItemId = id;
    this.group.add(container);

    const charApi = root.userData._charApi || null;
    const entry = {
      id,
      type: typeId,
      label: cat ? cat.label : typeId,
      object: container,
      isHouse,
      baseW,
      baseD,
      seed,
      foundationMesh: null,
      updater,
      customMats: [],
      mixer: null,
      animClips: charApi ? charApi.animations : [],
      activeClip: charApi ? charApi.getAnimation() : null,
      setAnimation: charApi ? (name) => { charApi.setAnimation(name); entry.activeClip = charApi.getAnimation(); } : null,
      walkPath: null, // { start: Vector3, end: Vector3, duration: number, elapsed: number }
    };

    if (isHouse && getHeight) {
      this._rebuildHouseFoundation(entry, getHeight);
    }

    this.items.push(entry);
    this.selectItem(id);
    return entry;
  }

  _rebuildHouseFoundation(entry, getHeight) {
    if (!entry.isHouse || !getHeight) return;

    if (entry.foundationMesh) {
      entry.object.remove(entry.foundationMesh);
      entry.foundationMesh.traverse((c) => {
        if ((c.isMesh || c.isLineSegments) && c.geometry) c.geometry.dispose();
        if (c.isLineSegments && c.material) c.material.dispose();
      });
      entry.foundationMesh = null;
    }

    const s = entry.object.scale.x || 1;
    const worldW = entry.baseW * s;
    const worldD = entry.baseD * s;
    const info = sampleFootprintHeights(
      entry.object.position.x,
      entry.object.position.z,
      worldW,
      worldD,
      entry.object.rotation.y,
      getHeight,
      0.14
    );

    // Regla de oro: la casa siempre se apoya sobre el punto más alto del terreno (0 paredes enterradas)
    entry.object.position.y = info.floorY;

    // Construir base de piedra + balcón/pasadizo de madera en coordenadas locales (dividido por escala s)
    const foundGeo = buildHillsideFoundationGeometry({
      width: entry.baseW,
      depth: entry.baseD,
      foundationDepth: info.foundationDepth / s,
      slopeDrop: info.slopeDrop / s,
      doorDrop: Math.max(0, (info.floorY - info.doorGroundY) / s),
      sideHeights: info.sideHeights,
      floorY: info.floorY,
      seed: entry.seed + 77,
    });

    const fMesh = new THREE.Mesh(foundGeo, this.propMaterial);
    fMesh.castShadow = true;
    fMesh.receiveShadow = true;
    fMesh.add(createSketchLines(foundGeo, { seed: entry.seed + 77, thresholdAngle: 28 }));
    entry.object.add(fMesh);
    entry.foundationMesh = fMesh;
  }

  async importGLBFile(file, worldPos) {
    return this.importGLBBlob(file, file.name, worldPos);
  }

  async importGLBBlob(blob, filename, worldPos, { driveFileId = null } = {}) {
    const url = URL.createObjectURL(blob);
    try {
      const gltf = await new Promise((resolve, reject) => {
        this.gltfLoader.load(url, resolve, undefined, reject);
      });
      const root = gltf.scene;
      const customMats = [];
      const seed = this.nextSeed++;

      let hasSkinned = false;
      root.traverse((c) => { if (c.isSkinnedMesh) hasSkinned = true; });
      const animations = Array.isArray(gltf.animations) ? gltf.animations : [];
      const isAnimatedChar = hasSkinned || animations.length > 0;

      // Normalizar tamaño (1.75m si es personaje animado, 3.2m si es prop/escaneo) y apoyar base en y = 0
      const box = new THREE.Box3().setFromObject(root);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      const targetHeight = isAnimatedChar ? 1.75 : 3.2;
      const normScale = targetHeight / maxDim;

      const wrapper = new THREE.Group();
      root.position.set(-center.x * normScale, -box.min.y * normScale, -center.z * normScale);
      root.scale.setScalar(normScale);
      wrapper.add(root);

      // Aplicar Protocolo A de juegos-ghibli: shader cel-shaded gouache (+ líneas en mallas estáticas)
      root.traverse((child) => {
        if (!child.isMesh || !child.geometry) return;
        const srcMat = Array.isArray(child.material) ? child.material[0] : child.material;
        const mapTex = srcMat?.map || null;
        const baseCol = srcMat?.color ? srcMat.color.clone() : new THREE.Color(0.88, 0.85, 0.80);

        const celMat = createGhibliTexturedCelMaterial(this.preset, mapTex, baseCol);
        child.material = celMat;
        child.castShadow = true;
        child.receiveShadow = true;
        customMats.push(celMat);

        if (!child.isSkinnedMesh) {
          const triCount = child.geometry.index
            ? child.geometry.index.count / 3
            : child.geometry.attributes.position.count / 3;
          const angle = triCount > 12000 ? 42 : 30;
          child.add(createSketchLines(child.geometry, { seed, thresholdAngle: angle }));
        }
      });

      // Configurar AnimationMixer si el .glb trae clips (ej. Mixamo / VRoid / Blender)
      let mixer = null;
      let animClips = [];
      let activeClip = null;
      let currentAction = null;
      let setAnimation = null;

      if (animations.length > 0) {
        mixer = new THREE.AnimationMixer(root);
        animClips = animations.map((c, idx) => c.name || `Clip_${idx + 1}`);
        const clipMap = new Map();
        animations.forEach((c, idx) => clipMap.set(animClips[idx], c));

        setAnimation = (clipName) => {
          const clip = clipMap.get(clipName) || animations[0];
          if (!clip) return;
          const nextAction = mixer.clipAction(clip);
          if (currentAction && currentAction !== nextAction) {
            currentAction.fadeOut(0.25);
          }
          nextAction.reset().fadeIn(0.25).play();
          currentAction = nextAction;
          activeClip = clipName;
          entry.activeClip = clipName;
        };
      }

      const id = `glb_${Date.now()}`;
      wrapper.position.set(worldPos.x, worldPos.y, worldPos.z);
      wrapper.userData.studioItemId = id;
      this.group.add(wrapper);

      // Detectar animaciones ligeras (Bisagra / Viento) creadas en Feather Web (userData.featherAnim)
      const featherAnimated = [];
      root.traverse((child) => {
        if (child.userData?.featherAnim && child.userData.featherAnim.type !== 'none') {
          featherAnimated.push({
            obj: child,
            anim: child.userData.featherAnim,
            baseRot: child.rotation.clone(),
          });
        }
      });

      const featherUpdater =
        featherAnimated.length > 0
          ? (elapsed) => {
              for (const item of featherAnimated) {
                const rad = THREE.MathUtils.degToRad(item.anim.angleDeg || 16);
                const spd = item.anim.speed || 1.5;
                const b = item.baseRot;
                if (item.anim.type === 'hinge') {
                  item.obj.rotation.set(b.x, b.y + Math.sin(elapsed * spd) * rad, b.z);
                } else if (item.anim.type === 'wind') {
                  item.obj.rotation.set(
                    b.x + Math.sin(elapsed * spd * 1.1) * (rad * 0.35),
                    b.y,
                    b.z + Math.sin(elapsed * spd * 0.85 + 0.7) * (rad * 0.55)
                  );
                }
              }
            }
          : null;

      const entry = {
        id,
        type: 'glb',
        driveFileId,
        label: String(filename || 'modelo.glb').replace(/\.(glb|gltf)$/i, ''),
        object: wrapper,
        updater: featherUpdater,
        customMats,
        mixer,
        animClips,
        activeClip,
        setAnimation,
        walkPath: null,
      };

      if (setAnimation && animClips.length > 0) {
        const defaultClip = animClips.find((n) => /idle/i.test(n)) || animClips[0];
        setAnimation(defaultClip);
      }

      this.items.push(entry);
      this.selectItem(id);
      return entry;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  getSerializedProps() {
    return this.items.map((item) => ({
      type: item.type,
      label: item.label,
      driveFileId: item.driveFileId || undefined,
      x: Math.round(item.object.position.x * 100) / 100,
      z: Math.round(item.object.position.z * 100) / 100,
      rotDeg: Math.round(((THREE.MathUtils.radToDeg(item.object.rotation.y) % 360) + 360) % 360),
      scale: Math.round(item.object.scale.x * 100) / 100,
      animClip: item.activeClip || undefined,
      walkPath: item.walkPath?.start && item.walkPath?.end
        ? {
            start: [Math.round(item.walkPath.start.x * 100) / 100, Math.round(item.walkPath.start.z * 100) / 100],
            end: [Math.round(item.walkPath.end.x * 100) / 100, Math.round(item.walkPath.end.z * 100) / 100],
            duration: item.walkPath.duration || 6.0,
          }
        : undefined,
    }));
  }

  setSelectedAnimation(clipName) {
    const item = this.getSelected();
    if (!item || !item.setAnimation) return;
    item.setAnimation(clipName);
    this._onSelectChange(item, this.items);
  }

  setSelectedPathStart(pos = null) {
    const item = this.getSelected();
    if (!item) return;
    const p = pos ? pos.clone() : item.object.position.clone();
    if (!item.walkPath) item.walkPath = { start: p, end: null, duration: 6.0, elapsed: 0 };
    else {
      item.walkPath.start = p;
      item.walkPath.elapsed = 0;
    }
    this._onSelectChange(item, this.items);
  }

  setSelectedPathEnd(pos = null) {
    const item = this.getSelected();
    if (!item) return;
    const p = pos ? pos.clone() : item.object.position.clone();
    if (!item.walkPath) {
      item.walkPath = { start: item.object.position.clone(), end: p, duration: 6.0, elapsed: 0 };
    } else {
      if (!item.walkPath.start) item.walkPath.start = item.object.position.clone();
      item.walkPath.end = p;
      item.walkPath.elapsed = 0;
    }
    // Activar clip de caminata automáticamente si el personaje tiene 'walk'
    if (item.setAnimation && item.animClips?.length) {
      const walkClip = item.animClips.find((n) => /walk|run/i.test(n));
      if (walkClip) item.setAnimation(walkClip);
    }
    this._onSelectChange(item, this.items);
  }

  setSelectedPathDuration(sec) {
    const item = this.getSelected();
    if (!item || !item.walkPath) return;
    item.walkPath.duration = Math.max(1.5, Math.min(30, Number(sec) || 6.0));
  }

  clearSelectedPath() {
    const item = this.getSelected();
    if (!item) return;
    item.walkPath = null;
    this._onSelectChange(item, this.items);
  }

  resetPathsToStart(getHeight = null) {
    for (const item of this.items) {
      if (item.walkPath?.start) {
        item.walkPath.elapsed = 0;
        const sx = item.walkPath.start.x;
        const sz = item.walkPath.start.z;
        const sy = getHeight ? getHeight(sx, sz) : item.walkPath.start.y;
        item.object.position.set(sx, sy, sz);
      }
    }
    this._syncSelectionRing();
  }

  pickItemFromObject(obj) {
    let cur = obj;
    while (cur) {
      if (cur.userData && cur.userData.studioItemId) {
        return cur.userData.studioItemId;
      }
      cur = cur.parent;
    }
    return null;
  }

  setSelectedTransform({ rotDeg, scale, dx, dz, getHeight }) {
    const item = this.getSelected();
    if (!item) return;
    if (typeof rotDeg === 'number') {
      item.object.rotation.y = THREE.MathUtils.degToRad(rotDeg);
    }
    if (typeof scale === 'number') {
      const s = THREE.MathUtils.clamp(scale, 0.3, 3.0);
      item.object.scale.setScalar(s);
    }
    if (typeof dx === 'number' || typeof dz === 'number') {
      item.object.position.x += dx || 0;
      item.object.position.z += dz || 0;
      if (getHeight && !item.isHouse) {
        const yOff =
          item.type === 'wooden_walkway'
            ? 0.55
            : item.type === 'char_summer' || item.type === 'glb'
              ? 0
              : -0.08;
        item.object.position.y = getHeight(item.object.position.x, item.object.position.z) + yOff;
      }
    }
    if (item.isHouse && getHeight) {
      this._rebuildHouseFoundation(item, getHeight);
    }
    this._syncSelectionRing();
  }

  deleteSelected() {
    const idx = this.items.findIndex((x) => x.id === this.selectedId);
    if (idx === -1) return;
    const [removed] = this.items.splice(idx, 1);
    this._disposeEntry(removed);
    this.selectedId = this.items.length > 0 ? this.items[this.items.length - 1].id : null;
    this._syncSelectionRing();
    this._onSelectChange(this.getSelected(), this.items);
  }

  clearAll() {
    for (const entry of this.items) this._disposeEntry(entry);
    this.items = [];
    this.selectedId = null;
    this._syncSelectionRing();
    this._onSelectChange(null, this.items);
  }

  _disposeEntry(entry) {
    if (entry.mixer) entry.mixer.stopAllAction();
    this.group.remove(entry.object);
    entry.object.traverse((child) => {
      if ((child.isMesh || child.isLineSegments) && child.geometry) child.geometry.dispose();
      if (child.isLineSegments && child.material) child.material.dispose();
    });
    for (const m of entry.customMats) m.dispose();
  }

  update(elapsed, dt = 0.016, getHeight = null) {
    this.treeCanopyMaterial.uniforms.uTime.value = elapsed;
    this.pineCanopyMaterial.uniforms.uTime.value = elapsed;
    for (const entry of this.items) {
      if (entry.updater) entry.updater(elapsed);
      if (entry.mixer) entry.mixer.update(dt);

      // Recorrido automático Punto A -> Punto B sobre el terreno
      const wp = entry.walkPath;
      if (wp && wp.start && wp.end) {
        const dur = Math.max(1.5, wp.duration || 6.0);
        wp.elapsed = (wp.elapsed || 0) + dt;
        const cycle = (wp.elapsed % (dur * 2)) / dur;
        const forward = cycle <= 1.0;
        const t = forward ? cycle : 2.0 - cycle;
        const x = THREE.MathUtils.lerp(wp.start.x, wp.end.x, t);
        const z = THREE.MathUtils.lerp(wp.start.z, wp.end.z, t);
        const y = getHeight ? getHeight(x, z) : entry.object.position.y;
        const dx = forward ? (wp.end.x - wp.start.x) : (wp.start.x - wp.end.x);
        const dz = forward ? (wp.end.z - wp.start.z) : (wp.start.z - wp.end.z);
        entry.object.position.set(x, y, z);
        if (dx * dx + dz * dz > 0.0004) {
          entry.object.rotation.y = Math.atan2(dx, dz);
        }
        if (entry.id === this.selectedId) {
          this._syncSelectionRing();
        }
      }
    }
  }

  applyLightingPreset(preset) {
    this.preset = preset;
    applyCelPropPreset(this.propMaterial, preset);
    applyTreePresets(this.treeCanopyMaterial, this.treeTrunkMaterial, preset);
    applyTreePresets(this.pineCanopyMaterial, null, preset);
    for (const entry of this.items) {
      for (const m of entry.customMats) {
        m.uniforms.uSunDir.value.copy(preset.sunDir);
        m.uniforms.uSunColor.value.copy(preset.sunColor);
        m.uniforms.uShadowTint.value.copy(preset.shadowTint);
        m.uniforms.uFogColor.value.copy(preset.fogColor);
      }
    }
  }

  setSnowAmount(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    this.isSnowy = v > 0.5;
    this.treeCanopyMaterial.uniforms.uSnowAmount.value = v;
    this.pineCanopyMaterial.uniforms.uSnowAmount.value = v;
  }

  setWindStrength(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    this.treeCanopyMaterial.uniforms.uWindStrength.value = v;
    this.pineCanopyMaterial.uniforms.uWindStrength.value = v;
  }

  setFogDensity(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    this.treeCanopyMaterial.uniforms.uFogDensity.value = v;
    this.pineCanopyMaterial.uniforms.uFogDensity.value = v;
    this.treeTrunkMaterial.uniforms.uFogDensity.value = v;
    for (const entry of this.items) {
      for (const m of entry.customMats) m.uniforms.uFogDensity.value = v;
    }
  }

  setLightningFlash(amount) {
    const v = THREE.MathUtils.clamp(amount, 0, 1);
    this.treeCanopyMaterial.uniforms.uLightning.value = v;
    this.pineCanopyMaterial.uniforms.uLightning.value = v;
    this.treeTrunkMaterial.uniforms.uLightning.value = v;
    for (const entry of this.items) {
      for (const m of entry.customMats) m.uniforms.uLightning.value = v;
    }
  }
}
