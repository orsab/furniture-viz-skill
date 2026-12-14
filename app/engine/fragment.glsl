precision highp float;
precision highp sampler2D;
precision highp sampler2DShadow;
precision highp sampler2DArrayShadow;

in vec4 vUV, vColor;
uniform sampler2D uBase;
// Tint/opacity, emission/metalness, roughness/normal scale/environment, coat/sheen,
// UV transform, mode/cutoff/AO/vertex color, UV sets, secondary UV sets/angle/shadow.
uniform vec4 uMaterial[8];
vec2 chart(float channel) { return mix(vUV.xy, vUV.zw, channel); }

#ifdef DEPTH_ONLY
void main() {
  if (uMaterial[5].y > 0.0 && texture(uBase, chart(uMaterial[6].x)).a * vColor.a * uMaterial[0].a < uMaterial[5].y) discard;
}
#else
in vec3 vPosition, vNormal, vClip;
out vec4 pixel;
uniform mat4 uView, uSun, uFill, uRim;
// Eye/orthographic, scene center/radius, projection coefficients, AO/alpha/LED counts.
uniform vec4 uFrame[4], uRig[13], uBulbs[64];
uniform sampler2D uNormal, uRough, uMetal, uAO, uEmission, uRoomEnv;
uniform sampler2D uShadowDepth, uUnderside, uDepth;
uniform sampler2DShadow uShadow, uFillShadow, uRimShadow;
uniform sampler2DArrayShadow uLampShadow;
const float PI = 3.14159265;
const mat2 SPIRAL = mat2(-0.737369, 0.67549, -0.67549, -0.737369);

float sat(float x) { return clamp(x, 0.0, 1.0); }
float pow5(float x) { float y = x*x; return x*y*y; }
float noise() { return fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }
vec2 spiralStart() { float a = noise()*2.0*PI; return vec2(cos(a), sin(a)); }
vec2 screen() { return 0.5 + 0.5 * vClip.xy / vClip.z; }
vec3 srgb(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(12.92*c, 1.055*pow(c, vec3(1.0/2.4))-0.055, step(vec3(0.0031308), c));
}

// Compress highlights without bleaching midtone swatches. Finish in display sRGB.
vec3 display(vec3 c) {
  c *= uRig[1].w;
  float peak = max(max(c.r, c.g), c.b);
  if (peak > 0.68) {
    float shoulder = 1.0 - 0.1024 / (peak - 0.36);
    c = mix(c * (shoulder / peak), vec3(shoulder), 1.0 - 1.0 / (1.0 + 0.19 * (peak - shoulder)));
  }
  return srgb(c) + (noise()-0.5)/255.0;
}

vec3 background() {
  vec2 q = screen() - vec2(0.42, 0.62);
  float falloff = smoothstep(0.03, 0.86, length(q * vec2(0.94, 1.08)));
  return mix(uRig[10].rgb, uRig[11].rgb, falloff) * uRig[12].w;
}

// Blocker search followed by variable-radius percentage-closer filtering. Account
// for the receiver's slope so the plane doesn't cast a shadow on itself.
float sunlight(vec3 n, vec3 l) {
  float nl = dot(n, l);
  if (nl < 0.001 || uMaterial[7].w < 0.5) return 1.0;
  vec3 p = (uSun * vec4(vPosition, 1.0)).xyz * 0.5 + 0.5;
  if (any(greaterThan(abs(p - 0.5), vec3(0.5)))) return 1.0;
  vec2 slope = (mat3(uSun) * n).xy * (0.5 * uFrame[1].w / max(nl, 0.12));
  p.z -= 0.00018 + 0.00032*length(slope);
  float gap = 0.0, hits = 0.0;
  vec2 dir = spiralStart();
  for (int i=0; i<12; ++i) {
    vec2 delta = dir * float(i)*0.0029;
    float d = p.z + dot(slope, delta) - texture(uShadowDepth, p.xy+delta).r;
    if (d > 0.00015) { gap += d; hits += 1.0; }
    dir = SPIRAL*dir;
  }
  if (hits == 0.0) return 1.0;
  float radius = clamp((gap/hits)*0.38, 0.0007, 0.048);
  float sum = 0.0;
  for (int i=0; i<24; ++i) {
    vec2 delta = dir * radius * sqrt((float(i)+0.5)/24.0);
    sum += texture(uShadow, vec3(p.xy+delta, p.z + dot(slope, delta)));
    dir = SPIRAL*dir;
  }
  return sum/24.0;
}

