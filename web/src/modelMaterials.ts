import * as THREE from 'three';
import { paintGrain } from './bodyGeometry';
import { leatherTextures } from './leather';
import { MODE_LEGENDS, LENS_SPECS, type LensId } from './cameraTelemetry';
import { HOUSINGS } from './lensGeometry';

export function createStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x1b1e25);

  const makeBox = (w: number, h: number, pos: [number, number, number], col: [number, number, number]) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(...col), side: THREE.DoubleSide }),
    );
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    envScene.add(m);
  };
  makeBox(9, 23, [6, 4, 20], [1.25, 1.2, 1.18]);
  makeBox(36, 24, [0, 18, 2], [3.0, 3.05, 3.15]);
  makeBox(14, 18, [18, 6, 14], [2.5, 2.45, 2.38]);
  makeBox(10, 20, [-19, 5, 10], [1.8, 2.0, 2.3]);
  makeBox(24, 12, [-2, 7, -20], [2.1, 2.15, 2.25]);

  // Low softbox for the battery door, cable mouldings and underside of the grip.
  makeBox(22, 18, [6, -16, -6], [1.35, 1.38, 1.45]);
  try {
    return pmrem.fromScene(envScene, 0.04);
  } finally {
    pmrem.dispose();
    for (const light of envScene.children) {
      if (light instanceof THREE.Mesh) {
        light.geometry.dispose();
        light.material.dispose();
      }
    }
  }
}

// Concentric tooling marks and radial sheen on the machined dial faces.
export function dialFace(finish: 'ink' | 'silver' | 'black', mode: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const dark = finish === 'black';
  const ink = finish === 'ink';
  const sheen = ctx.createConicGradient(0.25, 256, 256);
  for (let i = 0; i <= 8; i++) {
    const bright = i % 2 === 0;
    const color = dark ? (bright ? '#555559' : '#17171a') : bright ? '#f9f9f5' : '#96958e';
    sheen.addColorStop(i / 8, color);
  }
  ctx.fillStyle = ink ? 'white' : sheen;
  ctx.fillRect(0, 0, 512, 512);
  for (let r = 248; r > 0; r -= 4) {
    ctx.strokeStyle = r === 248 ? '#626261' : 'rgba(0,0,0,0.07)';
    ctx.lineWidth = r === 248 ? 4 : 1;
    ctx.beginPath();
    ctx.arc(256, 256, r, 0, 2 * Math.PI);
    ctx.stroke();
    if (ink) break;
  }
  if (mode) {
    // Continuous outline around the three registered-setting positions.
    const paint = dark ? '#ffffff' : '#141415';
    ctx.strokeStyle = paint;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(256, 256, 132, Math.PI * 1.25, Math.PI * 1.75);
    ctx.arc(383.28, 128.72, 48, Math.PI * 0.75, -Math.PI * 0.25, true);
    ctx.arc(256, 256, 228, Math.PI * 1.75, Math.PI * 1.25, true);
    ctx.arc(128.72, 128.72, 48, Math.PI * 1.25, Math.PI * 0.25, true);
    ctx.stroke();
    MODE_LEGENDS.forEach((text, idx) => {
      const a = (idx * Math.PI) / 4;
      ctx.save();
      ctx.translate(256 + Math.cos(a) * 180, 256 + Math.sin(a) * 180);
      ctx.rotate(a + Math.PI);
      ctx.fillStyle = paint;
      if (text === 'AUTO') {
        ctx.beginPath();
        ctx.roundRect(-63, -27, 126, 54, 8);
        ctx.fillStyle = ink ? '#222' : '#007e84';
        ctx.fill();
        ctx.fillStyle = 'white';
      }
      ctx.font = text === 'AUTO' ? 'bold 37px Arial' : '600 58px Arial';
      if (!ink && idx) {
        ctx.shadowColor = dark ? '#080808' : 'white';
        ctx.shadowOffsetY = 2;
        ctx.shadowBlur = 1;
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 0, 0);
      ctx.restore();
    });
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
}

export function makeSensorTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 342;
  const ctx = c.getContext('2d')!;
  // The cover glass has a broad off-axis coating reflection. At this
  // scale the individual photosites are far below a display pixel.
  const grad = ctx.createRadialGradient(-32, -36, 0, -32, -36, 545);
  grad.addColorStop(0, '#d444ad');
  grad.addColorStop(0.32, '#8e438d');
  grad.addColorStop(0.63, '#364b75');
  grad.addColorStop(1, '#175273');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#06765f';
  ctx.fillRect(0, c.height - 4, c.width, 4);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeLabelPlane(
  text: string,
  width: number,
  height: number,
  color: string,
  font: string,
): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = Math.max(64, Math.round((512 * height) / width));
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (text === 'SONY') {
    ctx.translate(c.width / 2, c.height / 2);
    ctx.scale((c.width - 16) / ctx.measureText(text).width, 1);
    ctx.shadowColor = '#151518';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 4;
    ctx.fillText(text, 0, 0);
  } else ctx.fillText(text, c.width / 2, c.height / 2 + 2, c.width - 8);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
  return new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
}

