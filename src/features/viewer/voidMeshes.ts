/**
 * voidMeshes.ts — Build THREE.js fallback void meshes from VoidRow data.
 *
 * These meshes are the PRIMARY 3D representation for this dataset because the
 * loaded IFC is the MEP model and the DB voids do not appear in it.  The voids
 * are positioned in their own mm→m coordinate space.  They will NOT overlay the
 * MEP IFC geometry — that's expected.  When a matching structural IFC is loaded
 * alongside the DB, both files will share the same Revit internal coordinate
 * system and the meshes will align naturally.
 *
 * FUTURE CALIBRATION SEAM: pass `opts.scale` (default 0.001, mm→m) and
 * `opts.offset` (THREE.Vector3) to shift meshes into the scene's coordinate
 * frame once a shared origin is established.
 */

import * as THREE from "three";
import type { VoidRow } from "../../data/VoidRepository";
import type { ApprovalStatus } from "../../data/schema";
import type { ProjectOrigin } from "../../lib/ifcOrigin";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * Garbage guard: DB rows with legacy ProjectStartUp data have location /
 * size values around 1e20 – 1e21.  Anything beyond these limits is skipped.
 */
const MAX_SIZE_MM = 100_000; // 100 m in mm
// Real projects use survey/shared coordinates hundreds of km from the origin
// (Snowdon Towers sample: ~418 km), so only reject clearly impossible values.
const MAX_COORD_MM = 1e10; // 10 000 km in mm

/** Default scale: Revit internal mm → scene metres. */
const DEFAULT_SCALE = 0.001;

/** Fallback thickness (mm) when thicknessMm is null/zero. */
const FALLBACK_THICKNESS_MM = 300;

/** Voids render after the IFC model so they can be drawn over it (X-ray mode). */
const XRAY_RENDER_ORDER = 10;

// ---------------------------------------------------------------------------
// Status colours
// ---------------------------------------------------------------------------

/**
 * Per-status void mesh colours. Edit here to change the 3D palette.
 * Semantics: greens = approved/done, red = rejected, blues/purple = pending.
 */
export const STATUS_VOID_COLORS: Record<ApprovalStatus, number> = {
  concept: 0x38bdf8, // sky-400   — neutral blue (default-ish)
  "open for review": 0xff9734, // orange-400 — distinguishable orange
  approved: 0x4ade80, // green-400
  rejected: 0xf87171, // red-400
  "released for execution": 0x34d399, // emerald-400 — stronger green
  executed: 0xa3e635, // lime-400   — warm green, distinct from emerald
};

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

/** Highlight: bright amber — consistent regardless of status. */
const highlightMaterial = new THREE.MeshStandardMaterial({
  color: new THREE.Color(0xfbbf24), // amber-400
  emissive: new THREE.Color(0x78350f),
  transparent: true,
  opacity: 0.85,
  side: THREE.DoubleSide,
  depthWrite: false,
});

/** Build a per-status base material (cloned per mesh). */
function makeBaseMaterial(hex: number): THREE.MeshStandardMaterial {
  const color = new THREE.Color(hex);
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color.clone().multiplyScalar(0.18),
    transparent: true,
    opacity: 0.7,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
}

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface VoidMeshResult {
  /** Group containing all void meshes — add to scene and remove in bulk. */
  group: THREE.Group;
  /** Map from void.id → Mesh for per-void operations. */
  byVoidId: Map<number, THREE.Mesh>;
  /** Number of void rows that were skipped due to garbage coordinates/sizes. */
  skippedCount: number;
}

