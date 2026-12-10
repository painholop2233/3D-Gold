import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  computeCylindricalDiagnostics,
  computeCylindricalMetrics,
  CylindricalMappingConfig,
  CylindricalMetrics,
  getTransformedCandles,
  HourlySession,
  MinuteCandle,
} from '../math/cylindricalChartMath';
import { createChronometerDialTexture, createContactShadowTexture } from './proceduralTextures';

export type CameraPreset = 'isometric' | 'top' | 'front' | 'seam';
export type ViewMode = 'single' | 'compare';

export interface CylindricalViewportProps {
  sessions: HourlySession[];
  activeSessionId: string;
  config: CylindricalMappingConfig;
  unwrapTarget: number; // 0 = 3D Cylinder, 1 = Flat 2D Chart
  radialVolumeEncoding: boolean;
  showVolumeShell: boolean;
  showAnalysisVector?: boolean;
  viewMode: ViewMode;
  cameraPreset: CameraPreset;
  cameraPresetNonce: number;
  selectedMinute: number | null;
  onSelectMinute: (minute: number | null) => void;
  onHoverMinute: (minute: number | null) => void;
  onSelectSession?: (sessionId: string) => void;
}

interface CandleMeshEntry {
  minute: number;
  candle: MinuteCandle;
  bodyMesh: THREE.Mesh;
  wickMesh: THREE.Mesh;
  baseBodyHeight: number;
  baseBodyY: number;
  baseWickHeight: number;
  baseWickY: number;
  radialDepthScale: number;
}

interface ProjectedPin {
  id: 'start' | 'end' | 'vwap';
  label: string;
  price: number;
  color: string;
  x: number;
  y: number;
  visible: boolean;
}

const _vec3 = new THREE.Vector3();

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  isometric: { pos: [6.4, 5.4, 7.6], target: [0, 2.75, 0] },
  top: { pos: [0.01, 11.4, 0.01], target: [0, 2.6, 0] },
  front: { pos: [0, 3.0, 9.6], target: [0, 2.75, 0] },
  seam: { pos: [-3.2, 4.1, -6.8], target: [0, 2.75, 0] },
};

