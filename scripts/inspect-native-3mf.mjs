// Read-only diagnostic for a locally selected 3MF in the isolated Prepare lab.
// It does not change the imported browser model, the native project, or the ZIP.
// Native manifest counts are NOT proof of desktop 3MF compatibility or parity.
import {auditNative3mfRelations} from './audit-native-3mf-relations.mjs';
import {auditNative3mfAnchorSpacing} from './audit-native-3mf-anchor-spacing.mjs';
import {auditNative3mfLinearParity} from './audit-native-3mf-linear-parity.mjs';
import {auditNative3mfFrameOffsets,auditNative3mfBoundsCenterOffsets} from './audit-native-3mf-frame-offsets.mjs';
import {auditNative3mfSharedMeshReframe} from './audit-native-3mf-shared-mesh-reframe.mjs';
import {auditNative3mfWorldFacets,auditNative3mfWorldFacetGroups,auditNative3mfWorldFacetWinding} from './audit-native-3mf-world-facets.mjs';
import {auditViewerCenteredCandidates} from './bridge-viewer-centered-transform.mjs';
import {preflight3mfZipVerified} from './preflight-3mf-zip.mjs';
export const MAX_INSPECT_3MF_BYTES = 8 * 1024 * 1024;

export async function inspectNative3mf(engine, file, {viewerAnchors=null,viewerMatrices=null,viewerFacets=null,viewerFacetGroups=null,viewerLocalBuilds=null,viewerBuildCount=null,viewerEdited=false,viewerFrameOffset=null}={}) {
  if (!engine || typeof engine.createSession !== 'function')
    throw new Error('A compatible local WASM engine is required.');
  if (!file || !/\.3mf$/i.test(file.name ?? '') || !Number.isSafeInteger(file.size) ||
      file.size < 4 || file.size > MAX_INSPECT_3MF_BYTES)
    throw new Error('Choose one 3MF archive of at most 8 MiB for native inspection.');

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength !== file.size || bytes[0] !== 0x50 || bytes[1] !== 0x4b ||
      bytes[2] !== 0x03 || bytes[3] !== 0x04)
    throw new Error('Selected 3MF has an invalid ZIP signature or byte length.');

  // Fail closed on unsafe ZIP structure before invoking the native parser.
  await preflight3mfZipVerified(bytes);
  const session = await engine.createSession();
  if (!session || typeof session.initProfile !== 'function' ||
      typeof session.getManifest !== 'function' || typeof session.dispose !== 'function')
    throw new Error('The engine does not expose the required native project API.');
  try {
    await session.initProfile('project.3mf', bytes);
    const manifest = await session.getManifest();
    if (manifest?.schemaVersion !== '0.7.0')
      throw new Error('Unsupported native manifest schema.');
    const limits = {plates:64, meshes:256, objects:256, instances:256};
    const counts = {};
    for (const [name, limit] of Object.entries(limits)) {
      const items = manifest[name];
      if (!Array.isArray(items) || items.length > limit ||
          (name !== 'plates' && items.length === 0))
        throw new Error('Native ' + name + ' manifest is empty, malformed, or exceeds the diagnostic limit.');
      counts[name] = items.length;
    }
    // The native archive is ORIGINAL. A browser-only edit or removal must
    // not produce a misleading parity result against that original archive.
    // Callers supplying viewer geometry without a count (standalone probes)
    // retain their existing explicit witness contract.
    const viewerScope=viewerEdited!==false ? 'edited' :
      viewerBuildCount===null ? 'unspecified' :
      viewerBuildCount===counts.instances ? 'original-count' : 'count-mismatch';
    if (viewerScope==='edited' || viewerScope==='count-mismatch') {
      viewerAnchors=viewerMatrices=viewerFacets=viewerFacetGroups=viewerLocalBuilds=null;
    }
    // The converter flattens native geometry. Compare actual triangles, not
    // translation pivots; absence/failure is explicitly unavailable. Only
    // enable the extra conversion when the caller has bounded viewer facets.
    let worldFacets={facets:'unavailable',comparedTriangles:0};
    let worldWinding={winding:'unavailable',comparedTriangles:0};
    let worldGroups={partition:'unavailable',comparedBuilds:0,comparedTriangles:0};
    if (viewerFacets !== null && typeof engine.threeMfToStl === 'function') {
      try {
        const nativeStl=await engine.threeMfToStl(bytes);
        worldFacets=auditNative3mfWorldFacets(nativeStl,viewerFacets);
        worldWinding=auditNative3mfWorldFacetWinding(nativeStl,viewerFacets);
        if (viewerFacetGroups !== null)
          worldGroups=auditNative3mfWorldFacetGroups(nativeStl,viewerFacetGroups);
      } catch (_error) {
        // Unsupported conversion is not a geometry match or an import failure.
      }
    }
    // A fixed-frame candidate is only useful after the original visible
    // builds have independently matching, separable flattened geometry.
    // It still does NOT establish native mesh identity or permit editing.
    const centeredCandidates=viewerScope==='original-count' &&
      worldFacets.facets==='consistent' && worldGroups.partition==='separable' &&
      worldGroups.comparedBuilds===counts.instances
      ? auditViewerCenteredCandidates(manifest.instances,viewerLocalBuilds,viewerFrameOffset)
      : Object.freeze({status:'unavailable',matched:0});
    // Do not return arbitrary manifest metadata, paths, profiles, or user IDs.
    return Object.freeze({...counts, archiveBytes: bytes.byteLength, schemaVersion:'0.7.0',
      relations:auditNative3mfRelations(manifest),viewerScope,
      placement:auditNative3mfAnchorSpacing(manifest.instances,viewerAnchors),
      linear:auditNative3mfLinearParity(manifest.instances,viewerMatrices),
      frameOffsets:auditNative3mfFrameOffsets(manifest.instances,viewerMatrices),
      boundsCenterOffsets:auditNative3mfBoundsCenterOffsets(manifest.instances,viewerLocalBuilds),
      sharedMeshReframe:auditNative3mfSharedMeshReframe(manifest,viewerMatrices),
      worldFacets,worldWinding,worldGroups,centeredCandidates});
  } finally {
    await session.dispose();
  }
}
