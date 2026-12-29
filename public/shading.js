// The EXRs and bakes are scene-linear. Compact log textures are decoded before
// applying albedo, reflection or the AgX display transform.
const irradiance = `
uniform sampler2D closedLight, openLight, influence;
uniform vec2 leaf;
vec3 decode(vec3 x) {
  return (exp2(x * 10.) - 1.) / 16.;
}
vec2 localState(vec2 p) {
  return leaf.x >= 0. ? leaf : textureLod(influence, p / vec2(30.60,15.26), 0.).rg;
}
vec3 lighting(vec2 st, float t, bool point) {
  if (point) st = (floor(st * vec2(textureSize(closedLight,0))) + .5) / vec2(textureSize(closedLight,0));
  vec3 a = decode(textureLod(closedLight, st, 0.).rgb);
  if (t < .001) return a;
  return mix(a, decode(textureLod(openLight, st, 0.).rgb), t);
}
`;

const display = `
uniform highp sampler3D agx;
vec3 filmic(vec3 linear) {
  vec3 stops = log2(max(linear,vec3(0.)) * exp2(.275) + 1./1024.);
  vec3 st = clamp((stops + 10.) / 19., 0., 1.);
  return texture(agx, (st * 47. + .5) / 48.).rgb;
}
`;

export const vertex = `
precision highp float;
precision highp int;
uniform mat4 projectionMatrix, viewMatrix, modelMatrix;
uniform vec4 uvTransform;
in vec3 position;
in vec4 surface;
in vec4 addresses;
out vec3 world, normal, vertexLight;
out vec4 st;
flat out int chart;
${irradiance}
void main() {
  world = (modelMatrix * vec4(position,1.)).xyz;
  normal = mat3(modelMatrix) * surface.xyz;
  st = vec4(addresses.xy * uvTransform.zw + uvTransform.xy, addresses.zw);
  chart = int(surface.w > .5);
  vertexLight = chart == 0 ? lighting(st.zw,localState(world.xy).r,true) : vec3(0.);
  gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
}
`;

