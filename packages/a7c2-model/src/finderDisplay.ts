import * as THREE from 'three';
import { displayAlpha } from './technicalDrawing';

// The finder samples the existing colour framebuffer. Blur belongs to
// the eyepiece only, so it never enters the monitor or saved photographs.
export function finderDisplay(live: THREE.Texture) {
  const chart = document.createElement('canvas');
  chart.width = 384;
  chart.height = 256;
  const ctx = chart.getContext('2d')!;
  ctx.fillStyle = '#0b1016';
  ctx.fillRect(0, 0, chart.width, chart.height);
  ctx.fillStyle = '#fafafa';
  for (let i = 0; i < 7; i++) {
    ctx.fillRect(36 + i * 13, 86, 6, 84);
    ctx.fillRect(264, 86 + i * 13, 84, 6);
  }
  ctx.fillRect(188, 93, 8, 70);
  ctx.fillRect(157, 124, 70, 8);
  ctx.strokeStyle = '#8a9aa8';
  ctx.lineWidth = 3;
  ctx.strokeRect(15, 15, 354, 226);
  for (let i = 0; i < 31; i++) {
    const length = i % 5 ? 9 : 16;
    ctx.fillRect(41 + 10 * i, 33, 2, length);
    ctx.fillRect(41 + 10 * i, 223 - length, 2, length);
  }
  const target = new THREE.CanvasTexture(chart);
  target.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.ShaderMaterial({
    toneMapped: false,
    uniforms: { image: { value: target as THREE.Texture }, blur: { value: 0 }, displayAlpha },
    vertexShader: `
      varying vec2 st;
      void main(){
        st = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform sampler2D image;
      uniform float blur, displayAlpha;
      varying vec2 st;
      void main(){
        vec2 p = 2. * st - 1.;
        vec2 center = .5 + p * (.49 + .01 * dot(p,p));
        vec3 c = texture2D(image, center).rgb;
        if (blur > .0001) {
          // A small disc of samples only on the visible finder pixels.
          for (int i = 1; i <= 16; ++i) {
            float a = float(i) * 2.39996;
            vec2 d = vec2(cos(a) * .667, sin(a)) * sqrt(float(i) / 16.);
            c += texture2D(image, center + d * blur).rgb;
          }
          c /= 17.;
        }
        gl_FragColor = vec4(c * (1. - .17 * dot(p,p)), displayAlpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.31, 0.874), material);
  mesh.rotation.y = Math.PI;
  mesh.visible = false;
  return {
    mesh,
    update(enabled: boolean, calibration: boolean, correction: number) {
      mesh.visible = enabled || calibration;
      material.uniforms.image.value = calibration ? target : live;
      material.uniforms.blur.value = Math.abs(correction) * 0.007;
    },
  };
}