// Broad secondary panels must not illuminate a closed compartment through its back.
float panelVisibility(mat4 vp, sampler2DShadow depth, vec3 n, float nl) {
  if (nl <= 0.0 || uMaterial[7].w < 0.5) return 1.0;
  vec3 p = (vp * vec4(vPosition, 1.0)).xyz * 0.5 + 0.5;
  if (any(greaterThan(abs(p - 0.5), vec3(0.5)))) return 1.0;
  vec2 slope = (mat3(vp)*n).xy * (0.5*uFrame[1].w / max(0.12, nl));
  p.z -= 0.00045 + 0.0007*length(slope);
  float sum = 0.0;
  vec2 dir = spiralStart();
  for (int i=0; i<12; ++i) {
    vec2 delta = dir*(float(i)+0.5)*0.002;
    sum += texture(depth, vec3(p.xy+delta, p.z+dot(slope,delta)));
    dir = SPIRAL * dir;
  }
  return sum/12.0;
}

// Integrate the actual lowest surface over a footprint. Feet have tight shadows;
// elevated panels have a broader, weaker penumbra. No painted contact decals.
float contact() {
  vec2 uv = 0.5 + (vPosition.xz - uFrame[1].xz) / (2.0*uFrame[1].w);
  if (any(greaterThan(abs(uv-0.5), vec2(0.49)))) return 0.0;
  vec2 dir = spiralStart();
  float sum = 0.0;
  for (int i=0; i<24; ++i) {
    float t = (float(i)+0.5)/24.0;
    float radius = 0.15*t*t;
    float h = texture(uUnderside, uv + radius*dir).r;
    sum += exp2(-h*14.0 - radius/(0.012+h*1.4));
    dir = SPIRAL*dir;
  }
  return sum/24.0;
}

// Screen-space obscurance in millimeters. Reconstruct both projections from
// the camera depth pass and weight by the local surface hemisphere.
float obscurance(vec3 normal) {
  if (uFrame[3].x < 0.5) return 1.0;
  vec4 lens = uFrame[2];
  vec3 p = (uView * vec4(vPosition, 1.0)).xyz;
  vec3 n = mat3(uView)*normal;
  vec2 uv = screen(), size = vec2(textureSize(uDepth, 0));
  float radius = clamp(uFrame[1].w*0.14, 42.0, 215.0);
  bool ortho = uFrame[0].w > 0.5;
  vec2 scale = (0.5*radius) / (lens.xy * (ortho ? 1.0 : -p.z));
  vec2 dir = spiralStart();
  float sum = 0.0;
  for (int i=0; i<20; ++i) {
    float t = (float(i)+0.65)/20.0;
    vec2 q = uv + dir*scale*(0.018+t*t);
    dir = SPIRAL * dir;
    if (any(greaterThan(abs(q-0.5), vec2(0.5)))) continue;
    // Reconstruct at the sampled texel center, especially on grazing floors.
    q = (floor(q*size) + 0.5) / size;
    float d = texture(uDepth, q).r*2.0 - 1.0;
    float z = ortho ? (d-lens.w)/lens.z : -lens.w/(d+lens.z);
    vec3 delta = vec3((2.0*q-1.0) * lens.xy * (ortho ? 1.0 : -z), z) - p;
    float dist = max(0.5, length(delta));
    sum += max(0.0, dot(n, delta)/dist - 0.075) * max(0.0, 1.0-dist/radius);
  }
  return max(0.23, 1.0-2.15*sum/20.0);
}

