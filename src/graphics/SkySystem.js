import * as THREE from "three";

const SKY_VERTEX = `
  varying vec3 vDirection;
  void main() {
    vDirection = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT = `
  uniform float uDaylight;
  uniform float uTime;
  uniform float uCloud;
  varying vec3 vDirection;
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  void main() {
    float height = clamp(vDirection.y * 0.5 + 0.5, 0.0, 1.0);
    float horizon = pow(1.0 - abs(vDirection.y), 3.0);
    vec3 dayZenith = vec3(0.20, 0.48, 0.76);
    vec3 dayHorizon = vec3(0.74, 0.84, 0.91);
    vec3 nightZenith = vec3(0.012, 0.025, 0.075);
    vec3 nightHorizon = vec3(0.055, 0.085, 0.15);
    vec3 dayColor = mix(dayHorizon, dayZenith, smoothstep(0.05, 0.82, height));
    vec3 nightColor = mix(nightHorizon, nightZenith, smoothstep(0.0, 0.8, height));
    float twilight = 1.0 - smoothstep(0.08, 0.42, uDaylight);
    vec3 color = mix(nightColor, dayColor, smoothstep(0.08, 0.35, uDaylight));
    color += vec3(0.95, 0.38, 0.17) * horizon * twilight * 0.36;
    vec2 cloudUv = vec2(atan(vDirection.z, vDirection.x) * 1.5, vDirection.y * 6.0);
    float cloudNoise = noise(cloudUv + vec2(uTime * 0.008, 0.0));
    float cloudMask = smoothstep(0.55 - uCloud * 0.38, 0.82, cloudNoise) * uCloud;
    color = mix(color, vec3(0.76, 0.82, 0.86), cloudMask * 0.58 * uDaylight);
    float starField = step(0.9972, hash(floor(vDirection.xz * 850.0)));
    color += vec3(0.72, 0.82, 1.0) * starField * (1.0 - smoothstep(0.04, 0.34, uDaylight));
    gl_FragColor = vec4(color, 1.0);
  }
`;

export class SkySystem {
  constructor(scene) {
    this.scene = scene;
    this.time = 0;
    this.sunDirection = new THREE.Vector3();
    this.material = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uDaylight: { value: 1 },
        uTime: { value: 0 },
        uCloud: { value: 0.1 },
      },
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(220, 32, 20), this.material);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -100;
    scene.add(this.dome);
    this.sunDisk = new THREE.Mesh(
      new THREE.SphereGeometry(3.2, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xffe4a4, toneMapped: false }),
    );
    this.moonDisk = new THREE.Mesh(
      new THREE.SphereGeometry(2.1, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xc8d9ff, toneMapped: false }),
    );
    scene.add(this.sunDisk, this.moonDisk);
  }

  update(camera, seconds, daylight, cloudCoverage, dayPhase) {
    this.time += seconds;
    this.dome.position.copy(camera.position);
    const angle = dayPhase * Math.PI * 2 - Math.PI / 2;
    this.sunDirection.set(Math.cos(angle), Math.sin(angle), 0.18).normalize();
    this.sunDisk.position.copy(camera.position).addScaledVector(this.sunDirection, 175);
    this.moonDisk.position.copy(camera.position).addScaledVector(this.sunDirection, -170);
    this.sunDisk.visible = daylight > 0.12;
    this.moonDisk.visible = daylight < 0.38;
    this.material.uniforms.uTime.value = this.time;
    this.material.uniforms.uDaylight.value = daylight;
    this.material.uniforms.uCloud.value = cloudCoverage;
  }

  dispose() {
    this.scene.remove(this.dome);
    this.dome.geometry.dispose();
    this.material.dispose();
    this.scene.remove(this.sunDisk, this.moonDisk);
    this.sunDisk.geometry.dispose();
    this.sunDisk.material.dispose();
    this.moonDisk.geometry.dispose();
    this.moonDisk.material.dispose();
  }
}
