import * as THREE from 'three';

/**
 * Generates a high-resolution 60-minute chronometer dial texture
 * mapped onto the base plinth under the 3D candle cylinder.
 */
export function createChronometerDialTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const cx = size / 2;
    const cy = size / 2;

    // Deep brushed slate radial base
    const bgGrad = ctx.createRadialGradient(cx, cy, 40, cx, cy, size * 0.5);
    bgGrad.addColorStop(0, '#121824');
    bgGrad.addColorStop(0.62, '#0c111a');
    bgGrad.addColorStop(1, '#080b11');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, size, size);

    // Subtle concentric calibration circles
    const rings = [0.22, 0.34, 0.43, 0.465];
    rings.forEach((ratio, idx) => {
      ctx.beginPath();
      ctx.arc(cx, cy, size * ratio, 0, Math.PI * 2);
      ctx.strokeStyle = idx === 3 ? 'rgba(245, 158, 11, 0.32)' : 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = idx === 3 ? 2 : 1.25;
      ctx.stroke();
    });

    // 60-minute tick marks and 5-minute numerals (aligned with 3D cylindrical unwrap: 00m back, 15m left, 30m front, 45m right)
    for (let m = 0; m < 60; m++) {
      const angle = -Math.PI / 2 - (m / 60) * Math.PI * 2;
      const isMajor = m % 5 === 0;
      const isZero = m === 0;

      const rOuter = size * 0.458;
      const rInner = size * (isMajor ? 0.415 : 0.436);

      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * rInner, cy + Math.sin(angle) * rInner);
      ctx.lineTo(cx + Math.cos(angle) * rOuter, cy + Math.sin(angle) * rOuter);
      ctx.strokeStyle = isZero
        ? '#f59e0b'
        : isMajor
          ? 'rgba(226, 232, 240, 0.72)'
          : 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = isZero ? 4 : isMajor ? 2.5 : 1.25;
      ctx.stroke();

      if (isMajor) {
        const labelRadius = size * 0.376;
        const lx = cx + Math.cos(angle) * labelRadius;
        const ly = cy + Math.sin(angle) * labelRadius;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(angle - Math.PI / 2);
        ctx.fillStyle = isZero ? '#fbbf24' : 'rgba(203, 213, 225, 0.76)';
        ctx.font = '600 22px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${String(m).padStart(2, '0')}m`, 0, 0);
        ctx.restore();
      }
    }

    // Cardinal crosshairs
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - size * 0.32, cy);
    ctx.lineTo(cx + size * 0.32, cy);
    ctx.moveTo(cx, cy - size * 0.32);
    ctx.lineTo(cx, cy + size * 0.32);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.max(1, maxAnisotropy);
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates a soft radial contact shadow texture for grounding the 3D cylinder assembly.
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
    grad.addColorStop(0.5, 'rgba(0, 0, 0, 0.32)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}