export interface BuildVoidMeshesOpts {
  /**
   * Scale factor applied to all coordinates and sizes.
   * Default 0.001 (mm → metres).
   *
   * CALIBRATION SEAM: adjust this and `offset` to align void meshes with
   * the scene when a shared coordinate reference is established.
   */
  scale?: number;
  /**
   * Scene-space offset added AFTER scaling.
   * Default (0, 0, 0).  Leave as zero until calibration is done.
   */
  offset?: THREE.Vector3;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Return true when any size dimension or coordinate component is outside the
 * valid range — these are legacy ProjectStartUp artefact rows.
 */
function isGarbage(v: VoidRow): boolean {
  const loc = v.location;
  if (!loc) return false; // no location → not garbage, just un-positionable

  if (
    Math.abs(loc.x) > MAX_COORD_MM ||
    Math.abs(loc.y) > MAX_COORD_MM ||
    Math.abs(loc.z) > MAX_COORD_MM
  ) {
    return true;
  }

  if (v.type === "circle") {
    const d = v.sizeMm.diameter;
    if (d != null && d > MAX_SIZE_MM) return true;
  } else {
    const w = v.sizeMm.width;
    const h = v.sizeMm.height;
    if (w != null && w > MAX_SIZE_MM) return true;
    if (h != null && h > MAX_SIZE_MM) return true;
  }

  const t = v.thicknessMm;
  if (t != null && t > MAX_SIZE_MM) return true;

  return false;
}

/**
 * Compute a rotation quaternion that aligns the mesh's local primary axis to
 * the given world direction vector.
 *
 * Convention:
 *   - CylinderGeometry → local +Y axis is the cylinder axis.
 *   - BoxGeometry      → local +Z axis is the depth/extrusion axis.
 *
 * For BoxGeometry, local +Y (height) is also pinned to Revit Z (0,0,1) so the
 * void opening's height is always vertical regardless of wall direction.
 * setFromUnitVectors alone doesn't constrain roll — for X-axis walls this swaps
 * width and height without the explicit up-pin.
 */
function orientTo(
  meshPrimaryAxis: "Y" | "Z",
  direction: { x: number; y: number; z: number } | null,
): THREE.Quaternion {
  if (!direction) return new THREE.Quaternion();

  const dir = new THREE.Vector3(direction.x, direction.y, direction.z);
  if (dir.length() < 1e-6) return new THREE.Quaternion();
  dir.normalize();

  if (meshPrimaryAxis === "Y") {
    // CylinderGeometry: axis is local +Y; circular cross-section so roll is irrelevant.
    const q = new THREE.Quaternion();
    q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    return q;
  }

  // BoxGeometry: extrusion along local +Z, height along local +Y.
  // Build a proper right-handed basis that pins local +Y to Revit Z (vertical).
  // Without this, setFromUnitVectors leaves roll unconstrained — for X-axis walls
  // the arbitrary roll swaps the visual width and height dimensions.
  const revitUp = new THREE.Vector3(0, 0, 1);
  // For floor/ceiling voids (dir ∥ revitUp), fall back to Revit Y as up hint.
  const upHint =
    Math.abs(revitUp.dot(dir)) > 1 - 1e-6
      ? new THREE.Vector3(0, 1, 0)
      : revitUp;

  // right = upHint × dir; re-derive up = dir × right for a proper right-handed basis.
  const localRight = new THREE.Vector3().crossVectors(upHint, dir).normalize();
  const localUp = new THREE.Vector3().crossVectors(dir, localRight).normalize();
  const m = new THREE.Matrix4().makeBasis(localRight, localUp, dir);
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

/**
 * Where the void group goes in the scene. Void positions are in project coordinates (mm, Z up,
 * as Revit keeps them). The model's IFC places the project origin somewhere in its own
 * coordinates, often a survey point far from 0 and turned towards north; web-ifc then turns the
 * model Y-up and shifts it by `offset` to keep it near 0. The voids go through the same steps:
 * scene = shift · Y-up · project origin.
 */
export function voidPlacement(offset: THREE.Vector3 | null, origin: ProjectOrigin | null): THREE.Matrix4 {
  const site = new THREE.Matrix4();
  if (origin) {
    const x = new THREE.Vector3(...origin.xAxis);
    const z = new THREE.Vector3(...origin.zAxis);
    const y = new THREE.Vector3().crossVectors(z, x);
    site.makeBasis(x, y, z).setPosition(...origin.location);
  }
  const upright = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
  const shift = new THREE.Matrix4().makeTranslation(offset?.x ?? 0, offset?.y ?? 0, offset?.z ?? 0);
  return shift.multiply(upright).multiply(site);
}

// ---------------------------------------------------------------------------
// Main builder
// ---------------------------------------------------------------------------

/**
 * Build THREE.js meshes for each void in `voids` that has a valid location and
 * valid size.  Garbage rows (huge values from legacy ProjectStartUp voids) are
 * skipped.
 *
 * @param voids   VoidRow array from VoidRepository.
 * @param opts    Optional scale/offset calibration (see BuildVoidMeshesOpts).
 * @returns       A group + id-map + skip count.
 */
export function buildVoidMeshes(
  voids: VoidRow[],
  opts: BuildVoidMeshesOpts = {},
): VoidMeshResult {
  const scale = opts.scale ?? DEFAULT_SCALE;
  const offset = opts.offset ?? new THREE.Vector3(0, 0, 0);

  const group = new THREE.Group();
  group.name = "void-meshes";

  // Revit internal coordinates are Z-up; the three.js scene is Y-up. Rotate the
  // whole group -90° about X so voids stand upright (Revit Z → scene Y). This
  // transforms positions AND per-mesh orientations together. (Position alignment
  // with a loaded IFC is a separate calibration concern — see header note.)
  group.rotation.x = -Math.PI / 2;

  const byVoidId = new Map<number, THREE.Mesh>();
  let skippedCount = 0;

  for (const v of voids) {
    // Must have a location to be positionable
    if (!v.location) continue;

    // Garbage guard
    if (isGarbage(v)) {
      skippedCount++;
      continue;
    }

    const thickness =
      v.thicknessMm && v.thicknessMm > 0
        ? v.thicknessMm
        : FALLBACK_THICKNESS_MM;

    let geometry: THREE.BufferGeometry;
    let meshPrimaryAxis: "Y" | "Z";

    if (v.type === "circle") {
      const diameter = v.sizeMm.diameter;
      if (!diameter || diameter <= 0) continue; // no valid size

      const r = (diameter / 2) * scale;
      const depth = thickness * scale;
      // CylinderGeometry(radiusTop, radiusBottom, height, segments)
      geometry = new THREE.CylinderGeometry(r, r, depth, 32);
      meshPrimaryAxis = "Y"; // cylinder axis is +Y
    } else {
      const w = v.sizeMm.width;
      const h = v.sizeMm.height;
      if (!w || !h || w <= 0 || h <= 0) continue; // no valid size

      const depth = thickness * scale;
      // BoxGeometry(width, height, depth) — depth mapped to extrusion axis (+Z)
      geometry = new THREE.BoxGeometry(w * scale, h * scale, depth);
      meshPrimaryAxis = "Z"; // box extrusion is +Z
    }

    // Per-status colour; fall back to sky if status is somehow unrecognised.
    const colorHex = STATUS_VOID_COLORS[v.status as ApprovalStatus] ?? 0x38bdf8;
    const mat = makeBaseMaterial(colorHex);
    const mesh = new THREE.Mesh(geometry, mat);

    // Position (mm → m)
    mesh.position.set(
      v.location.x * scale + offset.x,
      v.location.y * scale + offset.y,
      v.location.z * scale + offset.z,
    );

    // Orientation
    mesh.quaternion.copy(orientTo(meshPrimaryAxis, v.direction));

    // Tag for reverse lookup and highlight restore.
    mesh.userData.voidId = v.id;
    mesh.userData.status = v.status;
    mesh.userData.baseMaterial = mat;
    mesh.name = `void-${v.id}`;
    mesh.renderOrder = XRAY_RENDER_ORDER;

    group.add(mesh);
    byVoidId.set(v.id, mesh);
  }

  if (byVoidId.size > 0) group.add(buildVoidMarkers([...byVoidId.values()]));

  return { group, byVoidId, skippedCount };
}

// ---------------------------------------------------------------------------
// Per-mesh highlight toggle
// ---------------------------------------------------------------------------

/**
 * Toggle the highlight material on a single void mesh.
 *
 * @param mesh  The mesh returned by `buildVoidMeshes`.
 * @param on    true → amber highlight; false → restore per-status base material.
 */
export function setVoidHighlight(mesh: THREE.Mesh, on: boolean): void {
  if (on) {
    mesh.material = highlightMaterial.clone();
  } else {
    const base = mesh.userData.baseMaterial;
    mesh.material =
      base instanceof THREE.MeshStandardMaterial
        ? base
        : makeBaseMaterial(0x38bdf8);
  }
  applyXray(mesh, mesh.userData.xray === true);
  // Draw the highlighted void after the others so it stays on top in X-ray mode.
  mesh.renderOrder = on ? XRAY_RENDER_ORDER + 1 : XRAY_RENDER_ORDER;
  setMarkerColor(mesh, on ? HIGHLIGHT_COLOR : mesh.userData.statusColor);
}

// ---------------------------------------------------------------------------
// Markers — one dot per void with a fixed size on screen
// ---------------------------------------------------------------------------

/**
 * Voids are 0.1–0.5 m on buildings tens of metres wide, so from an overview they are a pixel or two.
 * A dot per void with a fixed size in pixels keeps every void visible at any zoom (shown in X-ray mode).
 */
const MARKER_SIZE_PX = 9;
const HIGHLIGHT_COLOR = 0xfbbf24;

/**
 * Marker shape per status, a second cue besides colour (colour-blind users): a ring for voids
 * waiting for review, a cross for rejected ones, a dot for the rest. The legend draws the same shapes.
 */
export type MarkerShape = 'dot' | 'ring' | 'cross';

export const STATUS_MARKER_SHAPE: Record<ApprovalStatus, MarkerShape> = {
  concept: 'dot',
  'open for review': 'ring',
  approved: 'dot',
  rejected: 'cross',
  'released for execution': 'dot',
  executed: 'dot',
};

const FILL = [255, 255, 255, 255];
const RIM = [40, 40, 40, 255];
const CLEAR = [0, 0, 0, 0];

/** Pixel of a shape at (u, v) in -1..1: clear, fill (takes the vertex colour) or the dark rim. */
function shapePixel(shape: MarkerShape, u: number, v: number): number[] {
  const d = Math.hypot(u, v);
  if (d > 1) return CLEAR;
  switch (shape) {
    case 'dot':
      return d > 0.72 ? RIM : FILL; // dark rim so dots read on light slabs
    case 'ring':
      if (d < 0.38) return CLEAR;
      return d > 0.78 || d < 0.52 ? RIM : FILL;
    case 'cross': {
      // Distance to the nearest diagonal.
      const a = Math.min(Math.abs(u - v), Math.abs(u + v)) / Math.SQRT2;
      if (a > 0.3 || d > 0.95) return CLEAR;
      return a > 0.17 || d > 0.8 ? RIM : FILL;
    }
  }
}

/** Marker sprite built from raw pixels, so it also works without a canvas (tests). */
function makeShapeTexture(shape: MarkerShape): THREE.DataTexture {
  const n = 32;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5 - n / 2) / (n / 2);
      const v = (y + 0.5 - n / 2) / (n / 2);
      data.set(shapePixel(shape, u, v), (y * n + x) * 4);
    }
  }
  const tex = new THREE.DataTexture(data, n, n);
  tex.needsUpdate = true;
  return tex;
}

