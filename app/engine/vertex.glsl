precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec2 uv;
layout(location=3) in vec2 uv1;
layout(location=4) in vec4 color;
uniform mat4 uVP, uWorld;
uniform vec4 uMaterial[8];
out vec4 vUV, vColor;
#ifndef DEPTH_ONLY
out vec3 vPosition, vNormal, vClip;
#endif

void main() {
#ifndef DEPTH_ONLY
  if (uMaterial[5].x == 3.0) {
    vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(p * 2.0 - 1.0, 1.0, 1.0);
    vClip = gl_Position.xyw;
    return;
  }
#endif
  vec4 world = uWorld * vec4(position, 1.0);
  gl_Position = uVP * world;
  gl_PointSize = 1.0;
  float angle = uMaterial[7].z;
  mat2 rotation = mat2(cos(angle), -sin(angle), sin(angle), cos(angle));
  vUV = vec4(rotation * uv, rotation * uv1) * uMaterial[4].xyxy + uMaterial[4].zwzw;
  vColor = uMaterial[5].w > 0.5 ? color : vec4(1.0);
#ifndef DEPTH_ONLY
  vPosition = world.xyz;
  vNormal = transpose(inverse(mat3(uWorld))) * normal;
  vClip = gl_Position.xyw;
#endif
}