// Engraved front ring and filter threads
export const makeLensFrontTexture = (lineMode: boolean, id: LensId): THREE.CanvasTexture => {
  const c = document.createElement('canvas');
  c.width = c.height = id === 'fe40g' ? 1024 : 512;
  const ctx = c.getContext('2d')!;
  ctx.scale(c.width / 512, c.height / 512);
  ctx.fillStyle = lineMode ? '#f3f4f6' : '#14161a';
  ctx.fillRect(0, 0, 512, 512);
  const cx = 256,
    cy = 256;
  const compact = id === 'fe40g';
  const { inscription: name, filter: lower, glass } = HOUSINGS[id];
  const scale = 256 / (LENS_SPECS[id].barrelDiameterMm / 20 - 0.22);
  const radius = compact ? 1.61 * scale : 128 + (glass * scale) / 2;
  const drawArcText = (str: string, center: number, direction = 1) => {
    ctx.font = compact ? '600 20px Arial' : '700 18px Arial';
    ctx.fillStyle = lineMode ? '#27272a' : '#e4e4e7';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const advances = Array.from(str, (letter) => (ctx.measureText(letter).width + 1.1) / radius);
    let edge = center - (direction * advances.reduce((sum, width) => sum + width, 0)) / 2;
    advances.forEach((width, i) => {
      const ang = edge + (direction * width) / 2;
      ctx.save();
      ctx.translate(cx + Math.cos(ang) * radius, cy + Math.sin(ang) * radius);
      ctx.rotate(ang + (direction * Math.PI) / 2);
      ctx.fillText(str[i], 0, 0);
      ctx.restore();
      edge += direction * width;
    });
  };
  drawArcText(name, -Math.PI / 2);
  if (compact) {
    drawArcText(lower, 0.486);
    drawArcText('Ø49', 2.54);
  } else drawArcText(lower, Math.PI / 2, -1);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
};