const COMPARE_CAMERA = { pos: [0, 7.8, 16.5] as [number, number, number], target: [0, 2.5, 0] as [number, number, number] };

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export const CylindricalChartViewport: React.FC<CylindricalViewportProps> = ({
  sessions,
  activeSessionId,
  config,
  unwrapTarget,
  radialVolumeEncoding,
  showVolumeShell,
  showAnalysisVector = true,
  viewMode,
  cameraPreset,
  cameraPresetNonce,
  selectedMinute,
  onSelectMinute,
  onHoverMinute,
  onSelectSession,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglLost, setWebglLost] = useState(false);

  // DOM refs for zero-rerender world-to-screen datum pins
  const startPinRef = useRef<HTMLDivElement | null>(null);
  const endPinRef = useRef<HTMLDivElement | null>(null);
  const vwapPinRef = useRef<HTMLDivElement | null>(null);

  // Mutable state bridge so React UI changes never recreate WebGLRenderer
  const stateRef = useRef({
    sessions,
    activeSessionId,
    config,
    unwrapTarget,
    radialVolumeEncoding,
    showVolumeShell,
    showAnalysisVector,
    viewMode,
    selectedMinute,
    hoveredMinute: null as number | null,
    onSelectMinute,
    onHoverMinute,
    onSelectSession,
  });

  stateRef.current = {
    sessions,
    activeSessionId,
    config,
    unwrapTarget,
    radialVolumeEncoding,
    showVolumeShell,
    showAnalysisVector,
    viewMode,
    selectedMinute,
    hoveredMinute: stateRef.current.hoveredMinute,
    onSelectMinute,
    onHoverMinute,
    onSelectSession,
  };

  const sceneApiRef = useRef<{
    rebuildGeometry: () => void;
    triggerCameraPreset: (preset: CameraPreset, mode: ViewMode) => void;
    requestRender: () => void;
  } | null>(null);

  // Active metrics for crisp pin labels
  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  const activeMetrics: CylindricalMetrics = computeCylindricalMetrics(activeSession, config);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglLost(true);
    };
    const handleContextRestored = () => {
      setWebglLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070a0f);
    scene.fog = new THREE.FogExp2(0x070a0f, 0.022);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      42,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      120,
    );
    camera.position.set(...CAMERA_PRESETS.isometric.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.isometric.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 3.2;
    controls.maxDistance = 28;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.minPolarAngle = 0.08;

    // 3-Point Warm/Cool Studio Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.72);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.1);
    keyLight.position.set(7, 13, 8);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 36;
    keyLight.shadow.camera.left = -12;
    keyLight.shadow.camera.right = 12;
    keyLight.shadow.camera.top = 12;
    keyLight.shadow.camera.bottom = -12;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.95);
    rimLight.position.set(-8, 7, -9);
    scene.add(rimLight);

    // Subtle grounded studio floor grid & contact shadow
    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    const dialTexture = createChronometerDialTexture(maxAnisotropy);
    const contactShadowTex = createContactShadowTexture();

    const floorGrid = new THREE.GridHelper(40, 40, 0x1e293b, 0x111827);
    floorGrid.position.y = -0.01;
    (floorGrid.material as THREE.Material).transparent = true;
    (floorGrid.material as THREE.Material).opacity = 0.5;
    scene.add(floorGrid);

    const shadowPlaneMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.65,
    });
    const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(11, 11), shadowPlaneMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.004;
    scene.add(shadowPlane);

    // Shared materials library
    const plinthBodyMat = new THREE.MeshStandardMaterial({
      color: 0x0f1520,
      metalness: 0.72,
      roughness: 0.34,
    });
    const brassBezelMat = new THREE.MeshStandardMaterial({
      color: 0xd99b26,
      metalness: 0.88,
      roughness: 0.22,
    });
    const dialTopMat = new THREE.MeshStandardMaterial({
      map: dialTexture,
      roughness: 0.42,
      metalness: 0.28,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const spineMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.85,
      roughness: 0.25,
    });
    const startRingMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0x78350f,
      emissiveIntensity: 0.45,
      metalness: 0.65,
      roughness: 0.25,
    });
    const endRingMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0c4a6e,
      emissiveIntensity: 0.45,
      metalness: 0.65,
      roughness: 0.25,
    });
    const boundRingMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.5,
      roughness: 0.5,
      transparent: true,
      opacity: 0.65,
    });
    const vwapRingMat = new THREE.MeshStandardMaterial({
      color: 0xa78bfa,
      emissive: 0x4c1d95,
      emissiveIntensity: 0.35,
      metalness: 0.5,
      roughness: 0.35,
      transparent: true,
      opacity: 0.8,
    });
    const wickMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.7,
      roughness: 0.35,
    });

    const bullMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x064e3b,
      emissiveIntensity: 0.28,
      metalness: 0.25,
      roughness: 0.32,
    });
    const bearMat = new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: 0x881337,
      emissiveIntensity: 0.28,
      metalness: 0.25,
      roughness: 0.32,
    });
    const selectedCandleMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xb45309,
      emissiveIntensity: 0.65,
      metalness: 0.35,
      roughness: 0.2,
    });
    const hoveredCandleMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xca8a04,
      emissiveIntensity: 0.45,
      metalness: 0.3,
      roughness: 0.24,
    });

    // Root container for dynamically built drums
    const chartRoot = new THREE.Group();
    scene.add(chartRoot);

    // Tracking references for smooth per-frame animation & raycasting
    let heroCandleEntries: CandleMeshEntry[] = [];
    let heroVolumeShellGroup: THREE.Group | null = null;
    let heroVolumeShellMat: THREE.MeshPhysicalMaterial | null = null;
    let heroVolumeCapMat: THREE.MeshBasicMaterial | null = null;
    let heroDialGroup: THREE.Group | null = null;
    let heroRingGroup: THREE.Group | null = null;
    let heroAnalysisGroup: THREE.Group | null = null;
    let heroMetrics: CylindricalMetrics | null = null;
    let compareClickMeshes: THREE.Mesh[] = [];
    const disposableGeometries: THREE.BufferGeometry[] = [];
    const disposableMaterials: THREE.Material[] = [];

    let currentUnwrap = stateRef.current.unwrapTarget;
    let currentRadius = 2.0;
    let targetRadius = 2.0;

    // Camera transition state
    const camGoalPos = new THREE.Vector3(...CAMERA_PRESETS.isometric.pos);
    const camGoalTarget = new THREE.Vector3(...CAMERA_PRESETS.isometric.target);
    let camAnimating = false;

    controls.addEventListener('start', () => {
      camAnimating = false;
    });

    function clearChartRoot() {
      while (chartRoot.children.length > 0) {
        chartRoot.remove(chartRoot.children[0]);
      }
      disposableGeometries.forEach((g) => g.dispose());
      disposableGeometries.length = 0;
      disposableMaterials.forEach((m) => m.dispose());
      disposableMaterials.length = 0;
      heroCandleEntries = [];
      compareClickMeshes = [];
      heroVolumeShellGroup = null;
      heroVolumeShellMat = null;
      heroVolumeCapMat = null;
      heroDialGroup = null;
      heroRingGroup = null;
      heroAnalysisGroup = null;
    }

    function createPlinthGroup(plinthRadius: number): THREE.Group {
      const group = new THREE.Group();

      const baseGeo = new THREE.CylinderGeometry(plinthRadius, plinthRadius + 0.18, 0.22, 64);
      disposableGeometries.push(baseGeo);
      const baseMesh = new THREE.Mesh(baseGeo, plinthBodyMat);
      baseMesh.position.y = 0.11;
      baseMesh.receiveShadow = true;
      baseMesh.castShadow = true;
      group.add(baseMesh);

      const bezelGeo = new THREE.TorusGeometry(plinthRadius - 0.02, 0.04, 14, 72);
      disposableGeometries.push(bezelGeo);
      const bezelMesh = new THREE.Mesh(bezelGeo, brassBezelMat);
      bezelMesh.rotation.x = Math.PI / 2;
      bezelMesh.position.y = 0.22;
      group.add(bezelMesh);

      const dialGeo = new THREE.CircleGeometry(plinthRadius - 0.08, 64);
      disposableGeometries.push(dialGeo);
      const dialMesh = new THREE.Mesh(dialGeo, dialTopMat);
      dialMesh.rotation.x = -Math.PI / 2;
      dialMesh.position.y = 0.232;
      dialMesh.receiveShadow = true;
      group.add(dialMesh);

      // Minute 00 index pin at back (-Z)
      const notchGeo = new THREE.BoxGeometry(0.08, 0.06, 0.26);
      disposableGeometries.push(notchGeo);
      const notchMesh = new THREE.Mesh(notchGeo, startRingMat);
      notchMesh.position.set(0, 0.26, -(plinthRadius - 0.18));
      group.add(notchMesh);

      return group;
    }

    function buildSingleHourHero() {
      const s = stateRef.current;
      const session = s.sessions.find((item) => item.id === s.activeSessionId) ?? s.sessions[0];
      const metrics = computeCylindricalMetrics(session, s.config);
      const { candles } = getTransformedCandles(session, s.config.volumeMultiplier, s.config.spreadMultiplier);
      heroMetrics = metrics;
      targetRadius = metrics.radius;
      if (currentRadius < 0.2) currentRadius = metrics.radius;

      // 1. Chronometer Plinth
      const plinthRadius = Math.max(3.95, metrics.radius + 0.65);
      heroDialGroup = createPlinthGroup(plinthRadius);
      chartRoot.add(heroDialGroup);

      // 2. Central Price Spine & Start/End Coordinate Rings
      heroRingGroup = new THREE.Group();
      const spineHeight = s.config.envelopeWorldHeight + 0.85;
      const spineGeo = new THREE.CylinderGeometry(0.045, 0.045, spineHeight, 20);
      disposableGeometries.push(spineGeo);
      const spineMesh = new THREE.Mesh(spineGeo, spineMat);
      spineMesh.position.y = s.config.baseY + s.config.envelopeWorldHeight / 2;
      heroRingGroup.add(spineMesh);

      // Start Price Ring (yStart)
      const ringRadius = metrics.radius + 0.1;
      const startRingGeo = new THREE.TorusGeometry(ringRadius, 0.024, 12, 72);
      disposableGeometries.push(startRingGeo);
      const startRing = new THREE.Mesh(startRingGeo, startRingMat);
      startRing.rotation.x = Math.PI / 2;
      startRing.position.y = metrics.yStart;
      heroRingGroup.add(startRing);

      // End Price Ring (yEnd)
      const endRingGeo = new THREE.TorusGeometry(ringRadius, 0.024, 12, 72);
      disposableGeometries.push(endRingGeo);
      const endRing = new THREE.Mesh(endRingGeo, endRingMat);
      endRing.rotation.x = Math.PI / 2;
      endRing.position.y = metrics.yEnd;
      heroRingGroup.add(endRing);

      // VWAP Ring
      const vwapRingGeo = new THREE.TorusGeometry(metrics.radius + 0.04, 0.012, 10, 72);
      disposableGeometries.push(vwapRingGeo);
      const vwapRing = new THREE.Mesh(vwapRingGeo, vwapRingMat);
      vwapRing.rotation.x = Math.PI / 2;
      vwapRing.position.y = metrics.yVwap;
      heroRingGroup.add(vwapRing);

      // Min / Max Envelope Rings
      const minRingGeo = new THREE.TorusGeometry(metrics.radius + 0.03, 0.01, 8, 72);
      disposableGeometries.push(minRingGeo);
      const minRing = new THREE.Mesh(minRingGeo, boundRingMat);
      minRing.rotation.x = Math.PI / 2;
      minRing.position.y = metrics.yMin;
      heroRingGroup.add(minRing);

      const maxRing = new THREE.Mesh(minRingGeo, boundRingMat);
      maxRing.rotation.x = Math.PI / 2;
      maxRing.position.y = metrics.yMax;
      heroRingGroup.add(maxRing);

      chartRoot.add(heroRingGroup);

      // 3. Translucent Calibrated Volume Cylinder Shell (V = pi * R^2 * H)
      heroVolumeShellGroup = new THREE.Group();
      const shellColor = metrics.isBullishHour ? 0x10b981 : 0xf43f5e;
      heroVolumeShellMat = new THREE.MeshPhysicalMaterial({
        color: shellColor,
        emissive: shellColor,
        emissiveIntensity: 0.08,
        metalness: 0.05,
        roughness: 0.14,
        transmission: isSoftwareGl ? 0 : 0.42,
        thickness: 0.3,
        ior: 1.38,
        transparent: true,
        opacity: isSoftwareGl ? 0.16 : 0.24,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      disposableMaterials.push(heroVolumeShellMat);

      const shellWallGeo = new THREE.CylinderGeometry(
        metrics.radius,
        metrics.radius,
        metrics.drumHeight,
        72,
        1,
        true,
      );
      disposableGeometries.push(shellWallGeo);
      const shellWall = new THREE.Mesh(shellWallGeo, heroVolumeShellMat);
      shellWall.position.y = metrics.yDrumBottom + metrics.drumHeight / 2;
      shellWall.renderOrder = 4;
      heroVolumeShellGroup.add(shellWall);

      heroVolumeCapMat = new THREE.MeshBasicMaterial({
        color: shellColor,
        transparent: true,
        opacity: 0.08,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      disposableMaterials.push(heroVolumeCapMat);

      const capGeo = new THREE.CircleGeometry(metrics.radius, 72);
      disposableGeometries.push(capGeo);

      const bottomCap = new THREE.Mesh(capGeo, heroVolumeCapMat);
      bottomCap.rotation.x = -Math.PI / 2;
      bottomCap.position.y = metrics.yDrumBottom;
      bottomCap.renderOrder = 3;
      heroVolumeShellGroup.add(bottomCap);

      const topCap = new THREE.Mesh(capGeo, heroVolumeCapMat);
      topCap.rotation.x = -Math.PI / 2;
      topCap.position.y = metrics.yDrumTop;
      topCap.renderOrder = 3;
      heroVolumeShellGroup.add(topCap);

      heroVolumeShellGroup.visible = s.showVolumeShell;
      chartRoot.add(heroVolumeShellGroup);

      // 4. 60 Minute Candles (Unit BoxGeometry scaled cleanly per candle for crisp shadows & raycasting)
      const unitBodyGeo = new THREE.BoxGeometry(1, 1, 1);
      const unitWickGeo = new THREE.BoxGeometry(1, 1, 1);
      disposableGeometries.push(unitBodyGeo, unitWickGeo);

      const avgVol = metrics.effectiveTotalVolume / Math.max(1, candles.length);

      candles.forEach((candle, idx) => {
        const yOpen = metrics.priceToY(candle.open);
        const yClose = metrics.priceToY(candle.close);
        const yHigh = metrics.priceToY(candle.high);
        const yLow = metrics.priceToY(candle.low);

        const bodyBottom = Math.min(yOpen, yClose);
        const bodyTop = Math.max(yOpen, yClose);
        const bodyHeight = Math.max(0.035, bodyTop - bodyBottom);
        const bodyCenterY = bodyBottom + bodyHeight / 2;

        const wickHeight = Math.max(0.04, yHigh - yLow);
        const wickCenterY = yLow + wickHeight / 2;

        const volRatio = candle.volume / Math.max(1, avgVol);
        const radialDepthScale = THREE.MathUtils.clamp(0.65 + 0.55 * volRatio, 0.55, 1.85);

        const bodyMesh = new THREE.Mesh(unitBodyGeo, candle.isBullish ? bullMat : bearMat);
        bodyMesh.castShadow = !isSoftwareGl;
        bodyMesh.receiveShadow = true;
        bodyMesh.layers.enable(1); // Raycast layer 1
        bodyMesh.userData = { minute: candle.minute };

        const wickMesh = new THREE.Mesh(unitWickGeo, wickMat);
        wickMesh.layers.enable(1);
        wickMesh.userData = { minute: candle.minute };

        chartRoot.add(bodyMesh);
        chartRoot.add(wickMesh);

        heroCandleEntries.push({
          minute: idx,
          candle,
          bodyMesh,
          wickMesh,
          baseBodyHeight: bodyHeight,
          baseBodyY: bodyCenterY,
          baseWickHeight: wickHeight,
          baseWickY: wickCenterY,
          radialDepthScale,
        });
      });

      // 5. 3D Volume-Weighted Centroid & Start-to-End Pitch Chord (Next-Day Signal Geometry)
      if (s.showAnalysisVector && candles.length > 1) {
        const diag = computeCylindricalDiagnostics(
          session,
          metrics,
          s.config.volumeMultiplier,
          s.config.spreadMultiplier,
        );
        heroAnalysisGroup = new THREE.Group();

        const centroidMat = new THREE.MeshStandardMaterial({
          color: 0xc4b5fd,
          emissive: 0x7c3aed,
          emissiveIntensity: 0.75,
          metalness: 0.35,
          roughness: 0.2,
        });
        disposableMaterials.push(centroidMat);

        const centroidGeo = new THREE.SphereGeometry(0.115, 24, 24);
        disposableGeometries.push(centroidGeo);
        const centroidNode = new THREE.Mesh(centroidGeo, centroidMat);
        centroidNode.position.set(diag.centroidX, diag.centroidY, diag.centroidZ);
        heroAnalysisGroup.add(centroidNode);

        // Halo ring around centroid
        const centroidHaloGeo = new THREE.TorusGeometry(0.19, 0.014, 10, 36);
        disposableGeometries.push(centroidHaloGeo);
        const centroidHalo = new THREE.Mesh(centroidHaloGeo, vwapRingMat);
        centroidHalo.rotation.x = Math.PI / 2;
        centroidHalo.position.set(diag.centroidX, diag.centroidY, diag.centroidZ);
        heroAnalysisGroup.add(centroidHalo);

        // Radial balance spoke from central spine (0, centroidY, 0) to 3D volume centroid
        const radialSpokeGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, diag.centroidY, 0),
          new THREE.Vector3(diag.centroidX, diag.centroidY, diag.centroidZ),
          new THREE.Vector3(diag.centroidX, metrics.yEnd, diag.centroidZ),
        ]);
        disposableGeometries.push(radialSpokeGeo);
        const radialSpokeMat = new THREE.LineBasicMaterial({
          color: 0xa78bfa,
          transparent: true,
          opacity: 0.85,
        });
        disposableMaterials.push(radialSpokeMat);
        heroAnalysisGroup.add(new THREE.Line(radialSpokeGeo, radialSpokeMat));

        // 3D Start -> Centroid -> End Pitch Vector
        const count = candles.length;
        const phiStart = ((0 - (count - 1) / 2) / count) * Math.PI * 2;
        const phiEnd = (((count - 1) - (count - 1) / 2) / count) * Math.PI * 2;
        const pStart = new THREE.Vector3(
          metrics.radius * Math.sin(phiStart),
          metrics.yStart,
          metrics.radius * Math.cos(phiStart),
        );
        const pMid = new THREE.Vector3(diag.centroidX, diag.centroidY, diag.centroidZ);
        const pEnd = new THREE.Vector3(
          metrics.radius * Math.sin(phiEnd),
          metrics.yEnd,
          metrics.radius * Math.cos(phiEnd),
        );
        const curve = new THREE.CatmullRomCurve3([pStart, pMid, pEnd]);
        const tubeGeo = new THREE.TubeGeometry(curve, 36, 0.022, 8, false);
        disposableGeometries.push(tubeGeo);
        const tubeMat = new THREE.MeshStandardMaterial({
          color: metrics.isBullishHour ? 0x34d399 : 0xfb7185,
          emissive: metrics.isBullishHour ? 0x065f46 : 0x9f1239,
          emissiveIntensity: 0.55,
          metalness: 0.45,
          roughness: 0.25,
        });
        disposableMaterials.push(tubeMat);
        heroAnalysisGroup.add(new THREE.Mesh(tubeGeo, tubeMat));

        chartRoot.add(heroAnalysisGroup);
      }

      shadowPlane.visible = true;
      shadowPlane.scale.setScalar(1);
      shadowPlane.position.set(0, 0.004, 0);
    }

    function buildMultiHourComparison() {
      const s = stateRef.current;
      const unitBodyGeo = new THREE.BoxGeometry(1, 1, 1);
      const unitWickGeo = new THREE.BoxGeometry(1, 1, 1);
      disposableGeometries.push(unitBodyGeo, unitWickGeo);

      const spacing = 6.8;
      const startX = -((s.sessions.length - 1) * spacing) / 2;

      s.sessions.forEach((session, idx) => {
        const drumGroup = new THREE.Group();
        drumGroup.position.x = startX + idx * spacing;

        const metrics = computeCylindricalMetrics(session, s.config);
        const { candles } = getTransformedCandles(session, s.config.volumeMultiplier, s.config.spreadMultiplier);
        const isActive = session.id === s.activeSessionId;

        const plinth = createPlinthGroup(Math.max(2.6, metrics.radius + 0.45));
        drumGroup.add(plinth);

        // Selection ring highlight for active session
        if (isActive) {
          const activeHaloGeo = new THREE.RingGeometry(metrics.radius + 0.48, metrics.radius + 0.58, 64);
          disposableGeometries.push(activeHaloGeo);
          const activeHaloMat = new THREE.MeshBasicMaterial({
            color: 0xf59e0b,
            side: THREE.DoubleSide,
          });
          disposableMaterials.push(activeHaloMat);
          const halo = new THREE.Mesh(activeHaloGeo, activeHaloMat);
          halo.rotation.x = -Math.PI / 2;
          halo.position.y = 0.24;
          drumGroup.add(halo);
        }

        // Start & End price rings
        const ringGeo = new THREE.TorusGeometry(metrics.radius + 0.08, 0.022, 10, 56);
        disposableGeometries.push(ringGeo);
        const startRing = new THREE.Mesh(ringGeo, startRingMat);
        startRing.rotation.x = Math.PI / 2;
        startRing.position.y = metrics.yStart;
        drumGroup.add(startRing);

        const endRing = new THREE.Mesh(ringGeo, endRingMat);
        endRing.rotation.x = Math.PI / 2;
        endRing.position.y = metrics.yEnd;
        drumGroup.add(endRing);

        // Translucent Volume Cylinder Shell
        const shellColor = metrics.isBullishHour ? 0x10b981 : 0xf43f5e;
        const shellMat = new THREE.MeshPhysicalMaterial({
          color: shellColor,
          emissive: shellColor,
          emissiveIntensity: isActive ? 0.14 : 0.06,
          roughness: 0.18,
          metalness: 0.05,
          transparent: true,
          opacity: isSoftwareGl ? 0.18 : 0.24,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        disposableMaterials.push(shellMat);

        const shellGeo = new THREE.CylinderGeometry(
          metrics.radius,
          metrics.radius,
          metrics.drumHeight,
          56,
          1,
          false,
        );
        disposableGeometries.push(shellGeo);
        const shellMesh = new THREE.Mesh(shellGeo, shellMat);
        shellMesh.position.y = metrics.yDrumBottom + metrics.drumHeight / 2;
        shellMesh.renderOrder = 3;
        shellMesh.layers.enable(1);
        shellMesh.userData = { sessionId: session.id };
        compareClickMeshes.push(shellMesh);
        drumGroup.add(shellMesh);

        // Intraday candles wrapped around this session's radius
        const slotCount = Math.max(1, candles.length);
        const avgVol = metrics.effectiveTotalVolume / slotCount;
        const tangWidth = Math.max(0.04, Math.min(0.28, (2 * Math.PI * metrics.radius) / (slotCount * 1.25)));

        candles.forEach((candle, cIdx) => {
          const phi = ((cIdx - (slotCount - 1) / 2) / slotCount) * Math.PI * 2;
          const x = metrics.radius * Math.sin(phi);
          const z = metrics.radius * Math.cos(phi);

          const yOpen = metrics.priceToY(candle.open);
          const yClose = metrics.priceToY(candle.close);
          const yHigh = metrics.priceToY(candle.high);
          const yLow = metrics.priceToY(candle.low);
          const bodyBottom = Math.min(yOpen, yClose);
          const bodyTop = Math.max(yOpen, yClose);
          const bodyHeight = Math.max(0.035, bodyTop - bodyBottom);
          const wickHeight = Math.max(0.04, yHigh - yLow);

          const depthScale = s.radialVolumeEncoding
            ? THREE.MathUtils.clamp(0.65 + 0.55 * (candle.volume / Math.max(1, avgVol)), 0.55, 1.85)
            : 1;

          const bodyMesh = new THREE.Mesh(unitBodyGeo, candle.isBullish ? bullMat : bearMat);
          bodyMesh.position.set(x, bodyBottom + bodyHeight / 2, z);
          bodyMesh.rotation.y = phi;
          bodyMesh.scale.set(tangWidth, bodyHeight, 0.14 * depthScale);
          bodyMesh.layers.enable(1);
          bodyMesh.userData = { sessionId: session.id };
          drumGroup.add(bodyMesh);

          const wickMesh = new THREE.Mesh(unitWickGeo, wickMat);
          wickMesh.position.set(x, yLow + wickHeight / 2, z);
          wickMesh.rotation.y = phi;
          wickMesh.scale.set(0.022, wickHeight, 0.022);
          drumGroup.add(wickMesh);
        });

        chartRoot.add(drumGroup);
      });

      shadowPlane.visible = false;
    }

    function rebuildGeometry() {
      clearChartRoot();
      if (stateRef.current.viewMode === 'single') {
        buildSingleHourHero();
      } else {
        buildMultiHourComparison();
      }
      requestRender();
    }

    function updateHeroMorphTransforms(unwrap: number, radius: number) {
      if (stateRef.current.viewMode !== 'single' || !heroMetrics) return;
      const s = stateRef.current;
      const kappa = Math.max(0.0005, 1 - unwrap);
      const slotCount = Math.max(1, heroCandleEntries.length);
      const tangWidth = Math.max(0.04, Math.min(0.28, (2 * Math.PI * radius) / (slotCount * 1.25)));

      // Scale volume shell visibility cleanly as cylinder unwraps into 2D chart
      if (heroVolumeShellGroup && heroVolumeShellMat && heroVolumeCapMat) {
        const shellAlpha = Math.max(0, 1 - unwrap * 1.45);
        heroVolumeShellGroup.visible = s.showVolumeShell && shellAlpha > 0.01;
        heroVolumeShellMat.opacity = (isSoftwareGl ? 0.16 : 0.24) * shellAlpha;
        heroVolumeCapMat.opacity = 0.09 * shellAlpha;
      }
      if (heroDialGroup) {
        heroDialGroup.scale.setScalar(THREE.MathUtils.lerp(1, 0.001, Math.min(1, unwrap * 1.6)));
        heroDialGroup.visible = unwrap < 0.72;
      }
      if (heroRingGroup) {
        heroRingGroup.visible = unwrap < 0.85;
      }
      if (heroAnalysisGroup) {
        heroAnalysisGroup.visible = s.showAnalysisVector && unwrap < 0.65;
      }

      heroCandleEntries.forEach((entry, idx) => {
        const phi = ((idx - (slotCount - 1) / 2) / slotCount) * Math.PI * 2;
        const rEff = radius / kappa;
        const phiEff = phi * kappa;

        const x = rEff * Math.sin(phiEff);
        const z = rEff * Math.cos(phiEff) - (rEff - radius * (1 - unwrap));

        const depthScale = s.radialVolumeEncoding ? entry.radialDepthScale : 1;

        entry.bodyMesh.position.set(x, entry.baseBodyY, z);
        entry.bodyMesh.rotation.y = phiEff;
        entry.bodyMesh.scale.set(tangWidth, entry.baseBodyHeight, 0.14 * depthScale);

        entry.wickMesh.position.set(x, entry.baseWickY, z);
        entry.wickMesh.rotation.y = phiEff;
        entry.wickMesh.scale.set(0.024, entry.baseWickHeight, 0.024);

        const isSelected = s.selectedMinute === entry.minute;
        const isHovered = s.hoveredMinute === entry.minute;
        entry.bodyMesh.material = isSelected
          ? selectedCandleMat
          : isHovered
            ? hoveredCandleMat
            : entry.candle.isBullish
              ? bullMat
              : bearMat;
      });
    }

    function updateDatumPins() {
      if (!container) return;
      const s = stateRef.current;
      const pins: Array<{ el: HTMLDivElement | null; worldY: number; show: boolean }> = [
        {
          el: startPinRef.current,
          worldY: heroMetrics ? heroMetrics.yStart : 0,
          show: s.viewMode === 'single' && !!heroMetrics && currentUnwrap < 0.85,
        },
        {
          el: endPinRef.current,
          worldY: heroMetrics ? heroMetrics.yEnd : 0,
          show: s.viewMode === 'single' && !!heroMetrics && currentUnwrap < 0.85,
        },
        {
          el: vwapPinRef.current,
          worldY: heroMetrics ? heroMetrics.yVwap : 0,
          show: s.viewMode === 'single' && !!heroMetrics && currentUnwrap < 0.85,
        },
      ];

      const width = container.clientWidth;
      const height = container.clientHeight;
      const rOffset = (heroMetrics?.radius ?? 2) + 0.15;

      pins.forEach((pin, idx) => {
        if (!pin.el) return;
        if (!pin.show) {
          pin.el.style.opacity = '0';
          pin.el.style.pointerEvents = 'none';
          return;
        }
        // Place start pin on left rim, end pin on right rim, vwap front-right so labels never collide
        const xOffset = idx === 0 ? -rOffset : idx === 1 ? rOffset : rOffset * 0.72;
        const zOffset = idx === 2 ? rOffset * 0.72 : 0;
        _vec3.set(xOffset, pin.worldY, zOffset).project(camera);

        if (_vec3.z > 1 || _vec3.z < -1) {
          pin.el.style.opacity = '0';
          return;
        }
        const sx = ((_vec3.x + 1) / 2) * width;
        const sy = ((-_vec3.y + 1) / 2) * height;
        pin.el.style.opacity = '1';
        pin.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
      });
    }

    function triggerCameraPreset(preset: CameraPreset, mode: ViewMode) {
      if (mode === 'compare') {
        camGoalPos.set(...COMPARE_CAMERA.pos);
        camGoalTarget.set(...COMPARE_CAMERA.target);
      } else {
        const p = CAMERA_PRESETS[preset];
        camGoalPos.set(...p.pos);
        camGoalTarget.set(...p.target);
      }
      camAnimating = true;
      requestRender();
    }

    // Raycasting for minute candle selection & hover
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointerNdc = new THREE.Vector2();
    let lastRaycastTime = 0;

    function updatePointerNdc(e: PointerEvent) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    }

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastRaycastTime < 40) return;
      lastRaycastTime = now;

      updatePointerNdc(e);
      raycaster.setFromCamera(pointerNdc, camera);

      if (stateRef.current.viewMode === 'single') {
        const targets = heroCandleEntries.map((entry) => entry.bodyMesh);
        const hits = raycaster.intersectObjects(targets, false);
        const hitMinute = hits.length > 0 ? (hits[0].object.userData.minute as number) : null;
        if (hitMinute !== stateRef.current.hoveredMinute) {
          stateRef.current.hoveredMinute = hitMinute;
          renderer.domElement.style.cursor = hitMinute !== null ? 'pointer' : 'grab';
          stateRef.current.onHoverMinute(hitMinute);
          requestRender();
        }
      } else {
        const hits = raycaster.intersectObjects(compareClickMeshes, false);
        renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
      }
    };

    let pointerDownPos = { x: 0, y: 0 };
    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      const dx = e.clientX - pointerDownPos.x;
      const dy = e.clientY - pointerDownPos.y;
      if (Math.hypot(dx, dy) > 6) return; // Dragged camera, not a click

      updatePointerNdc(e);
      raycaster.setFromCamera(pointerNdc, camera);

      if (stateRef.current.viewMode === 'single') {
        const targets = heroCandleEntries.map((entry) => entry.bodyMesh);
        const hits = raycaster.intersectObjects(targets, false);
        if (hits.length > 0) {
          const m = hits[0].object.userData.minute as number;
          stateRef.current.onSelectMinute(stateRef.current.selectedMinute === m ? null : m);
        } else {
          stateRef.current.onSelectMinute(null);
        }
        requestRender();
      } else {
        const hits = raycaster.intersectObjects(compareClickMeshes, false);
        if (hits.length > 0 && stateRef.current.onSelectSession) {
          const sid = hits[0].object.userData.sessionId as string;
          stateRef.current.onSelectSession(sid);
        }
      }
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // On-demand + paced transition rendering loop
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTickMs = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        renderDirty = false;
        const now = performance.now();
        const delta = Math.min(0.05, (now - lastTickMs) / 1000);
        lastTickMs = now;

        const targetUnwrap = stateRef.current.unwrapTarget;
        const unwrapDiff = Math.abs(currentUnwrap - targetUnwrap);
        if (unwrapDiff > 0.0008) {
          currentUnwrap = THREE.MathUtils.damp(currentUnwrap, targetUnwrap, 8, delta);
          renderDirty = true;
        } else {
          currentUnwrap = targetUnwrap;
        }

        const radiusDiff = Math.abs(currentRadius - targetRadius);
        if (radiusDiff > 0.001) {
          currentRadius = THREE.MathUtils.damp(currentRadius, targetRadius, 8, delta);
          renderDirty = true;
        } else {
          currentRadius = targetRadius;
        }

        if (camAnimating) {
          const lambda = 7;
          camera.position.x = THREE.MathUtils.damp(camera.position.x, camGoalPos.x, lambda, delta);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, camGoalPos.y, lambda, delta);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, camGoalPos.z, lambda, delta);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, camGoalTarget.x, lambda, delta);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, camGoalTarget.y, lambda, delta);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, camGoalTarget.z, lambda, delta);

          if (
            camera.position.distanceTo(camGoalPos) < 0.03 &&
            controls.target.distanceTo(camGoalTarget) < 0.03
          ) {
            camera.position.copy(camGoalPos);
            controls.target.copy(camGoalTarget);
            camAnimating = false;
          } else {
            renderDirty = true;
          }
        }

        const dampingActive = controls.update();
        if (dampingActive) renderDirty = true;

        updateHeroMorphTransforms(currentUnwrap, currentRadius);
        updateDatumPins();

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    controls.addEventListener('change', requestRender);

    const handleResize = () => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    window.addEventListener('resize', handleResize);

    // Initial scene build + pre-warm shaders
    rebuildGeometry();
    updateHeroMorphTransforms(currentUnwrap, currentRadius);
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    sceneApiRef.current = {
      rebuildGeometry,
      triggerCameraPreset,
      requestRender,
    };

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      clearChartRoot();
      dialTexture.dispose();
      contactShadowTex.dispose();
      envTexture.dispose();
      shadowPlane.geometry.dispose();
      shadowPlaneMat.dispose();
      plinthBodyMat.dispose();
      brassBezelMat.dispose();
      dialTopMat.dispose();
      spineMat.dispose();
      startRingMat.dispose();
      endRingMat.dispose();
      boundRingMat.dispose();
      vwapRingMat.dispose();
      wickMat.dispose();
      bullMat.dispose();
      bearMat.dispose();
      selectedCandleMat.dispose();
      hoveredCandleMat.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneApiRef.current = null;
    };
  }, []);

  // Rebuild 3D geometry cleanly when session data, volume/spread sliders, height basis, or view mode change
  useEffect(() => {
    sceneApiRef.current?.rebuildGeometry();
  }, [sessions, activeSessionId, config, radialVolumeEncoding, showVolumeShell, showAnalysisVector, viewMode]);

  // Smoothly animate unwrap slider or candle selection highlight
  useEffect(() => {
    sceneApiRef.current?.requestRender();
  }, [unwrapTarget, selectedMinute]);

  // Trigger smooth camera preset transitions
  useEffect(() => {
    sceneApiRef.current?.triggerCameraPreset(cameraPreset, viewMode);
  }, [cameraPreset, cameraPresetNonce, viewMode]);

  const pins: ProjectedPin[] = [
    {
      id: 'start',
      label: 'Start (00m)',
      price: activeMetrics.startPrice,
      color: '#fbbf24',
      x: 0,
      y: 0,
      visible: true,
    },
    {
      id: 'end',
      label: 'End (59m)',
      price: activeMetrics.endPrice,
      color: '#38bdf8',
      x: 0,
      y: 0,
      visible: true,
    },
    {
      id: 'vwap',
      label: 'VWAP',
      price: activeMetrics.vwap,
      color: '#c4b5fd',
      x: 0,
      y: 0,
      visible: true,
    },
  ];

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#070a0f]">
      {/* Dedicated WebGL Mount Container */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Semantic Projected Price Datum Callouts (Zero Blur, Crisp Typography) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
        {pins.map((pin) => {
          const refObj =
            pin.id === 'start' ? startPinRef : pin.id === 'end' ? endPinRef : vwapPinRef;
          return (
            <div
              key={pin.id}
              ref={refObj}
              style={{ opacity: 0 }}
              className="absolute top-0 left-0 transition-opacity duration-150 will-change-transform"
            >
              <div
                className="flex items-center gap-2 px-2.5 py-1 rounded bg-[#0c111a]/92 border text-[11px] leading-none shadow-lg"
                style={{ borderColor: `${pin.color}55` }}
              >
                <span
                  className="inline-block w-2 h-2 rounded-xs shrink-0"
                  style={{ backgroundColor: pin.color }}
                />
                <span className="text-slate-300 font-medium whitespace-nowrap">{pin.label}</span>
                <span className="font-mono-tabular font-semibold text-white whitespace-nowrap">
                  ${pin.price.toFixed(2)}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Graceful WebGL Context Loss Fallback */}
      {webglLost && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#070a0f]/95 p-6">
          <div className="max-w-md rounded-xl border border-slate-800 bg-[#0d121b] p-6 text-center">
            <h2 className="font-display text-lg font-semibold text-slate-100">
              3D Viewport Paused
            </h2>
            <p className="mt-2 text-sm text-slate-400">
              The graphics context was interrupted by the browser. Reload the page or restore hardware acceleration to resume rendering.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