float lampVisibility(int index, vec3 ray, float reach) {
  if (index >= int(uFrame[3].w) || uMaterial[7].w < 0.5) return 1.0;
  vec3 a = abs(ray);
  int axis = a.x > a.y ? (a.x > a.z ? 0 : 2) : (a.y > a.z ? 1 : 2);
  float z = a[axis];
  if (z <= 8.0) return 1.0;
  float layer = float(6*index + 2*axis + (ray[axis]<0.0 ? 1 : 0));
  vec2 uv = 0.5 + 0.5*vec2(ray[(axis+1)%3], ray[(axis+2)%3])/z;
  float depth = (1.0 - 8.0/(z - 1.5 - 0.004*z)) * reach/(reach-8.0);
  float sum = 0.0;
  for (int i=0; i<4; ++i) {
    vec2 delta = (vec2(i & 1, i >> 1)-0.5) * (1.8/384.0);
    sum += texture(uLampShadow, vec4(uv + delta, layer, depth));
  }
  return sum*0.25;
}

// World-space joints stay fixed when orbiting, changing room size or moving
// the figure. Use the continuous gradient for mip selection across board ends.
vec4 flooring(float mode, out vec2 uv) {
  vec2 mm = vec2(vPosition.x, -vPosition.z);
  vec2 size = mode == 5.0 ? vec2(1370.0,172.0) : vec2(mode == 6.0 ? 600.0 : 1350.0);
  vec2 course = mm / size;
  if (mode == 5.0) course.x += floor(course.y)*0.38197;
  vec2 tile = floor(course);
  vec2 grain = fract((tile.x*vec2(0.1031,0.7549) + tile.y*vec2(0.5698,0.3791)) * 13.0);
  uv = mm * 0.002 * uMaterial[4].xy;
  vec4 data = textureGrad(uBase, uv + grain, dFdx(uv), dFdy(uv));
  vec2 edge = (0.5-abs(fract(course)-0.5))*size;
  vec2 aa = max(vec2(0.2), 0.5*fwidth(mm));
  float seam = mode == 5.0 ? 0.85 : 1.15;
  vec2 gap = (1.0-smoothstep(seam-aa, seam+aa, edge)) * min(vec2(1.0), seam/aa);
  float joint = max(gap.x, gap.y);
  data.r *= (0.86+0.22*grain.y)*(1.0-0.64*joint);
  data.g = mix(data.g, 0.85, joint);
  return data;
}

vec3 bump(vec3 n, vec2 uv, vec3 map) {
  vec3 dp1 = dFdx(vPosition), dp2 = dFdy(vPosition);
  vec2 du1 = dFdx(uv), du2 = dFdy(uv);
  vec3 t = cross(dp2,n)*du1.x + cross(n,dp1)*du2.x;
  vec3 b = cross(dp2,n)*du1.y + cross(n,dp1)*du2.y;
  map.xy *= uMaterial[2].yz;
  float scale = inversesqrt(max(1e-12, max(dot(t,t), dot(b,b))));
  return normalize(n*map.z + (t*map.x+b*map.y)*scale);
}

vec3 roomRadiance(vec3 direction, float lod) {
  // The panorama's curtained window faces the cabinet; the panorama lights
  // the room geometry rather than replacing it with a flat photograph.
  vec2 uv = vec2(atan(direction.z, direction.x + 1e-6)/(2.0*PI) + 0.302,
    acos(clamp(direction.y, -1.0, 1.0))/PI);
  return textureLod(uRoomEnv, uv, lod).rgb;
}

// Gloss-dependent environment reflection. Studio mode uses analytic softboxes.
vec3 environment(vec3 r, float rough) {
  if (uRig[12].x > 0.5) return roomRadiance(r, rough*rough*8.0)*uRig[5].w*uMaterial[2].w;
  float spread = rough*rough;
  float sky = smoothstep(-0.15-spread, 0.18+spread, r.y);
  vec3 c = mix(uRig[6].rgb*0.55, uRig[5].rgb*0.82, sky);
  float side = smoothstep(0.3, 0.95, abs(r.x)) * (1.0 - smoothstep(-0.55, 0.2, r.z));
  c *= 1.0 - side * (0.82 - 0.52*spread);
  vec3 window = normalize(r + vec3(0.0, -0.22, -0.40));
  float edge = 0.025 + 0.6*spread;
  float band = (1.0 - smoothstep(0.23-edge, 0.23+edge, abs(window.z))) *
               (1.0 - smoothstep(0.49-edge, 0.49+edge, abs(window.y)));
  c += (window.x < 0.0 ? uRig[7].rgb*6.5 : uRig[8].rgb*4.0) * band / (1.0+6.0*spread);
  c += uRig[7].rgb * 5.0 * smoothstep(0.9-edge, 1.0, r.y) / (1.0+5.0*spread);
  c += uRig[9].rgb * 3.2 * smoothstep(0.88-edge, 1.0, dot(r, normalize(vec3(0.15,0.5,-1.0)))) / (1.0+5.0*spread);
  return c * uRig[5].w * uMaterial[2].w;
}

