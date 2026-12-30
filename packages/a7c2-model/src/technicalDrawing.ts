import * as THREE from 'three';

/** Alpha written by the LCD and finder. Zero marks their pixels for the drawing pass only. */
export const displayAlpha = { value: 1 };

// Depth discontinuities trace the visible contour, including curved surfaces
// that have no sharp mesh edges. Opposing samples cancel a planar slope.
export function createTechnicalDrawing(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
  const size = new THREE.Vector2();
  const target = new THREE.WebGLRenderTarget(1, 1, {
    depthTexture: new THREE.DepthTexture(1, 1),
    samples: Math.min(renderer.getPixelRatio() > 1 ? 2 : 4, renderer.capabilities.maxSamples),
  });
  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      paper: { value: target.texture },
      depthMap: { value: target.depthTexture },
      pixel: { value: new THREE.Vector2() },
      clip: { value: new THREE.Vector2(camera.near, camera.far) },
      invert: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0., 1.);
      }`,
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D paper, depthMap;
      uniform vec2 pixel, clip;
      uniform float invert;
      float distanceAt(vec2 offset) {
        float d = texture2D(depthMap, vUv + pixel * offset).x;
        return clip.x * clip.y / (clip.y - d * (clip.y - clip.x));
      }
      void main() {
        float z = distanceAt(vec2(0.));
        vec2 dx = vec2(1.,0.);
        vec2 dy = dx.yx;
        float left = distanceAt(-dx), right = distanceAt(dx);
        float up = distanceAt(dy), down = distanceAt(-dy);
        float bend = max(abs(left + right - 2.*z), abs(up + down - 2.*z));
        float ink = smoothstep(0.0009, 0.0045, bend / z);
        float front = min(min(left, right), min(up, down));
        float outline = smoothstep(0.035, 0.1, (z - front) / z);
        // Displays write zero alpha, so their picture is never inverted.
        vec4 base = texture2D(paper, vUv);
        vec3 drawn = mix(base.rgb, vec3(0.004), max(outline, ink * 0.83));
        gl_FragColor = vec4(drawn, 1.);
        #include <colorspace_fragment>
        // Swap light and dark but keep the hue, then lift black to the stage colour.
        vec3 c = gl_FragColor.rgb;
        float low = min(c.r, min(c.g, c.b)), high = max(c.r, max(c.g, c.b));
        vec3 night = mix(vec3(0.08, 0.08, 0.092), vec3(0.9, 0.9, 0.91), c + 1. - low - high);
        gl_FragColor.rgb = mix(c, night, invert * base.a);
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  return {
    render(scene: THREE.Scene, dark: boolean) {
      material.uniforms.invert.value = dark ? 1 : 0;
      renderer.getDrawingBufferSize(size);
      target.setSize(size.x, size.y);
      const stroke = renderer.getPixelRatio();
      material.uniforms.pixel.value.set(stroke / size.x, stroke / size.y);
      renderer.setRenderTarget(target);
      displayAlpha.value = 0;
      renderer.render(scene, camera);
      displayAlpha.value = 1;
      renderer.setRenderTarget(null);
      renderer.render(quad, camera);
    },
    dispose() {
      target.dispose();
      material.dispose();
      quad.geometry.dispose();
    },
  };
}
