import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';

/**
 * Gestor de Recursos y Exportación fiel a Feather 3D (Bloque 4):
 * - Importar imagen de referencia como plano 3D para dibujar encima (Draw on Image).
 * - Importar modelo 3D (.glb / .gltf / .obj) para calcar encima (Draw on 3D Model).
 * - Exportar el dibujo a .glb, .obj, PNG limpio (sin guías/UI) y proyecto editable .feather.json.
 */

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 500);
}

export class StageResourcesManager {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'Feather_Resources';
    this.scene.add(this.group);

    this.resources = []; // { id, name, kind: 'image'|'model', root, meshes, visible, drawOn, opacity }
    this._nextId = 1;
    this._gltfLoader = new GLTFLoader();
    this._objLoader = new OBJLoader();
  }

  /**
   * Importa una imagen (PNG/JPG/WEBP) como plano 3D en el espacio para calcar encima.
   */
  loadReferenceImage(file, center3D, camera) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const aspect = Math.max(0.2, Math.min(5, img.width / Math.max(1, img.height)));
        const h = 3.4;
        const w = h * aspect;

        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;

        const geo = new THREE.PlaneGeometry(w, h);
        const mat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          opacity: 0.82,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.renderOrder = 1;

        const root = new THREE.Group();
        root.position.copy(center3D);
        // Orientar plano de frente a la cámara actual
        const camDir = new THREE.Vector3();
        camera.getWorldDirection(camDir);
        root.lookAt(center3D.clone().sub(camDir));
        root.add(mesh);
        this.group.add(root);

        const item = {
          id: this._nextId++,
          name: file.name || 'Imagen',
          kind: 'image',
          root,
          meshes: [mesh],
          visible: true,
          drawOn: false,
          opacity: 0.82,
          previewUrl: url,
        };
        this.resources.push(item);
        resolve(item);
      };
      img.onerror = (err) => {
        URL.revokeObjectURL(url);
        reject(err);
      };
      img.src = url;
    });
  }

  /**
   * Importa un modelo 3D (.glb / .gltf / .obj) normalizado para usarlo como referencia o guía curva.
   */
  loadReferenceModel(file, center3D) {
    return new Promise((resolve, reject) => {
      const name = file.name || 'Modelo 3D';
      const ext = name.toLowerCase().split('.').pop();
      const url = URL.createObjectURL(file);

      const finish = (objRoot) => {
        URL.revokeObjectURL(url);
        const box = new THREE.Box3().setFromObject(objRoot);
        const size = new THREE.Vector3();
        const c = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(c);
        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const scale = 3.2 / maxDim;

        objRoot.scale.multiplyScalar(scale);
        objRoot.position.sub(c.multiplyScalar(scale));

        const root = new THREE.Group();
        root.position.copy(center3D);
        root.add(objRoot);

        const meshes = [];
        root.traverse((o) => {
          if (o.isMesh) {
            meshes.push(o);
            if (o.material) {
              const mats = Array.isArray(o.material) ? o.material : [o.material];
              for (const m of mats) {
                m.transparent = true;
                m.opacity = 0.55;
                m.side = THREE.DoubleSide;
              }
            }
          }
        });

        this.group.add(root);
        const item = {
          id: this._nextId++,
          name,
          kind: 'model',
          root,
          meshes,
          visible: true,
          drawOn: false,
          opacity: 0.55,
        };
        this.resources.push(item);
        resolve(item);
      };

      if (ext === 'obj') {
        this._objLoader.load(url, finish, undefined, (err) => {
          URL.revokeObjectURL(url);
          reject(err);
        });
      } else {
        this._gltfLoader.load(
          url,
          (gltf) => finish(gltf.scene),
          undefined,
          (err) => {
            URL.revokeObjectURL(url);
            reject(err);
          }
        );
      }
    });
  }

  toggleVisibility(id) {
    const r = this.resources.find((x) => x.id === id);
    if (!r) return false;
    r.visible = !r.visible;
    r.root.visible = r.visible;
    return r.visible;
  }

  removeResource(id) {
    const idx = this.resources.findIndex((x) => x.id === id);
    if (idx < 0) return false;
    const [r] = this.resources.splice(idx, 1);
    this.group.remove(r.root);
    r.root.traverse((o) => {
      o.geometry?.dispose?.();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => {
          m.map?.dispose?.();
          m.dispose?.();
        });
      }
    });
    if (r.previewUrl) URL.revokeObjectURL(r.previewUrl);
    return true;
  }

  clearAll() {
    while (this.resources.length > 0) {
      this.removeResource(this.resources[0].id);
    }
  }

  // =========================================================================
  // EXPORTACIÓN (.GLB, .OBJ, PNG LIMPIO, PROYECTO .FEATHER.JSON)
  // =========================================================================
  buildGLBBlob(strokesGroup) {
    return new Promise((resolve, reject) => {
      const exporter = new GLTFExporter();
      exporter.parse(
        strokesGroup,
        (result) => {
          resolve(new Blob([result], { type: 'model/gltf-binary' }));
        },
        (err) => reject(err),
        { binary: true }
      );
    });
  }

  async exportGLB(strokesGroup, filename = 'feather-web-modelo.glb') {
    const blob = await this.buildGLBBlob(strokesGroup);
    downloadBlob(blob, filename);
    return true;
  }

  exportOBJ(strokesGroup, filename = 'feather-web-modelo.obj') {
    const exporter = new OBJExporter();
    const objText = exporter.parse(strokesGroup);
    const blob = new Blob([objText], { type: 'text/plain;charset=utf-8' });
    downloadBlob(blob, filename);
  }

  exportPNG(renderer, scene, camera, hiddenObjects = [], filename = 'feather-web-render.png') {
    const prevVis = hiddenObjects.map((o) => (o ? o.visible : false));
    hiddenObjects.forEach((o) => { if (o) o.visible = false; });
    renderer.render(scene, camera);
    const dataUrl = renderer.domElement.toDataURL('image/png');
    hiddenObjects.forEach((o, i) => { if (o) o.visible = prevVis[i]; });
    renderer.render(scene, camera);

    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  exportProjectJSON(data, filename = 'proyecto.feather.json') {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    downloadBlob(blob, filename);
  }
}