/** One Points object per marker shape; each void mesh keeps its Points object and index. */
function buildVoidMarkers(meshes: THREE.Mesh[]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'void-markers';
  const byShape = new Map<MarkerShape, THREE.Mesh[]>();
  for (const mesh of meshes) {
    const shape = STATUS_MARKER_SHAPE[mesh.userData.status as ApprovalStatus] ?? 'dot';
    byShape.set(shape, [...(byShape.get(shape) ?? []), mesh]);
  }
  for (const [shape, list] of byShape) group.add(buildShapeMarkers(list, shape));
  return group;
}

function buildShapeMarkers(meshes: THREE.Mesh[], shape: MarkerShape): THREE.Points {
  // Store each marker relative to the first void: the positions are 32-bit floats, which far from
  // 0 (survey coordinates are thousands of km) would put a marker up to half a metre off its void.
  const anchor = meshes[0]?.position.clone() ?? new THREE.Vector3();
  const positions = new Float32Array(meshes.length * 3);
  const colors = new Float32Array(meshes.length * 3);
  const color = new THREE.Color();
  meshes.forEach((mesh, i) => {
    positions.set([mesh.position.x - anchor.x, mesh.position.y - anchor.y, mesh.position.z - anchor.z], i * 3);
    const base = mesh.userData.baseMaterial as THREE.MeshStandardMaterial;
    mesh.userData.statusColor = base.color.getHex();
    color.setHex(mesh.userData.statusColor).toArray(colors, i * 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const markers = new THREE.Points(
    geometry,
    new THREE.PointsMaterial({
      size: shape === 'dot' ? MARKER_SIZE_PX : MARKER_SIZE_PX + 3,
      sizeAttenuation: false,
      vertexColors: true,
      map: makeShapeTexture(shape),
      alphaTest: 0.5,
      depthTest: false,
      depthWrite: false,
    }),
  );
  markers.position.copy(anchor);
  markers.name = `void-markers-${shape}`;
  markers.renderOrder = XRAY_RENDER_ORDER + 2;
  markers.visible = false; // shown in X-ray mode
  markers.raycast = () => {}; // picking goes to the void meshes
  meshes.forEach((mesh, i) => {
    mesh.userData.markers = markers;
    mesh.userData.markerIndex = i;
  });
  return markers;
}

/**
 * Hide the voids in `hidden` (meshes and markers); show the rest. Markers draw only the indices of
 * shown voids, so a hidden void's dot disappears without rebuilding the buffers.
 */
export function setVoidsHidden(byVoidId: Map<number, THREE.Mesh>, hidden: ReadonlySet<number>): void {
  const shownByMarkers = new Map<THREE.Points, number[]>();
  for (const [id, mesh] of byVoidId) {
    const show = !hidden.has(id);
    mesh.visible = show;
    const markers = mesh.userData.markers as THREE.Points | undefined;
    if (!markers) continue;
    if (!shownByMarkers.has(markers)) shownByMarkers.set(markers, []);
    if (show) shownByMarkers.get(markers)!.push(mesh.userData.markerIndex as number);
  }
  for (const [markers, shown] of shownByMarkers) {
    const total = markers.geometry.getAttribute('position').count;
    markers.geometry.setIndex(shown.length === total ? null : shown);
  }
}

function setMarkerColor(mesh: THREE.Mesh, hex: number | undefined): void {
  const markers = mesh.userData.markers as THREE.Points | undefined;
  if (!markers || hex === undefined) return;
  const attr = markers.geometry.getAttribute('color') as THREE.BufferAttribute;
  const c = new THREE.Color(hex);
  attr.setXYZ(mesh.userData.markerIndex as number, c.r, c.g, c.b);
  attr.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// X-ray mode
// ---------------------------------------------------------------------------

function applyXray(mesh: THREE.Mesh, on: boolean): void {
  mesh.userData.xray = on;
  const materials = [mesh.material, mesh.userData.baseMaterial].flat();
  for (const m of materials) {
    if (m instanceof THREE.Material) m.depthTest = !on;
  }
}

/**
 * X-ray mode: voids are drawn through the model (no depth test). Voids sit inside slabs and walls, so
 * with a normal depth test they are hidden by their own host as soon as an IFC is loaded.
 */
export function setVoidsXray(group: THREE.Object3D, on: boolean): void {
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) applyXray(o as THREE.Mesh, on);
    if ((o as THREE.Points).isPoints) o.visible = on;
  });
}