// Trowbridge-Reitz normal distribution with height-correlated Smith visibility.
float ggx(float nv, float nl, float nh, float rough) {
  float a = rough*rough, a2 = a*a;
  float d = nh*nh*(a2-1.0)+1.0;
  float vis = nl*sqrt(nv*nv*(1.0-a2)+a2) + nv*sqrt(nl*nl*(1.0-a2)+a2);
  return a2*0.5 / max(1e-7, PI*d*d*vis);
}
struct Surface { vec3 n; vec3 v; vec3 diffuse; vec3 f0; float nv; float rough; };
vec3 direct(Surface s, vec3 l, vec3 radiance) {
  float nl = sat(dot(s.n,l));
  if (nl <= 0.0) return vec3(0.0);
  vec3 h = normalize(l+s.v);
  float nh = sat(dot(s.n,h)), f = pow5(1.0-sat(dot(s.v,h)));
  vec3 F = mix(s.f0, vec3(1.0), f);
  vec3 result = (1.0-F)*s.diffuse/PI + F*ggx(s.nv, nl, nh, s.rough);
  float coat = uMaterial[3].x*mix(0.04, 1.0, f);
  result = result*(1.0-coat) + coat*ggx(s.nv, nl, nh, max(0.18, uMaterial[3].y));
  return result * radiance * nl;
}

