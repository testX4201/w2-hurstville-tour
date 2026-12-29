import * as T from './vendor/three.module.min.js';
import { PortalWeights, Visitor, clamp, rad, radius } from './navigation.js';
import { vertex, fragment, screenVertex, screenFragment } from './shading.js';

function asset(name, data) {
  const url = new URL(`./assets/${name}`,import.meta.url);
  const version = data?.versions?.[name];
  if (version) url.searchParams.set('v',version);
  return url;
}
const uniform = value => ({ value });
const linear = texture => {
  texture.magFilter = texture.minFilter = T.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
};

export const DEFAULT_MIRRORS = [
  {
    name: 'Mirror | West', room: 'West facilities',
    center: [16.374, 1.732, 1.586], normal: [1, 0, 0], right: [0, 1, 0], up: [0, 0, 1],
    width: 1.486, height: 0.970,
  },
  {
    name: 'Mirror | East', room: 'East facilities',
    center: [21.657, 1.732, 1.586], normal: [-1, 0, 0], right: [0, -1, 0], up: [0, 0, 1],
    width: 1.486, height: 0.970,
  },
];

export function createMirrorPlan(spec) {
  const center = new T.Vector3(...spec.center);
  const normal = new T.Vector3(...spec.normal).normalize();
  const right = new T.Vector3(...spec.right).normalize();
  const up = new T.Vector3(...spec.up).normalize();
  const hw = spec.width * 0.5, hh = spec.height * 0.5;
  const corners = [
    center.clone().addScaledVector(right, -hw).addScaledVector(up, -hh),
    center.clone().addScaledVector(right, hw).addScaledVector(up, -hh),
    center.clone().addScaledVector(right, hw).addScaledVector(up, hh),
    center.clone().addScaledVector(right, -hw).addScaledVector(up, hh),
  ];
  const box = new T.Box3().setFromPoints(corners).expandByScalar(0.015);
  return { name: spec.name, room: spec.room, center, normal, right, up, width: spec.width, height: spec.height, hw, hh, corners, box };
}

const _mDelta = new T.Vector3();
const _mClosest = new T.Vector3();
const _mProj = new T.Vector3();
const _mRot = new T.Matrix4();
const _mPos = new T.Vector3();
const _mTarget = new T.Vector3();
const _mUp = new T.Vector3();
const _mPlaneN = new T.Vector3();
const _mPlaneP = new T.Vector3();
const _mClip = new T.Vector4();
const _mQ = new T.Vector4();
const _mBias = new T.Matrix4().set(
  0.5, 0.0, 0.0, 0.5,
  0.0, 0.5, 0.0, 0.5,
  0.0, 0.0, 0.5, 0.5,
  0.0, 0.0, 0.0, 1.0
);

export function selectActiveMirror(mirrors, camera, frustum, walls = []) {
  let best = null, bestDist = Infinity;
  const cam = camera.position;
  for (const m of mirrors) {
    // Keep West and East mirrors isolated to their respective sides of the tiled spine.
    if (m.room === 'West facilities' && cam.x > 18.75) continue;
    if (m.room === 'East facilities' && cam.x < 18.77) continue;
    _mDelta.subVectors(cam, m.center);
    const planeDist = _mDelta.dot(m.normal);
    if (planeDist <= 0.02 || planeDist > 6.0) continue;
    const u = clamp(_mDelta.dot(m.right), -m.hw, m.hw);
    const v = clamp(_mDelta.dot(m.up), -m.hh, m.hh);
    _mClosest.copy(m.center).addScaledVector(m.right, u).addScaledVector(m.up, v);
    const dist = cam.distanceTo(_mClosest);
    if (dist > 6.0 || !frustum.intersectsBox(m.box) || hiddenByWall(m.box, cam, walls)) continue;
    // Verify noticeable projected screen coverage.
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, inFront = 0;
    for (const c of m.corners) {
      _mProj.copy(c).applyMatrix4(camera.matrixWorldInverse);
      if (_mProj.z < -camera.near) inFront++;
      _mProj.copy(c).project(camera);
      minX = Math.min(minX, clamp(_mProj.x, -1, 1));
      maxX = Math.max(maxX, clamp(_mProj.x, -1, 1));
      minY = Math.min(minY, clamp(_mProj.y, -1, 1));
      maxY = Math.max(maxY, clamp(_mProj.y, -1, 1));
    }
    const area = Math.max(0, maxX - minX) * Math.max(0, maxY - minY);
    if (!inFront || (area < 0.004 && dist > 2.2)) continue;
    if (dist < bestDist) { best = m; bestDist = dist; }
  }
  return best;
}

