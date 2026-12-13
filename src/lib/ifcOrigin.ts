/**
 * ifcOrigin.ts: where an IFC file puts the project's origin.
 *
 * Revit keeps void positions in the project's own coordinates. An IFC exported with shared
 * coordinates places its IfcSite at the survey point instead: hundreds of km from 0, and often
 * turned towards true north. Every element sits relative to that site, so the site placement is
 * the transform from project coordinates to the file's coordinates. The viewer applies it to the
 * voids so they land in the model.
 *
 * Only the few entities on the site's placement chain are read, straight from the STEP text,
 * so this costs milliseconds even for files of several hundred MB.
 */

/** The project origin in the file's coordinates: metres, IFC axes (Z up). */
export interface ProjectOrigin {
  location: [number, number, number];
  /** Unit vector of the project's X axis. */
  xAxis: [number, number, number];
  /** Unit vector of the project's Z axis. */
  zAxis: [number, number, number];
}

type Vec3 = [number, number, number];

/**
 * The site and its placement come near the top of a file, the unit assignment near the top or the
 * end: only this much of each end is decoded.
 */
const SCAN_BYTES = 16 * 1024 * 1024;

/** The arguments of a STEP entity, split at top-level commas. */
function args(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "'") quoted = !quoted;
    if (quoted) continue;
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      out.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(body.slice(start).trim());
  return out;
}

function numbers(list: string): number[] {
  return list.replace(/[()]/g, '').split(',').map((s) => Number(s.trim()));
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : v;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

type Entity = { type: string; args: string[] } | null;

/** One length unit in metres: an SI unit with its prefix, or a converted unit such as the foot. */
function unitInMetres(unit: Entity, entity: (ref: string) => Entity): number | null {
  if (unit?.type === 'IFCSIUNIT') {
    const prefix = unit.args[2];
    return prefix === '.MILLI.' ? 0.001 : prefix === '.CENTI.' ? 0.01 : prefix === '.DECI.' ? 0.1 : 1;
  }
  if (unit?.type === 'IFCCONVERSIONBASEDUNIT') {
    const measure = entity(unit.args[3]);
    const factor = Number(/\(\s*([-\d.E+]+)\s*\)/i.exec(measure?.args[0] ?? '')?.[1]);
    const base = measure ? unitInMetres(entity(measure.args[1]), entity) : null;
    if (Number.isFinite(factor) && factor > 0) return factor * (base ?? 1);
    if (/foot|feet/i.test(unit.args[2])) return 0.3048;
  }
  return null;
}

/** The project's length unit in metres, from its unit assignment; metres when the file does not say. */
function lengthUnit(text: string, entity: (ref: string) => Entity): number {
  const assignment = /IFCUNITASSIGNMENT\s*\(\s*\(([^)]*)\)/.exec(text);
  for (const ref of assignment ? assignment[1].split(',').map((r) => r.trim()) : []) {
    const unit = entity(ref);
    if (unit?.args[1] === '.LENGTHUNIT.') return unitInMetres(unit, entity) ?? 1;
  }
  const si = /#\d+\s*=\s*IFCSIUNIT\(\s*\*\s*,\s*\.LENGTHUNIT\.[^;]*;/.exec(text);
  return si ? (unitInMetres({ type: 'IFCSIUNIT', args: args(si[0].replace(/^[^(]*\(|\);$/g, '')) }, entity) ?? 1) : 1;
}

/**
 * The project origin of an IFC file, or null when the file has no site with a placement.
 * An origin at 0 with the usual axes means the file uses the project's own coordinates.
 */
export function readProjectOrigin(bytes: Uint8Array): ProjectOrigin | null {
  const decoder = new TextDecoder('latin1');
  const text =
    bytes.length <= 2 * SCAN_BYTES
      ? decoder.decode(bytes)
      : `${decoder.decode(bytes.subarray(0, SCAN_BYTES))}\n${decoder.decode(bytes.subarray(bytes.length - SCAN_BYTES))}`;

  const cache = new Map<string, Entity>();
  const entity = (ref: string) => {
    if (!cache.has(ref)) {
      const id = ref.replace('#', '');
      const match = new RegExp(`(?:^|[\\r\\n;])\\s*#${id}\\s*=\\s*([A-Z0-9_]+)\\s*\\(([\\s\\S]*?)\\)\\s*;`).exec(text);
      cache.set(ref, match ? { type: match[1], args: args(match[2]) } : null);
    }
    return cache.get(ref) ?? null;
  };

  const site = /(?:^|[\r\n;])\s*#\d+\s*=\s*IFCSITE\s*\(([\s\S]*?)\)\s*;/.exec(text);
  if (!site) return null;
  const placementRef = args(site[1])[5];
  if (!placementRef?.startsWith('#')) return null;

  const unit = lengthUnit(text, entity);

  // Walk the placement chain up to the world: origin = parent ∘ local.
  let location: Vec3 = [0, 0, 0];
  let xAxis: Vec3 = [1, 0, 0];
  let zAxis: Vec3 = [0, 0, 1];
  let ref: string | undefined = placementRef;
  for (let guard = 0; ref?.startsWith('#') && guard < 32; guard++) {
    const placement = entity(ref);
    if (!placement || placement.type !== 'IFCLOCALPLACEMENT') return null;
    const axes = entity(placement.args[1]);
    if (!axes || axes.type !== 'IFCAXIS2PLACEMENT3D') return null;
    const point = entity(axes.args[0]);
    if (!point || point.type !== 'IFCCARTESIANPOINT') return null;
    const p = numbers(point.args[0]);
    const z = axes.args[1].startsWith('#') ? (numbers(entity(axes.args[1])?.args[0] ?? '0,0,1') as Vec3) : ([0, 0, 1] as Vec3);
    const x = axes.args[2].startsWith('#') ? (numbers(entity(axes.args[2])?.args[0] ?? '1,0,0') as Vec3) : ([1, 0, 0] as Vec3);
    const pz = normalize(z);
    // The X axis as given, made square to Z.
    const py = normalize(cross(pz, x));
    const px = cross(py, pz);
    // Express the child's frame in the parent's frame.
    const apply = (v: Vec3): Vec3 => [
      px[0] * v[0] + py[0] * v[1] + pz[0] * v[2],
      px[1] * v[0] + py[1] * v[1] + pz[1] * v[2],
      px[2] * v[0] + py[2] * v[1] + pz[2] * v[2],
    ];
    const origin: Vec3 = [(p[0] ?? 0) * unit, (p[1] ?? 0) * unit, (p[2] ?? 0) * unit];
    location = apply(location).map((c, i) => c + origin[i]) as Vec3;
    xAxis = apply(xAxis);
    zAxis = apply(zAxis);
    ref = placement.args[0];
  }
  if (![...location, ...xAxis, ...zAxis].every(Number.isFinite)) return null;
  return { location, xAxis: normalize(xAxis), zAxis: normalize(zAxis) };
}