export const fragment = `
precision highp float;
precision highp int;
in vec3 world, normal, vertexLight;
in vec4 st;
flat in int chart;
out vec4 pixel;
uniform vec3 cameraPosition, tint;
uniform sampler2D probes;
uniform vec3 center[ROOM_COUNT], low[ROOM_COUNT], high[ROOM_COUNT];
uniform int lowIndex[ROOM_COUNT], alternate;
uniform bool furniture;
uniform float pitchPixels, rows, mirrorPass, mirrorEncode;
float changed;
const float PI = 3.141592653589793;
${irradiance}
${display}

// A wall or glass sheet must use the probe on its visible side.
int room(vec3 p) {
  if (p.y < 2.52) {
    if (p.x > 26.3) return 15;
    if (p.x > 16.3 && p.x < 21.8) return p.x < 18.76 ? 12 : 16;
    if (p.x > 3.09 && p.x < 7.) return 14;
  }
  if (p.x < 6.54 && p.y > 8.77) return 10;
  if (p.x < 3.09) return p.y < 5.25 ? 11 : 13;
  #if ROOM_COUNT >= 19
    if (p.x < 3.88 && p.y < 5.24) return 17;
    if (p.x < 6.99 && (p.x < 6.54 || p.y < 8.1)) return 18;
  #endif
  if (p.x < 15.12) return p.x >= 6.54 && p.y > 8.1 ? 3 : 0;
  if (p.x > 25.18 && p.y > 8.91) return 6;
  if (p.x > 25.57) return 9;
  if (p.x < 20.26 && p.y > 8.96) return 4;
  if (p.y > 10.255) return 5;
  if (p.y < 4.4) return 1;
  if (p.x > 23.89 || p.y > 8.96) return 2;
  return p.x < 20.26 ? 8 : 7;
}
vec2 polar(vec3 d) {
  return vec2(atan(d.x,d.y)/(2.*PI)+.5, asin(clamp(d.z,-1.,1.))/PI+.5);
}
vec3 levelRGB(vec2 origin,vec2 uv,float level) {
  // Sharp hemisphere pair at the bottom, four prefiltered levels above.
  float k = exp2(-level);
  vec2 offset = level == 0. ? vec2(0.) : vec2(512. * (1. - k*2.),256.);
  vec2 size = vec2(512.,256.) * k;
  vec2 at = origin + offset + clamp(size * uv,vec2(.5),size-.5);
  return decode(textureLod(probes,at / vec2(2560.,3456.),0.).rgb);
}
vec3 filtered(int i,vec2 uv,float rough) {
  vec2 origin = vec2(float(i%5)*512.,float(i/5)*384.);
  float lod = clamp(rough * 6. - .08,0.,4.);
  float level = floor(lod);
  vec3 a = levelRGB(origin,uv,level);
  if (lod == level) return a;
  return mix(a,levelRGB(origin,uv,level+1.),lod-level);
}
vec3 reflection(vec3 n,vec3 dir,float rough) {
  vec3 pos = world + n*.06;
  int i = room(pos);
  int lower = lowIndex[i];
  float under = furniture && lower>=0 ? 1.-smoothstep(.40,.75,world.z) : 0.;
  if (under>=1.) return filtered(lower,polar(dir),rough);
  vec3 top = high[i];
  if (i==0 && pos.x<6.54) top.y = 8.775;
  vec3 start = clamp(pos,low[i]+.015,top-.015);
  vec3 farSide = mix(low[i],top,step(vec3(0.),dir));
  vec3 t = abs(farSide-start)/max(abs(dir),vec3(.000001));
  float travel = min(min(t.x,t.y),t.z);
  vec3 fromProbe = start + dir * travel - center[i];
  vec2 uv = polar(normalize(fromProbe));
  // Match the projected width of the lobe, not just its centre. A light
  // near the probe subtends a much smaller angle at a distant surface.
  float width = rough * sqrt(clamp(travel/length(fromProbe),1.,10.));
  vec3 reflected = filtered(i,uv,width);
  if (changed>.001) reflected = mix(reflected,filtered(i+alternate,uv,width),changed);
  if (under>0.) reflected = mix(reflected,filtered(lower,polar(dir),rough),under);
  return reflected;
}

#ifdef SHEET
uniform float haze, coating, gloss;
uniform vec3 film, mark;
uniform sampler2D logo, skyline;
uniform vec3 outside[OUTSIDE_COUNT];
vec3 district(vec3 ray) {
  int i = world.x > 30.6 ? (world.y>8.91 ? 2 : 4) : 3;
  if (world.y > 15.26) {
    i = world.x < 15.12 ? 0 : world.x < 20.26 ? 5 : world.x < 25.18 ? 6 : 1;
  }
  #if OUTSIDE_COUNT >= 11
    if (i==3) i = world.y < 5.25 ? 7 : world.y > 8.78 ? 8 : 3;
    if (i==0) i = world.x < 6.54 ? 9 : world.x > 10.27 ? 10 : 0;
  #endif
  // Project steep views onto the low roofs rather than sliding the street
  // with the distant skyline. The east return faces 332356207 at ~23.6 m.
  float invRange = max(-ray.z/(world.z+20.3),1./145.);
  if (i==2 || i==4) invRange = max(invRange,ray.x/23.6);
  if (i==1) invRange = max(invRange,max(0.,ray.x)/24.);
  vec3 d = normalize(ray + (world-outside[i])*invRange);
  if (i==2 || i==4) d.xy = vec2(-d.y,d.x);
  if (i==3 || i==7 || i==8) d.xy = vec2(d.y,-d.x);
  vec2 uv = polar(d);
  uv = clamp(vec2(2.*uv.x-.5,uv.y),vec2(.006),vec2(.994));
  vec2 at = i<4 ? (uv+vec2(i%2,i/2))*1536. :
            (uv+(i<7 ? vec2(3,i-4) : vec2(i-7,3)))*1024.;
  return decode(texture(skyline,at/vec2(4096.,OUTSIDE_COUNT>7 ? 4096. : 3072.)).rgb);
}
vec4 shade(vec3 v,vec3 n,vec3 light) {
  float c = clamp(dot(v,n),0.,1.);
  float f = .04258 + .95742 * pow(1.-c,5.);
  float reflectance = coating + (1.-coating)*2.*f/(1.+f);
  vec3 nx = dFdx(n), ny = dFdy(n);
  float lobe = sqrt(gloss*gloss+min(.125,.12*(dot(nx,nx)+dot(ny,ny))));
  vec3 mirror = reflection(n,reflect(-v,n),lobe);
  #ifdef EXTERIOR
    return vec4(mix(district(-v)*tint,mirror,reflectance),1.);
  #else
    float frost = haze;
    if (mark.z>0.) {
      vec2 uv = (st.xy-.5)*mark.xy+.5;
      float cut = texture(logo,uv).r;
      if (all(lessThan(abs(uv-.5),vec2(.5)))) frost *= 1. - mark.z*cut;
    }
    float clear = (1.-reflectance)*(1.-frost);
    float transmitted = dot(tint,vec3(.2126,.7152,.0722))*clear;
    vec3 reflected = mirror*reflectance + light*film*frost*(1.-reflectance);
    return vec4(reflected, 1.-transmitted);
  #endif
}
#else
uniform vec4 finish;
uniform float strength, roughScale, emission, contact;
uniform sampler2D paint, detail, response;
uniform bool mapped;
uniform vec4 moving, fridgeLight;
uniform vec3 fridgeMin, fridgeMax;
#ifdef PLANAR_MIRROR
uniform sampler2D mirrorMap;
uniform mat4 mirrorMatrix;
uniform vec3 mirrorCenter, mirrorNormal, mirrorRight, mirrorUp;
uniform vec2 mirrorHalf;
uniform float mirrorActive, mirrorLogEncoded;
#endif

vec3 perturb(vec3 n,vec2 xy) {
  vec3 ex=dFdx(world), ey=dFdy(world);
  vec2 a=dFdx(st.xy), b=dFdy(st.xy);
  vec3 p=cross(ey,n),q=cross(n,ex);
  vec3 u=p*a.x+q*b.x, v=p*a.y+q*b.y;
  float inv = inversesqrt(max(max(dot(u,u),dot(v,v)),1.e-19));
  return normalize(n + (u*xy.x+v*xy.y)*inv);
}
vec4 shade(vec3 v,vec3 n,vec3 light) {
  vec3 base = tint;
  if (mapped) {
    vec3 pigment = texture(paint,st.xy).rgb;
    #ifdef EXAM_INK
      // Hold fine toner strokes through mip filtering without sharpening
      // the lightmap or biasing the texture level during camera motion.
      vec2 px = st.xy * vec2(textureSize(paint,0));
      float footprint = max(length(dFdx(px)),length(dFdy(px)));
      pigment *= mix(vec3(1.),pigment,smoothstep(1.,3.5,footprint));
    #endif
    base *= pigment;
  }
  float rough=finish.x, metal=finish.y, spec=finish.z, coat=finish.w;
  if (strength>0.) {
    vec3 grain = texture(detail,st.xy).rgb;
    rough = clamp(grain.b*roughScale,.04,1.);
    n = perturb(n,(grain.xy*2.-1.)*strength);
  }
  if (emission>1.) return vec4(base*emission,1.);
  if (moving.z!=0. && abs(world.z)<.025) {
    vec2 delta = world.xy-moving.xy;
    vec2 axis = vec2(cos(moving.w),sin(moving.w));
    float d = length(delta-axis*clamp(dot(delta,axis),0.,moving.z));
    light *= 1.-contact*exp(-d*d*240.);
  }
  if (fridgeLight.w>.001) {
    vec3 pad = vec3(.14,.14,.10);
    if (all(greaterThan(world,fridgeMin-pad)) && all(lessThan(world,fridgeMax+pad))) {
      vec3 toLamp = fridgeLight.xyz-world;
      float dist = length(toLamp);
      vec3 ldir = toLamp/max(dist,.001);
      vec3 dLo = smoothstep(fridgeMin-vec3(.02,.06,.04),fridgeMin+vec3(.04),world);
      vec3 dHi = 1.-smoothstep(fridgeMax-vec3(.04),fridgeMax+vec3(.14,.06,.04),world);
      float cavity = dLo.x*dLo.y*dLo.z*dHi.x*dHi.y*dHi.z;
      float wrap = clamp((dot(n,ldir)+.45)/1.45,0.,1.);
      float atten = 1./(1.+3.2*dist*dist);
      light += vec3(1.,.96,.89)*2.4*fridgeLight.w*cavity*atten*(.35+.65*wrap);
    }
  }
  #ifdef PLANAR_MIRROR
    if (mirrorPass<.5 && mirrorActive>.5 && dot(n,mirrorNormal)>.92) {
      vec3 rel = world-mirrorCenter;
      float planeDist = abs(dot(rel,mirrorNormal));
      float uExt = abs(dot(rel,mirrorRight));
      float vExt = abs(dot(rel,mirrorUp));
      if (planeDist<.022 && uExt<=mirrorHalf.x+.006 && vExt<=mirrorHalf.y+.006) {
        vec4 proj = mirrorMatrix*vec4(world,1.);
        if (proj.w>1.e-5) {
          vec2 ruv = proj.xy/proj.w;
          if (all(greaterThanEqual(ruv,vec2(.0005))) && all(lessThanEqual(ruv,vec2(.9995)))) {
            vec3 planar = texture(mirrorMap,ruv).rgb;
            if (mirrorLogEncoded>.5) planar = decode(planar);
            float facing = clamp(dot(n,v),0.,1.);
            // Silvered float-glass mirror: ~89-92% reflectivity with subtle green tint & Fresnel.
            vec3 glassTint = mix(vec3(.875,.915,.900),vec3(.945,.955,.950),pow(1.-facing,5.));
            float edge = min(mirrorHalf.x-uExt,mirrorHalf.y-vExt);
            float bevel = smoothstep(0.,.005,edge);
            vec3 rim = base*reflection(n,reflect(-v,n),.08);
            vec3 silvered = planar*glassTint + light*vec3(.006,.008,.008);
            return vec4(mix(rim,silvered,bevel),1.);
          }
        }
      }
    }
  #endif
  // Integrate a wider lobe when a chrome tube spans just a few pixels.
  vec3 nx = dFdx(n), ny = dFdy(n);
  rough = sqrt(rough*rough+min(.22,.17*(dot(nx,nx)+dot(ny,ny))));
  float facing = clamp(dot(n,v),0.,1.);
  vec3 F0 = mix(vec3(spec*.071 + .04*coat),base,metal);
  vec2 dfg = texture(response,vec2(facing,rough)).rg;
  float edge = mix(min(1.,2.*spec+coat),1.,metal);
  vec3 F = F0*dfg.x + edge*dfg.y;
  vec3 dir = normalize(mix(reflect(-v,n),n,min(.95,rough*rough*rough)));
  // As the lobe approaches a hemisphere the local irradiance captures
  // occlusion (e.g. carpet under a desk) that an eye-height probe cannot.
  float broad = smoothstep(.5,.94,rough)*(1.-metal);
  vec3 shiny = F*mix(reflection(n,dir,rough),light,broad);
  vec3 diffuse = base*light*(1.-metal)*(1.-F);
  return vec4(diffuse+shiny+emission*base,1.);
}
#endif
void main() {
  vec3 v = normalize(cameraPosition-world);
  vec2 state = localState(world.xy);
  changed = state.g;
  vec3 light = chart==1 ? lighting(st.zw,state.r,false) : vertexLight;
  pixel = shade(v,normalize(normal),light);
  #ifdef DISPLAY_DIRECT
    if (mirrorPass>.5) {
      if (mirrorEncode>.5) {
        vec3 c = pixel.rgb/max(pixel.a,.001);
        pixel.rgb = (log2(1.+max(c,vec3(0.))*16.)/10.)*pixel.a;
      }
    } else {
      pixel.rgb = filmic(pixel.rgb/max(pixel.a,.001))*pixel.a;
    }
  #else
    // Opaque HDR pixels have a spare channel. Carry the projected row
    // filter to resolve both slats and the sky visible between them.
    if (mirrorPass<.5 && rows>0.) pixel.a = 1.-rows*(1.-smoothstep(2.5,6.,pitchPixels*gl_FragCoord.w));
  #endif
}
`;

export const screenVertex = `
precision highp float;
in vec3 position;
out vec2 uv;
void main() {
  uv = position.xy*.5+.5;
  gl_Position = vec4(position.xy,0.,1.);
}
`;

export const screenFragment = `
precision highp float;
in vec2 uv;
uniform sampler2D image;
out vec4 pixel;
${display}
void main() {
  vec4 hdr = texture(image,uv);
  if (hdr.a<.999) {
    vec2 stepY = vec2(0.,(1.-hdr.a)/float(textureSize(image,0).y));
    hdr.rgb = .5*(textureLod(image,uv-stepY,0.).rgb+textureLod(image,uv+stepY,0.).rgb);
  }
  pixel = vec4(filmic(hdr.rgb),1.);
}
`;