export function computeMirrorCamera(mirror, mainCamera, virtualCamera, textureMatrix, clipBias = 0.001, outFrustum = null) {
  const P = mirror.center, N = mirror.normal;
  _mRot.extractRotation(mainCamera.matrixWorld);
  _mPos.subVectors(mainCamera.position, P).reflect(N).add(P);
  _mTarget.set(0, 0, -1).applyMatrix4(_mRot).add(mainCamera.position).sub(P).reflect(N).add(P);
  _mUp.set(0, 1, 0).applyMatrix4(_mRot).reflect(N).normalize();

  virtualCamera.position.copy(_mPos);
  virtualCamera.up.copy(_mUp);
  virtualCamera.lookAt(_mTarget);
  virtualCamera.fov = mainCamera.fov;
  virtualCamera.aspect = mainCamera.aspect;
  virtualCamera.near = mainCamera.near;
  virtualCamera.far = mainCamera.far;
  virtualCamera.updateMatrixWorld();
  virtualCamera.updateProjectionMatrix();

  if (outFrustum) {
    _mRot.multiplyMatrices(virtualCamera.projectionMatrix, virtualCamera.matrixWorldInverse);
    outFrustum.setFromProjectionMatrix(_mRot);
  }

  textureMatrix.copy(_mBias)
    .multiply(virtualCamera.projectionMatrix)
    .multiply(virtualCamera.matrixWorldInverse);

  // Oblique near-plane clipping (Lengyel) aligned with the mirror plane in view space.
  _mPlaneN.copy(N).transformDirection(virtualCamera.matrixWorldInverse).normalize();
  _mPlaneP.copy(P).applyMatrix4(virtualCamera.matrixWorldInverse);
  _mClip.set(_mPlaneN.x, _mPlaneN.y, _mPlaneN.z, -_mPlaneP.dot(_mPlaneN) - clipBias);

  const e = virtualCamera.projectionMatrix.elements;
  _mQ.x = (Math.sign(_mClip.x) + e[8]) / e[0];
  _mQ.y = (Math.sign(_mClip.y) + e[9]) / e[5];
  _mQ.z = -1.0;
  _mQ.w = (1.0 + e[10]) / e[14];
  const denom = _mClip.dot(_mQ);
  if (Math.abs(denom) > 1e-4) {
    const scale = 2.0 / denom;
    e[2] = _mClip.x * scale;
    e[6] = _mClip.y * scale;
    e[10] = _mClip.z * scale + 1.0;
    e[14] = _mClip.w * scale;
  }
}

export function mirrorStateKey(mirror, camera, doors, appliances, partsCount, viewport) {
  const p = camera.position, q = camera.quaternion;
  let key = `${mirror.name}|${partsCount}|${viewport.width}x${viewport.height}|${Math.round(camera.fov * 100)}|` +
    `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)},${Math.round(p.z * 1e4)}|` +
    `${Math.round(q.x * 1e5)},${Math.round(q.y * 1e5)},${Math.round(q.z * 1e5)},${Math.round(q.w * 1e5)}|`;
  for (const d of doors) key += `${Math.round(d.amount * 1e4)},`;
  if (appliances?.length) {
    key += '|';
    for (const a of appliances) key += `${Math.round(a.amount * 1e4)},`;
  }
  return key;
}