void main() {
  float mode = uMaterial[5].x;
  if (mode == 3.0) {
    pixel = vec4(srgb(background()) + (noise()-0.5)/255.0, 1.0);
    return;
  }
  vec2 uv = chart(uMaterial[6].x);
  vec4 texel;
  if (mode >= 5.0) texel = flooring(mode, uv);
  else texel = texture(uBase, uv);
  vec4 base = uMaterial[0] * vColor * (mode >= 4.0 ? vec4(texel.rrr,1.0) : texel);
  if (base.a < uMaterial[5].y) discard;
  if (mode == 1.0) { pixel = vec4(srgb(base.rgb), base.a); return; }
  vec3 geometric = dot(vNormal,vNormal) > 1e-18 ? normalize(vNormal) : normalize(cross(dFdx(vPosition),dFdy(vPosition)));
  if (!gl_FrontFacing) geometric = -geometric;
  vec3 key = normalize(-vec3(uSun[0].z, uSun[1].z, uSun[2].z));
  float sunPower = uRig[12].y;
  float visibility = sunPower > 0.0 ? sunlight(geometric, key) : 1.0;
  float ao = mode == 2.0 && length(vPosition.xz-uFrame[1].xz) > uFrame[1].w ? 1.0 : obscurance(geometric);
  float ground = vPosition.y < 0.1 && geometric.y > 0.99 ? contact() : 0.0;
  if (mode == 2.0) {
    float shade = 1.0 - (0.72+0.28*visibility) * (1.0 - 0.82*ground) * ao;
    if (uFrame[3].y > 0.5) pixel = vec4(0.0, 0.0, 0.0, shade);
    else pixel = vec4(srgb(background() * (1.0-shade)) + (noise()-0.5)/255.0, 1.0);
    return;
  }

  vec3 detail;
  float grain;
  if (mode >= 4.0) {
    vec2 xy = texel.ba*2.0-1.0;
    detail = vec3(xy, sqrt(max(0.0,1.0-dot(xy,xy))));
    grain = texel.g;
  } else {
    uv = chart(uMaterial[6].y);
    detail = texture(uNormal, uv).xyz*2.0-1.0;
    grain = texture(uRough, chart(uMaterial[6].z)).g;
  }
  vec3 n = bump(geometric, uv, detail);
  vec3 v = uFrame[0].w > 0.5 ? vec3(uView[0].z, uView[1].z, uView[2].z) : normalize(uFrame[0].xyz-vPosition);
  float nv = clamp(dot(n,v), 0.001, 1.0);
  float rough = clamp(uMaterial[2].x * grain, 0.115, 1.0);
  float metal = uMaterial[1].w * texture(uMetal, chart(uMaterial[6].w)).b;
  ao *= mix(1.0, texture(uAO, chart(uMaterial[7].x)).r, uMaterial[5].z) * (1.0 - 0.72*ground);
  Surface s = Surface(n, v, base.rgb*(1.0-metal), mix(vec3(0.04), base.rgb, metal), nv, rough);
  vec3 sky = mix(uRig[1].rgb, uRig[0].rgb, 0.5+0.5*n.y);
  vec3 ambient = sky*uRig[0].w*0.54 + uRig[5].rgb*uRig[5].w*(0.32+0.13*n.y);
  if (uRig[12].x > 0.5) ambient = mix(ambient, roomRadiance(n, 8.0)*uRig[5].w, 0.38);
  vec3 indirect = s.diffuse * ambient;
  float grazing = pow5(1.0-nv);
  vec3 reflection = reflect(-v,n);
  vec3 specular = mix(s.f0, max(s.f0,vec3(1.0-rough)), grazing);
  indirect += environment(reflection, rough)*specular*(1.0-0.52*rough);
  float coat = uMaterial[3].x*mix(0.04,1.0,grazing);
  if (coat > 0.0) indirect = indirect*(1.0-coat) + environment(reflection, uMaterial[3].y)*coat;
  indirect += mix(s.diffuse, vec3(1.0), 0.32) * sky * uMaterial[3].z * pow(1.0-nv, 2.0+uMaterial[3].w) * uRig[0].w;
  vec3 side = normalize(-vec3(uFill[0].z, uFill[1].z, uFill[2].z));
  vec3 rear = normalize(-vec3(uRim[0].z, uRim[1].z, uRim[2].z));
  vec3 weights = max(vec3(0.0), vec3(dot(geometric,key), dot(geometric,side), dot(geometric,rear)));
  weights.x *= min(1.0, sunPower);
  float sideLight = panelVisibility(uFill, uFillShadow, geometric, weights.y);
  float rearLight = panelVisibility(uRim, uRimShadow, geometric, weights.z);
  float openSky = (0.22 + dot(weights,vec3(visibility,sideLight,rearLight))) / (0.22 + dot(weights,vec3(1.0)));
  vec3 offset = (vPosition - uFrame[1].xyz) / uFrame[1].w;
  float falloff = clamp(0.96 + 0.52*dot(offset,key), 0.5, 1.45);
  vec3 color = indirect * ao * (0.36 + 0.64*openSky);
  vec3 fill = direct(s, side, uRig[3].rgb*uRig[3].w) * sideLight;
  vec3 rim = direct(s, rear, uRig[4].rgb*uRig[4].w) * rearLight;
  color = (color + (fill+rim)*ao) * uRig[12].w;
  if (sunPower > 0.0) {
    vec3 sunColor = mix(uRig[2].rgb, vec3(1.0, 0.32, 0.085), uRig[12].z);
    color += direct(s, key, sunColor * (uRig[2].w*sunPower)) * (visibility*falloff*(0.65+0.35*ao));
  }
  for (int i=0; i<int(uFrame[3].z); ++i) {
    vec4 source = uBulbs[i*2];
    vec3 ray = vPosition-source.xyz;
    float d = length(ray);
    if (d >= source.w) continue;
    float cutoff = 1.0 - pow(d/source.w, 4.0);
    float power = cutoff*cutoff * lampVisibility(i, ray, source.w) / pow(max(48.0,d), 1.5);
    color += direct(s, -ray/max(0.01,d), uBulbs[i*2+1].rgb*power);
  }
  color += uMaterial[1].rgb*texture(uEmission, chart(uMaterial[7].y)).rgb;
  pixel = vec4(display(color), mix(base.a, 1.0, grazing*uMaterial[3].x));
}
#endif
