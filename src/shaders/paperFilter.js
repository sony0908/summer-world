import * as THREE from 'three';

/**
 * Post-proceso opcional (activable/desactivable) de papel de acuarela y desaturación cálida.
 * Usa WebGLRenderTarget con MSAA (samples: 4) para conservar antialiasing perfecto.
 * Cuando está desactivado renderiza directo sin costo extra.
 */
export function createPaperPostProcess(renderer) {
  const size = new THREE.Vector2();
  renderer.getDrawingBufferSize(size);

  const renderTarget = new THREE.WebGLRenderTarget(
    Math.max(1, size.x),
    Math.max(1, size.y),
    {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      samples: 4,
    }
  );

  const postScene = new THREE.Scene();
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tDiffuse: { value: renderTarget.texture },
      uResolution: { value: new THREE.Vector2(Math.max(1, size.x), Math.max(1, size.y)) },
      uDesat: { value: 0.30 },
      uPaperStrength: { value: 0.14 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      uniform sampler2D tDiffuse;
      uniform vec2 uResolution;
      uniform float uDesat;
      uniform float uPaperStrength;

      varying vec2 vUv;

      float hash21(vec2 p) {
        uvec2 q = uvec2(ivec2(floor(p)) + 32768);
        q = (q * 1664525u + 1013904223u);
        q.x += q.y * 1664525u;
        q.y += q.x * 1664525u;
        q ^= q >> 16u;
        q.x += q.y * 1664525u;
        return float(q.x & 0x00ffffffu) / 16777216.0;
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      // Textura procedural de papel de acuarela / algodón prensado en frío
      float paperTexture(vec2 px) {
        // Grano fino orgánico + fibras sutiles horizontales y verticales
        float tooth = vnoise(px * 0.38) * 0.55 + vnoise(px * 0.14) * 0.45;
        float fiberH = vnoise(vec2(px.x * 0.08, px.y * 0.65));
        float fiberV = vnoise(vec2(px.x * 0.65, px.y * 0.08));
        float fibers = (fiberH + fiberV) * 0.5;
        return mix(tooth, fibers, 0.35);
      }

      void main() {
        vec3 col = texture2D(tDiffuse, vUv).rgb;

        // 1) Desaturación suave estilo ilustración / libro de verano
        float luma = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 muted = mix(col, vec3(luma), uDesat);

        // 2) Tinte cálido crema en luces y matiz lavanda-polvo suave en sombras
        vec3 shadowLift = vec3(0.035, 0.030, 0.048);
        vec3 warmHighlight = vec3(1.03, 0.99, 0.92);
        muted = muted * mix(vec3(0.96, 0.95, 0.99), warmHighlight, smoothstep(0.25, 0.85, luma));
        muted += shadowLift * (1.0 - smoothstep(0.0, 0.45, luma));

        // 3) Textura de papel algodón aplicada con suavidad (multiply + micro relieve)
        vec2 px = vUv * uResolution;
        float p = paperTexture(px);
        float paperFactor = 1.0 + (p - 0.52) * uPaperStrength;
        muted *= paperFactor;

        // 4) Viñeta cálida muy sutil en los bordes de página
        vec2 centered = vUv - 0.5;
        float vig = 1.0 - dot(centered, centered) * 0.24;
        muted *= clamp(vig, 0.84, 1.0);

        gl_FragColor = vec4(muted, 1.0);
      }
    `,
  });

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  postScene.add(quad);

  let enabled = false;

  return {
    get enabled() {
      return enabled;
    },
    set enabled(val) {
      enabled = Boolean(val);
    },
    toggle() {
      enabled = !enabled;
      return enabled;
    },
    resize() {
      renderer.getDrawingBufferSize(size);
      const w = Math.max(1, size.x);
      const h = Math.max(1, size.y);
      renderTarget.setSize(w, h);
      material.uniforms.uResolution.value.set(w, h);
    },
    render(scene, camera) {
      if (!enabled) {
        renderer.render(scene, camera);
        return;
      }
      renderer.setRenderTarget(renderTarget);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(postScene, postCamera);
    },
  };
}