async function read(name, data) {
  // The manifest is the only unversioned part of the scene.
  const response = await fetch(asset(name,data),{ cache:name==='scene.json' ? 'reload' : 'default' });
  if (!response.ok) throw Error(`${name}: ${response.status}`);
  if (name.endsWith('.json')) return response.json();
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes.buffer;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

async function gpuMap(name,data) {
  const [width,height,block] = data.gpu[name];
  const buffer = await read(`gpu/${name}.bin.gz`,data);
  const mipmaps = [];
  let offset = 0, w = width, h = height;
  for (;;) {
    const n = 16*Math.ceil(w/block)*Math.ceil(h/block);
    mipmaps.push({ data:new Uint8Array(buffer,offset,n),width:w,height:h });
    offset += n;
    if (name==='probes' || w===1 && h===1) break;
    w = Math.max(1,w>>1);
    h = Math.max(1,h>>1);
  }
  if (offset!==buffer.byteLength) throw Error(`Invalid ASTC mip chain: ${name}`);
  return new T.CompressedTexture(mipmaps,width,height,T[`RGBA_ASTC_${block}x${block}_Format`]);
}

async function textures(data, renderer, progress) {
  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
  const astc = renderer.extensions.has('WEBGL_compressed_texture_astc');
  const compact = matchMedia('(pointer: coarse)').matches;
  const paths = new Map([
    ['closedLight','closed.webp'], ['openLight','open.webp'], ['probes','reflections.webp'],
    ['skyline','district.webp'], ['logo','maps/film.png'],
  ]);
  const color = new Set();
  for (const m of Object.values(data.materials)) {
    if (m.map) color.add(m.map);
    for (const id of [m.map, m.detail]) if (id) paths.set(id, `maps/${id}.webp`);
  }
  const loader = new T.TextureLoader();
  let count = 0, bytes = 0, gpuMaps = 0;
  const loaded = await Promise.all([...paths].map(async ([name, path]) => {
    let texture;
    if (astc && data.gpu?.[name]) {
      try {
        texture = await gpuMap(name,data);
      } catch (error) {
        console.warn(`Loading ${name} as WebP instead of ASTC`,error);
      }
    }
    if (!texture) texture = await loader.loadAsync(asset(path,data).href);
    const gpu = texture.isCompressedTexture;
    const finish = path.startsWith('maps/');
    let resized = false;
    if (compact && !gpu && !name.endsWith('Light') && typeof createImageBitmap==='function') {
      const { width, height } = texture.image;
      if (!finish || Math.max(width,height)>1024) {
        texture.image = await createImageBitmap(texture.image,{
          resizeWidth:width>>1, resizeHeight:height>>1, resizeQuality:'high',
          imageOrientation:finish ? 'flipY' : 'from-image',
        });
        resized = true;
      }
    }
    const { width, height } = texture.image;
    if (name.endsWith('Light') && (width !== data.light[0] || height !== data.light[1])) {
      throw Error('Geometry and lightmaps are from different builds');
    }
    texture.name = name;
    texture.flipY = finish && !gpu && !resized;
    if (color.has(name)) texture.colorSpace = T.SRGBColorSpace;
    if (name.endsWith('Light') || name === 'probes') linear(texture);
    if (finish && name !== 'logo') {
      texture.wrapS = texture.wrapT = T.RepeatWrapping;
      texture.anisotropy = Math.min(8, maxAnisotropy);
    }
    if (gpu) {
      texture.needsUpdate = true;
      bytes += texture.mipmaps[0].data.buffer.byteLength;
      gpuMaps++;
    } else bytes += width * height * 4 * (texture.generateMipmaps ? 4/3 : 1);
    progress(++count / paths.size);
    return [name,texture];
  }));
  return { images: Object.fromEntries(loaded), bytes, gpuMaps };
}

function surfaceMaterial(shared, images, name, material, uv, door, direct, mirrorUniforms) {
  const m = material;
  const sheet = m.glass !== undefined, exterior = name.toLowerCase().endsWith('window');
  const [sx,sy] = m.scale ?? [1,1];
  const defines = { ROOM_COUNT:shared.center.value.length, OUTSIDE_COUNT:shared.outside.value.length };
  if (sheet) defines.SHEET = 1;
  if (exterior) defines.EXTERIOR = 1;
  if (m.map?.startsWith('exam-close-') || m.map?.startsWith('w2_2025_mx2_')) defines.EXAM_INK = 1;
  if (direct) defines.DISPLAY_DIRECT = 1;
  if (!sheet && name === 'Mirror' && mirrorUniforms) defines.PLANAR_MIRROR = 1;
  const uniforms = {
    ...shared,
    uvTransform: uniform(new T.Vector4(uv[0]*sx,uv[1]*sy,uv[2]*sx,uv[3]*sy)),
    tint: uniform(new T.Vector3(...m.rgb)),
    leaf: door?.weight ?? uniform(new T.Vector2(-1,0)),
    furniture: uniform(['Chrome','Graphite','Student shell','Moulded edge','Coral','Piping','Black','Polypropylene','Chair hide'].includes(name)),
    rows: uniform(exterior || name.startsWith('Slat') ? .22 : name==='Vent enamel' || name==='Grid' ? .47 : 0),
  };
  if (sheet) {
    uniforms.coating = uniform(m.coating ?? (name === 'Pen barrel' ? .072 : 0));
    uniforms.gloss = uniform(m.rough ?? .035);
    uniforms.haze = uniform(m.glass);
    uniforms.film = uniform(new T.Vector3(...(m.film ?? [1,1,1])));
    uniforms.mark = uniform(new T.Vector3(...(m.mark ?? [1,1,0])));
  } else {
    uniforms.paint = uniform(images[m.map] ?? null);
    uniforms.detail = uniform(images[m.detail] ?? null);
    uniforms.mapped = uniform(Boolean(m.map));
    uniforms.strength = uniform(m.strength ?? 0);
    uniforms.roughScale = uniform(m.detail === 'roller-normal' ? m.rough/.8 : 1);
    uniforms.finish = uniform(new T.Vector4(m.rough,m.metal,m.spec,m.coat));
    uniforms.emission = uniform(m.emit ?? 0);
    if (defines.PLANAR_MIRROR) Object.assign(uniforms, mirrorUniforms);
  }
  return new T.RawShaderMaterial({
    name, defines, uniforms, glslVersion: T.GLSL3, vertexShader: vertex, fragmentShader: fragment,
    transparent: sheet && !exterior, depthWrite: !sheet || exterior, premultipliedAlpha: true,
  });
}

function build(data, part, binary, images, shared, scene, portals, appliances, mirrorUniforms, mirrorMeshes, direct) {
  const materials = Object.entries(data.materials);
  const leaves = [];
  const applianceLeaves = [];
  let offset = 0;
  for (const [zone,door,id,count,length,...uv] of data.parts[part]) {
    const geometry = new T.BufferGeometry();
    // The two final packed columns are the material and irradiance UV pairs.
    const positions = new Float32Array(binary, offset, count*3);
    const normals = new Int8Array(binary, offset+12*count, count*4);
    const coords = new Uint16Array(binary, offset+16*count, count*4);
    offset += 24*count;
    const Index = count <= 65535 ? Uint16Array : Uint32Array;
    const indices = new Index(binary,offset,length);
    offset += (indices.byteLength+3) & ~3;
    geometry.setAttribute('position', new T.BufferAttribute(positions,3));
    geometry.setAttribute('surface', new T.BufferAttribute(normals,4,true));
    geometry.setAttribute('addresses', new T.BufferAttribute(coords,4,true));
    geometry.setIndex(new T.BufferAttribute(indices,1));
    geometry.computeBoundingBox();
    const [name,m] = materials[id];
    const portal = portals[door];
    const appId = typeof zone === 'string' && zone.startsWith('appliance:') ? zone.slice(10) : null;
    const app = appId ? appliances.find(a => a.id === appId) : null;
    const isMirrorMesh = !portal && !app && name === 'Mirror' && (zone === 'core' || (typeof zone === 'string' && zone.startsWith('mirror:')));
    const mesh = new T.Mesh(geometry,surfaceMaterial(shared,images,name,m,uv,portal,direct,isMirrorMesh ? mirrorUniforms : null));
    mesh.name = `${zone} / ${name}`;
    mesh.matrixAutoUpdate = false;
    if (portal) {
      mesh.frustumCulled = false;
      mesh.userData.door = door;
      portal.group.add(mesh);
      leaves.push(mesh);
    } else if (app) {
      mesh.frustumCulled = false;
      mesh.userData.appliance = app.index;
      app.group.add(mesh);
      applianceLeaves.push(mesh);
    } else {
      mesh.frustumCulled = false;
      if (isMirrorMesh) {
        mesh.userData.isWashroomMirror = true;
        mirrorMeshes.push(mesh);
      }
      if (uv[4]) {
        mesh.userData.strips = uv[4].map(([end,x,y,z,u,v,w]) => ({
          end, box:new T.Box3(new T.Vector3(x,y,z),new T.Vector3(u,v,w)),
        }));
      }
      scene.add(mesh);
    }
  }
  if (offset + (part==='campus' ? 3061*1527 : 0) !== binary.byteLength) throw Error(`Incomplete geometry: ${part}`);
  return { leaves, applianceLeaves, field: new Uint8Array(binary,offset), meshBytes: offset };
}

// Project the whole box onto the finite wall, not just its centre. Only
// opaque floor-to-ceiling faces in the base packet contribute wall spans.
function hiddenByWall({min,max},eye,walls) {
  if (min.z<.005 || max.z>2.75) return false;
  for (const [axis,plane,lo,hi] of walls) {
    const a = axis ? 'y' : 'x', b = axis ? 'x' : 'y';
    const d = plane-eye[a], dist = Math.abs(d);
    const near = d>0 ? min[a]-eye[a] : eye[a]-max[a];
    if (near<=dist+.005 || dist<.01) continue;
    const far = d>0 ? max[a]-eye[a] : eye[a]-min[a];
    const left = min[b]-eye[b], right = max[b]-eye[b];
    if (eye[b]+left*dist/(left<0?near:far)>lo+.01 &&
        eye[b]+right*dist/(right>0?near:far)<hi-.01) return true;
  }
  return false;
}

function displayPass(agx,gl) {
  const samples = gl.getInternalformatParameter(gl.RENDERBUFFER,gl.RGBA16F,gl.SAMPLES);
  const target = new T.WebGLRenderTarget(1,1,{
    type: T.HalfFloatType, samples: Math.min(4,samples[0] ?? 0), generateMipmaps:false,
    resolveDepthBuffer:false,
  });
  const scene = new T.Scene(), camera = new T.Camera();
  const material = new T.RawShaderMaterial({
    glslVersion:T.GLSL3, vertexShader:screenVertex, fragmentShader:screenFragment,
    uniforms:{ agx, image:uniform(target.texture) }, depthTest:false, depthWrite:false,
  });
  const screen = new T.Mesh(new T.PlaneGeometry(2,2),material);
  screen.frustumCulled = false;
  scene.add(screen);
  return { target, scene, camera };
}

export async function loadCampus(canvas, progress) {
  const started = performance.now();
  const renderer = new T.WebGLRenderer({ canvas, alpha:false, powerPreference:'high-performance' });
  const gl = renderer.getContext();
  if (gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096) throw Error('This tour needs 4096 px WebGL textures');
  renderer.info.autoReset = false;
  renderer.debug.onShaderError = (ctx,program,vs,fs) => {
    throw Error([ctx.getProgramInfoLog(program),ctx.getShaderInfoLog(vs),ctx.getShaderInfoLog(fs)].join(' '));
  };
  const data = await read('scene.json');
  progress(.04);
  let models = 0, maps = 0;
  const report = () => progress(.04+.34*models+.52*maps);
  const [binary,lut,ggx,{ images, bytes, gpuMaps }] = await Promise.all([
    read('campus.bin.gz',data).then(buf => { models=1; report(); return buf; }),
    read('agx.bin.gz',data), read('ggx.bin',data),
    textures(data,renderer,f => { maps=f; report(); }),
  ]);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(54,1,.032,48);
  camera.up.set(0,0,1);
  const agx = uniform(linear(new T.Data3DTexture(new Uint8Array(lut),48,48,48)));
  const output = gl.getExtension('EXT_color_buffer_float') ? displayPass(agx,gl) : null;
  const halfFloatMirror = Boolean(output || gl.getExtension('EXT_color_buffer_half_float'));
  const compact = matchMedia('(pointer: coarse)').matches;
  const mirrorLongEdge = compact ? 768 : 1024;
  const mirrorSamples = halfFloatMirror && !compact
    ? Math.min(4, (gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)?.[0]) ?? 0)
    : 0;
  const mirrorTarget = new T.WebGLRenderTarget(mirrorLongEdge, Math.round(mirrorLongEdge * 9 / 16), {
    type: halfFloatMirror ? T.HalfFloatType : T.UnsignedByteType,
    samples: mirrorSamples,
    minFilter: T.LinearFilter, magFilter: T.LinearFilter,
    generateMipmaps: false, depthBuffer: true, stencilBuffer: false,
  });
  const mirrorUniforms = {
    mirrorMap: uniform(mirrorTarget.texture),
    mirrorMatrix: uniform(new T.Matrix4()),
    mirrorCenter: uniform(new T.Vector3()),
    mirrorNormal: uniform(new T.Vector3(1, 0, 0)),
    mirrorRight: uniform(new T.Vector3(0, 1, 0)),
    mirrorUp: uniform(new T.Vector3(0, 0, 1)),
    mirrorHalf: uniform(new T.Vector2(0.743, 0.485)),
    mirrorActive: uniform(0),
    mirrorLogEncoded: uniform(halfFloatMirror ? 0 : 1),
  };
  const mirrors = (data.mirrors?.length ? data.mirrors : DEFAULT_MIRRORS).map(createMirrorPlan);
  const virtualCamera = new T.PerspectiveCamera(54, 1, .032, 48);
  const mirrorFrustum = new T.Frustum();
  const mirrorMeshes = [];
  let lastMirrorKey = '';

  const portals = data.doors.map(() => {
    const group = new T.Group();
    scene.add(group);
    return { group, weight:uniform(new T.Vector2()) };
  });
  const appliances = (data.appliances ?? []).map((spec, index) => {
    const group = new T.Group();
    scene.add(group);
    return { id: spec.id ?? 'fridge', index, group };
  });
  const firstFridge = (data.appliances ?? []).find(a => (a.kind ?? 'fridge') === 'fridge');
  const shared = {
    agx, moving:uniform(new T.Vector4(0,0,0,0)), contact:uniform(0), influence:uniform(null),
    response:uniform(linear(new T.DataTexture(new Uint16Array(ggx),64,64,T.RGFormat,T.HalfFloatType))),
    pitchPixels:uniform(0), mirrorPass:uniform(0), mirrorEncode:uniform(0),
    fridgeLight:uniform(new T.Vector4(...(firstFridge?.lightPos ?? [25.98, 4.934, 1.36]), 0)),
    fridgeMin:uniform(new T.Vector3(...(firstFridge?.interiorMin ?? [25.64, 4.65, 0.08]))),
    fridgeMax:uniform(new T.Vector3(...(firstFridge?.interiorMax ?? [26.32, 5.22, 1.44]))),
    lowIndex:uniform(new Int32Array(data.lowIndex)), alternate:uniform(data.alternate),
    center:uniform(data.rooms.map(([,p])=>new T.Vector3(...p))),
    low:uniform(data.rooms.map(([,,b])=>new T.Vector3(b[0],b[1],0))),
    high:uniform(data.rooms.map(([,,b])=>new T.Vector3(b[2],b[3],b[4]))),
    outside:uniform(data.outside.map(([,p])=>new T.Vector3(...p))),
  };
  for (const name of ['probes','skyline','logo','closedLight','openLight']) {
    shared[name] = uniform(images[name]);
  }
  const attach = (part,buffer) => build(data,part,buffer,images,shared,scene,portals,appliances,mirrorUniforms,mirrorMeshes,!output);
  const { leaves,applianceLeaves,field,meshBytes } = attach('campus',binary);
  const interactives = [...leaves, ...applianceLeaves];
  const visitor = new Visitor(data,field);
  const weights = new PortalWeights(visitor.doors);
  shared.influence.value = linear(new T.DataTexture(weights.data,weights.width,weights.height,T.RGFormat));
  const ray = new T.Raycaster();
  const frustum = new T.Frustum(), projection = new T.Matrix4();
  const stats = {
    textureBytes:Math.round(bytes+lut.byteLength+ggx.byteLength+weights.data.byteLength), meshBytes,
    samples:output?.target.samples ?? 0, hdr:!!output, frames:0, parts:1, gpuMaps,
    mirrorDraws:0, activeMirror:null, appliances:visitor.appliances.length,
  };
  const pending = new Set(Object.keys(data.parts).filter(name => name!=='campus'));
  async function stream(onArrival) {
    await Promise.all(Array.from(pending,async name => {
      let buffer;
      try {
        buffer = await read(name+'.bin.gz',data);
      } catch (error) {
        // A room download can be retried without rebuilding reception or the GPU maps.
        console.warn(`Could not download ${name}`,error);
        return;
      }
      const part = attach(name,buffer);
      if (part.applianceLeaves.length) interactives.push(...part.applianceLeaves);
      pending.delete(name);
      stats.meshBytes += part.meshBytes;
      stats.parts++;
      lastMirrorKey = '';
      onArrival(name);
    }));
    if (!pending.size) stats.completeMs = Math.round(performance.now()-started);
    return pending.size;
  }
  function syncDoors() {
    weights.update(visitor.doors);
    shared.influence.value.needsUpdate = true;
    shared.moving.value.set(0,0,0,0);
    visitor.doors.forEach((d,i) => {
      const { group,weight } = portals[i];
      const [x,y] = d.hinge, c = Math.cos(d.turn), s = Math.sin(d.turn);
      // Mesh vertices are already in floor coordinates. Rotate about the pin.
      group.rotation.z = d.turn;
      group.position.set(x-c*x+s*y,y-s*x-c*y,0);
      weight.value.set(d.amount,Math.abs(d.amount-d.opened));
      if (d.time>0 && d.time<1) {
        shared.moving.value.set(d.startX,d.startY,Math.abs(d.length),Math.atan2(d.dy,d.dx));
        shared.contact.value = 1.6*d.amount*(1-d.amount);
      }
    });
    let fridgeGlow = 0;
    visitor.appliances.forEach((a,i) => {
      const entry = appliances[i];
      if (entry) {
        const [x,y] = a.hinge, c = Math.cos(a.turn), s = Math.sin(a.turn);
        entry.group.rotation.z = a.turn;
        entry.group.position.set(x-c*x+s*y,y-s*x-c*y,0);
      }
      if (a.kind === 'fridge') {
        fridgeGlow = Math.max(fridgeGlow, a.light);
        shared.fridgeLight.value.set(a.lightPos[0], a.lightPos[1], a.lightPos[2], fridgeGlow);
        shared.fridgeMin.value.set(...a.interiorMin);
        shared.fridgeMax.value.set(...a.interiorMax);
      }
    });
    if (!visitor.appliances.length) shared.fridgeLight.value.w = 0;
  }
  function pickDoor(x,y) {
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera({x:2*(x-rect.left)/rect.width-1,y:1-2*(y-rect.top)/rect.height},camera);
    const hit = ray.intersectObjects(interactives,false)[0];
    if (!hit) return null;
    if (hit.object.userData.appliance !== undefined) {
      const app = visitor.appliances[hit.object.userData.appliance];
      return app && visitor.reachable(app) ? app : null;
    }
    const door = visitor.doors[hit.object.userData.door];
    return door && visitor.reachable(door) ? door : null;
  }
  function resize(width,height,fov=54) {
    renderer.setSize(width,height,false);
    output?.target.setSize(width,height);
    camera.aspect = width/height;
    camera.fov = fov;
    // Keep even the corners of the near plane inside the visitor, allowing one grid cell.
    const slope = Math.tan(fov*rad/2);
    camera.near = Math.min(.032,(radius-.01)/Math.hypot(1,slope*camera.aspect,slope));
    camera.updateProjectionMatrix();
    shared.pitchPixels.value = .022 * height / (2*slope);
    const mw = width >= height ? mirrorLongEdge : Math.max(256, Math.round(mirrorLongEdge * width / height));
    const mh = height > width ? mirrorLongEdge : Math.max(256, Math.round(mirrorLongEdge * height / width));
    if (mirrorTarget.width !== mw || mirrorTarget.height !== mh) {
      mirrorTarget.setSize(mw, mh);
      lastMirrorKey = '';
    }
    Object.assign(stats,{ width,height });
  }
  function viewport() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    const cap = compact ? 1320000 : 2200000;
    const scale = Math.min(devicePixelRatio,Math.sqrt(cap/(w*h)));
    resize(Math.round(w*scale),Math.round(h*scale),clamp(54+17*(1.6-w/h),50,72));
  }
  const walls = data.walls ?? [];
  const visible = box => frustum.intersectsBox(box) && !hiddenByWall(box,camera.position,walls);
  function renderMirror(active) {
    mirrorUniforms.mirrorActive.value = 1;
    mirrorUniforms.mirrorCenter.value.copy(active.center);
    mirrorUniforms.mirrorNormal.value.copy(active.normal);
    mirrorUniforms.mirrorRight.value.copy(active.right);
    mirrorUniforms.mirrorUp.value.copy(active.up);
    mirrorUniforms.mirrorHalf.value.set(active.hw, active.hh);
    const key = mirrorStateKey(active, camera, visitor.doors, visitor.appliances, stats.parts, stats);
    if (key === lastMirrorKey) return;
    computeMirrorCamera(active, camera, virtualCamera, mirrorUniforms.mirrorMatrix.value, 0.001, mirrorFrustum);
    // Independent visibility & strip range pass for the mirrored frustum (never reuse main culling).
    for (const mesh of scene.children) {
      if (!mesh.isMesh) continue;
      if (mesh.userData.isWashroomMirror) { mesh.visible = false; continue; }
      const geometry = mesh.geometry, strips = mesh.userData.strips;
      mesh.visible = mirrorFrustum.intersectsBox(geometry.boundingBox);
      if (!mesh.visible || !strips) continue;
      let first = 0, last = strips.length - 1;
      while (first <= last && !mirrorFrustum.intersectsBox(strips[first].box)) first++;
      if (first > last) { mesh.visible = false; continue; }
      while (last > first && !mirrorFrustum.intersectsBox(strips[last].box)) last--;
      const start = first === 0 ? 0 : strips[first - 1].end;
      geometry.setDrawRange(start, strips[last].end - start);
    }
    shared.mirrorPass.value = 1;
    shared.mirrorEncode.value = halfFloatMirror ? 0 : 1;
    renderer.setRenderTarget(mirrorTarget);
    renderer.clear();
    renderer.render(scene, virtualCamera);
    shared.mirrorPass.value = 0;
    shared.mirrorEncode.value = 0;
    lastMirrorKey = key;
    stats.mirrorDraws++;
  }
  function draw(trim=true) {
    const { x,y,z,yaw,pitch,roll } = visitor;
    camera.position.set(x,y,z);
    camera.rotation.set(Math.PI/2+pitch,0,yaw-Math.PI/2,'ZXY');
    if (roll) camera.rotateZ(roll);
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const active = mirrorMeshes.length ? selectActiveMirror(mirrors, camera, frustum, walls) : null;
    stats.activeMirror = active?.name ?? null;
    if (active) renderMirror(active);
    else mirrorUniforms.mirrorActive.value = 0;
    // Keep one draw per material, including any strips between the visible ends.
    for (const mesh of scene.children) {
      if (!mesh.isMesh) continue;
      const geometry = mesh.geometry, strips = mesh.userData.strips;
      mesh.visible = trim ? visible(geometry.boundingBox) : frustum.intersectsBox(geometry.boundingBox);
      if (!mesh.visible || !strips) continue;
      if (!trim) { geometry.setDrawRange(0,Infinity); continue; }
      let first = 0, last = strips.length-1;
      while (first<=last && !visible(strips[first].box)) first++;
      if (first>last) { mesh.visible = false; continue; }
      while (last>first && !visible(strips[last].box)) last--;
      const start = first===0 ? 0 : strips[first-1].end;
      geometry.setDrawRange(start,strips[last].end-start);
    }
    renderer.info.reset();
    renderer.setRenderTarget(output?.target ?? null);
    renderer.render(scene,camera);
    stats.triangles = renderer.info.render.triangles;
    stats.calls = renderer.info.render.calls;
    if (output) {
      renderer.setRenderTarget(null);
      renderer.render(output.scene,output.camera);
      stats.calls++;
    }
    stats.frames++;
  }
  function photograph(name,width=1600) {
    const [x,y,z,yaw,pitch,roll,lens] = data.shots[name].pose;
    Object.assign(visitor,{ x,y,z,yaw:yaw*rad,pitch:pitch*rad,roll:roll*rad });
    resize(width,width*9/16,2*Math.atan(18*9/(16*lens))/rad);
    draw();
    return canvas.toDataURL('image/png');
  }
  progress(.94);
  viewport();
  syncDoors();
  return { visitor, syncDoors, pickDoor, draw, viewport, stats, photograph, started, stream,
           plan:asset('plan.png',data).href };
}
