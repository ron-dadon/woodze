/**
 * Flat "three tone" wood material (design: Foundations › Wood). Faces pointing up
 * get the top tone, faces along ±X the side tone, ±Z the front tone — in world
 * space, so a part reads the same however it is rotated. No lights, no textures.
 */
import { Color, ShaderMaterial } from 'three';
import type { MaterialLook } from '../model/presets';

const vertexShader = /* glsl */ `
  varying vec3 vNormalW;
  void main() {
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uSide;
  uniform vec3 uFront;
  uniform vec3 uTint;
  uniform float uTintAmt;
  uniform float uOpacity;
  varying vec3 vNormalW;
  void main() {
    vec3 n = normalize(vNormalW);
    vec3 a = abs(n);
    vec3 c;
    if (n.y > 0.5) c = uTop;
    else if (n.y < -0.5) c = uFront * 0.88;
    else if (a.x > a.z) c = uSide;
    else c = uFront;
    c = mix(c, uTint, uTintAmt);
    gl_FragColor = vec4(c, uOpacity);
    #include <colorspace_fragment>
  }
`;

export function createWoodMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uTop: { value: new Color() },
      uSide: { value: new Color() },
      uFront: { value: new Color() },
      uTint: { value: new Color() },
      uTintAmt: { value: 0 },
      uOpacity: { value: 1 },
    },
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

export function updateWoodMaterial(
  m: ShaderMaterial,
  look: MaterialLook,
  opts: { tint?: string | null; tintAmt?: number; opacity?: number },
) {
  m.uniforms.uTop.value.set(look.top);
  m.uniforms.uSide.value.set(look.side);
  m.uniforms.uFront.value.set(look.front);
  m.uniforms.uTint.value.set(opts.tint ?? '#000000');
  m.uniforms.uTintAmt.value = opts.tint ? (opts.tintAmt ?? 0.3) : 0;
  const opacity = opts.opacity ?? 1;
  m.uniforms.uOpacity.value = opacity;
  const transparent = opacity < 1;
  if (m.transparent !== transparent) {
    m.transparent = transparent;
    m.depthWrite = !transparent;
    m.needsUpdate = true;
  }
}