export function createModelMaterials() {
  const inkEdgeMat = new THREE.LineBasicMaterial({ color: 0x18181b, transparent: true, opacity: 0.92 });
  const inkEdgeLightMat = new THREE.LineBasicMaterial({ color: 0x52525b, transparent: true, opacity: 0.55 });
  const inkHighlightMat = new THREE.LineBasicMaterial({ color: 0x050505 });

  // Keep technical drawing values independent of the studio lights and exposure.
  const paper = (color: number, map: THREE.Texture | null = null) =>
    new THREE.MeshBasicMaterial({
      color,
      map,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
  const paperWhiteMat = paper(0xfafafa);
  const paperTintMat = paper(0xf4f4f4);
  const leather = leatherTextures();
  const paperGripMat = paper(0xffffff, leather.paper);
  const paperDarkMat = paper(0x393939);
  const paperOrangeMat = paper(0xdadada);
  const paperGlassMat = new THREE.MeshBasicMaterial({
    color: 0xfafafa,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });

  // Studio PBR materials
  const leatherBump = leather.bump;
  const grain = paintGrain();
  const shell = new THREE.MeshStandardMaterial({
    color: 0x252528,
    bumpMap: grain,
    bumpScale: 0.16,
    roughness: 0.64,
    metalness: 0.24,
  });
  const topMetalMat = new THREE.MeshStandardMaterial({
    color: 0xc3c1bb,
    bumpMap: grain,
    bumpScale: 0.085,
    metalness: 0.84,
    roughness: 0.38,
  });
  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0x39393b,
    map: leatherBump,
    metalness: 0.05,
    roughness: 0.73,
    bumpMap: leatherBump,
    bumpScale: 0.65,
  });
  const blackAnodizedMat = new THREE.MeshStandardMaterial({
    color: 0x242427,
    metalness: 0.72,
    roughness: 0.3,
  });
  const ribRubber = new THREE.MeshStandardMaterial({ color: 0x26262a, roughness: 0.69, metalness: 0.12 });
  const ringInk = document.createElement('canvas');
  ringInk.width = 1024;
  ringInk.height = 16;
  const hatch = ringInk.getContext('2d')!;
  hatch.fillStyle = '#fff';
  hatch.fillRect(0, 0, 1024, 16);
  hatch.fillStyle = '#303033';
  for (let i = 0; i < 1024; i += 8) hatch.fillRect(i, 1, 1.5, 14);
  const hatchMap = new THREE.CanvasTexture(ringInk);
  hatchMap.anisotropy = 4;
  hatchMap.colorSpace = THREE.SRGBColorSpace;
  const paperKnurlMat = paper(0xffffff, hatchMap);
  const chromeSteelMat = new THREE.MeshStandardMaterial({
    color: 0xe3e7ef,
    metalness: 0.62,
    roughness: 0.32,
  });
  const sonyOrangeMat = new THREE.MeshStandardMaterial({
    color: 0xd9531e,
    metalness: 0.76,
    roughness: 0.24,
  });
  const goldPinMat = new THREE.MeshStandardMaterial({
    color: 0xe8bc52,
    metalness: 0.94,
    roughness: 0.18,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x121214,
    metalness: 0.02,
    roughness: 0.92,
  });
  const buttonMat = new THREE.MeshStandardMaterial({
    color: 0x38383a,
    metalness: 0.32,
    roughness: 0.45,
  });
  const redAccentMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    metalness: 0.45,
    roughness: 0.3,
  });
  const coatedGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x344257,
    transparent: true,
    depthWrite: false,
    opacity: 0.58,
    metalness: 0.08,
    roughness: 0.05,
    clearcoat: 1.0,
    iridescence: 1.0,
    iridescenceIOR: 1.48,
    iridescenceThicknessRange: [260, 520],
  });

  const objective = coatedGlassMat.clone();
  objective.color.setHex(0x091d23);
  objective.opacity = 0.32;
  objective.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      float grazing = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 1.6);
      // Broad coating reflection and the return from the inner surface.
      vec3 ray = reflect(-normalize(vViewPosition), normal);
      vec3 reflected = inverseTransformDirection(ray, viewMatrix);
      vec2 p = reflected.xy / max(0.6, 1.0 + reflected.z);
      vec2 a = (p - vec2(-0.23, 0.04)) * vec2(3.6, 10.);
      vec2 b = (p - vec2(-0.35, -0.29)) * vec2(7., 14.);
      float blue = exp(-dot(a,a) * 1.6);
      float green = exp(-dot(b,b) * 1.5);
      outgoingLight *= vec3(0.38, 0.52, 0.66);
      outgoingLight += grazing * vec3(0.13, 0.21, 0.37) + blue * vec3(0.09, 0.12, 0.32)
        + green * vec3(0.028, 0.26, 0.16);
      diffuseColor.a += 0.42 * grazing + 0.18 * blue;
      #include <opaque_fragment>
    `,
    );
  };
  const modeFaces = { silver: dialFace('silver', true), black: dialFace('black', true) };
  const expFaces = { silver: dialFace('silver', false), black: dialFace('black', false) };
  const checkering = document.createElement('canvas');
  checkering.width = 1024;
  checkering.height = 64;
  const cutter = checkering.getContext('2d')!;
  cutter.fillStyle = '#fff';
  cutter.fillRect(0, 0, 1024, 64);
  for (let x = -64; x < 1088; x += 16) {
    for (const slope of [-1, 1]) {
      cutter.strokeStyle = '#333';
      cutter.lineWidth = 3;
      cutter.beginPath();
      cutter.moveTo(x, 0);
      cutter.lineTo(x + slope * 64, 64);
      cutter.stroke();
    }
  }
  const diamondMap = new THREE.CanvasTexture(checkering);
  diamondMap.anisotropy = 8;
  const inkDiamond = paper(0xffffff, diamondMap);
  const dialRim = new THREE.MeshStandardMaterial({
    color: 0xc9c7c2,
    metalness: 0.63,
    roughness: 0.36,
    flatShading: true,
  });

  return {
    inkEdgeMat,
    inkEdgeLightMat,
    inkHighlightMat,
    paper,
    paperWhiteMat,
    paperTintMat,
    paperGripMat,
    paperDarkMat,
    paperOrangeMat,
    paperGlassMat,
    shell,
    topMetalMat,
    leatherMat,
    blackAnodizedMat,
    ribRubber,
    paperKnurlMat,
    chromeSteelMat,
    sonyOrangeMat,
    goldPinMat,
    rubberMat,
    buttonMat,
    redAccentMat,
    coatedGlassMat,
    objective,
    modeFaces,
    expFaces,
    inkDiamond,
    dialRim,
  };
}

// Japanese ILCE-7CM2 base label. See MODEL_REFERENCES.md. Leave the
// individual unit code out and mark the serial field as a demo.
export function baseLabel() {
  const canvas = document.createElement('canvas');
  canvas.width = 564;
  canvas.height = 492;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(3, 3);
  ctx.fillStyle = '#505056';
  ctx.beginPath();
  ctx.roundRect(0, 0, 188, 164, 8);
  ctx.fill();
  ctx.fillStyle = '#f9f9fb';
  ctx.save();
  ctx.scale(1.42, 1);
  ctx.font = 'bold 21px Georgia';
  ctx.fillText('SONY', 4, 24);
  ctx.restore();
  ctx.font = 'bold 16px Arial';
  ctx.fillText('®', 101, 22);
  ctx.font = '12px Arial';
  ctx.fillText('7.2 V ⎓', 133, 23);
  ctx.font = 'bold 11px Arial';
  ctx.fillText('ILCE-7CM2', 8, 45);
  ctx.fillText('WW499972', 8, 59);
  ctx.font = '11px Arial';
  ctx.fillText('Sony Corporation', 103, 45, 78);
  ctx.fillText('Made in Thailand', 103, 59, 78);
  ctx.font = '10px sans-serif';
  ['長時間ご使用になると', '本体表面が温かくなりますが、', '故障ではありません。'].forEach((line, i) =>
    ctx.fillText(line, 8, 80 + i * 13, 126),
  );
  ctx.font = 'bold 18px Arial';
  ctx.fillText('Li-ion', 13, 128);
  ctx.font = '10px Arial';
  ctx.fillText('5-053-363-01', 84, 160);
  ctx.fillRect(82, 130, 106, 19);
  ctx.fillStyle = '#29292e';
  ctx.font = 'bold 16px monospace';
  ctx.fillText('DEMO', 113, 145);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map, toneMapped: false, alphaTest: 0.5 });
}
