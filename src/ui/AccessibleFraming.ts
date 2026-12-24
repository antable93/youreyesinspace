import { Mesh, Object3D, Quaternion, Vector3 } from 'three';

/** Ease a change in framing without a one-frame jump at arrival. */
export function smoothAccessibleFrame(current: number, target: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-5 * Math.max(0, dt)));
}

/** Fit a bounding sphere inside the unobstructed part of the viewport. */
export function accessibleFrame(width: number, height: number, top: number, bottom: number, fovRad: number): {
  offsetY: number;
  distancePerRadius: number;
  tanX: number;
  tanY: number;
} {
  const safeTop = Math.max(0, Math.min(top, height - 1));
  const safeBottom = Math.max(safeTop + 1, Math.min(bottom, height));
  const radiusPx = Math.max(1, Math.min(width, safeBottom - safeTop) * 0.46);
  const focalPx = height / (2 * Math.tan(fovRad / 2));
  return {
    offsetY: height / 2 - (safeTop + safeBottom) / 2,
    distancePerRadius: 1 / Math.sin(Math.atan(radiusPx / focalPx)),
    tanX: width * 0.46 / focalPx,
    tanY: (safeBottom - safeTop) * 0.46 / focalPx,
  };
}

/** Leave room for a ring at any automatic orbit angle around the screen's up axis. */
export function accessibleRingDistance(radius: number, upDot: number, tanX: number, tanY: number): number {
  const verticalFraction = Math.sqrt(Math.max(0, 1 - upDot * upDot));
  return radius * Math.max(Math.hypot(1, 1 / tanX), 1 + verticalFraction / tanY);
}

/** Fit a model's projected vertices at the current orbit angle. */
export function accessibleModelFrame(model: Object3D, center: Vector3, orientation: Quaternion, tanX: number, tanY: number, near: number, fixedDistance?: number): {
  distance: number;
  horizontalCenter: number;
  verticalCenter: number;
} {
  let minimum = near * 1.1;
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const point = new Vector3();
  const right = new Vector3(1, 0, 0).applyQuaternion(orientation);
  const up = new Vector3(0, 1, 0).applyQuaternion(orientation);
  const back = new Vector3(0, 0, 1).applyQuaternion(orientation);
  model.updateWorldMatrix(true, true);
  model.traverseVisible((object) => {
    if (!(object instanceof Mesh)) return;
    const position = object.geometry.getAttribute('position');
    if (!position) return;
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld).sub(center);
      const depth = point.dot(back);
      xs.push(point.dot(right));
      ys.push(point.dot(up));
      zs.push(depth);
      minimum = Math.max(minimum, depth + near * 1.1);
    }
  });
  if (!zs.length) return { distance: 0, horizontalCenter: 0, verticalCenter: 0 };
  const slopes = (candidate: number): [number, number, number, number] => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < zs.length; i++) {
      const depth = candidate - zs[i];
      const x = xs[i] / depth, y = ys[i] / depth;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    return [minX, maxX, minY, maxY];
  };
  let distance = Math.max(minimum, fixedDistance ?? minimum);
  if (fixedDistance === undefined) {
    let low = minimum;
    let high = minimum;
    while (true) {
      const [minX, maxX, minY, maxY] = slopes(high);
      if (maxX - minX <= 2 * tanX && maxY - minY <= 2 * tanY) break;
      high *= 2;
    }
    for (let pass = 0; pass < 24; pass++) {
      const candidate = (low + high) / 2;
      const [minX, maxX, minY, maxY] = slopes(candidate);
      if (maxX - minX > 2 * tanX || maxY - minY > 2 * tanY) low = candidate;
      else high = candidate;
    }
    distance = high;
  }
  const [minX, maxX, minY, maxY] = slopes(distance);
  return { distance, horizontalCenter: (minX + maxX) / 2, verticalCenter: (minY + maxY) / 2 };
}

