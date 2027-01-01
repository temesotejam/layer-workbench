// Read-only feature filtering for localhost G-code Preview.
// Only explicit comment tags recognized by the bounded parser are used.
// A filter never invents filament colors or printer/slicer feature semantics.
export const ALL_GCODE_PATHS = "all";
export const WIPE_GCODE_PATHS = "wipe";
export const TRAVEL_GCODE_PATHS = "travel";
export const GCODE_WIPE_COLOR = "#e879f9";

// Wipe has precedence over deposition/travel, independently of TYPE tags.
export function gcodePathKind(segment) {
  return segment.wipe===true ? "wipe" : segment.extrusion ? "extrusion" : "travel";
}

export function gcodeFeatureOptions(parsed) {
  const counts = new Map();
  let deposition = 0, wipes = 0, travels = 0;
  for (const layer of parsed.layers ?? []) {
    for (const segment of layer.segments ?? []) {
      const kind=gcodePathKind(segment);
      if(kind==="wipe"){wipes++;continue;}
      if(kind==="travel"){travels++;continue;}
      if(kind!=="extrusion")continue;
      deposition++;
      const feature = typeof segment.feature === "string" && segment.feature.length
        ? segment.feature : null;
      counts.set(feature, (counts.get(feature) ?? 0) + 1);
    }
  }
  // All paths includes travel and wipe strokes as well as deposition.
  // Stationary point events retain their own counts; they are not paths.
  const options = [{value: ALL_GCODE_PATHS, label: "All paths", count: deposition + travels + wipes}];
  const sorted = [...counts].sort(([a],[b])=>{
    if(a === null) return 1;
    if(b === null) return -1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  for (const [feature,count] of sorted) {
    options.push({
      value: feature === null ? "unclassified" : "feature:" + feature,
      label: feature === null ? "Unclassified deposition" : feature,
      count,
    });
  }
  if(travels)options.push({value:TRAVEL_GCODE_PATHS,label:"Travel paths",count:travels});
  if(wipes)options.push({value:WIPE_GCODE_PATHS,label:"Wipe paths",count:wipes});
  const events={retract:0,unretract:0};
  for(const list of groupRetractionEvents(parsed).byZ.values())
    for(const event of list)events[event.type]++;
  for(const [type,label] of [["retract","Retraction points"],["unretract","Unretraction points"]])
    if(events[type])options.push({value:"event:"+type,label,count:events[type]});
  return options;
}

export function visibleGcodeSegment(segment, selection = ALL_GCODE_PATHS) {
  if(selection === ALL_GCODE_PATHS) return true;
  const kind=gcodePathKind(segment);
  if(selection===WIPE_GCODE_PATHS)return kind==="wipe";
  if(selection===TRAVEL_GCODE_PATHS)return kind==="travel";
  if(kind!=="extrusion")return false;
  if(selection === "unclassified") return !segment.feature;
  if(typeof selection === "string" && selection.startsWith("feature:"))
    return segment.feature === selection.slice("feature:".length);
  return false; // fail closed on unknown filter keys
}


// Point events share existing rounded destination-Z layers; do not invent
// layers or snap events to a different height (e.g. a stationary G92).
export const RETRACTION_COLORS = Object.freeze({retract:"#ef4444",unretract:"#60a5fa"});
export function groupRetractionEvents(parsed) {
  const byZ=new Map((parsed.layers??[]).map(layer=>[layer.z,[]]));
  let omitted=0;
  for(const event of parsed.retractionEvents??[]){
    if(!Object.hasOwn(RETRACTION_COLORS,event.type)||
       ![event.x,event.y,event.z].every(Number.isFinite)){
      omitted++;continue;
    }
    const layer=byZ.get(Math.round(event.z*1000)/1000);
    if(layer)layer.push(event);else omitted++;
  }
  return {byZ,omitted};
}
export function visibleRetractionEvent(event,selection=ALL_GCODE_PATHS){
  return Object.hasOwn(RETRACTION_COLORS,event.type)&&
    (selection===ALL_GCODE_PATHS||selection==="event:"+event.type);
}

// Classify once per source segment, retaining the existing kind/palette draw
// order and original order inside each bucket. Palette callbacks are only
// evaluated for visible deposition; an unrecognized selector stays excluded.
export function bucketGcodeLayerSegments(segments,selection,selectors,extrusionSelector){
  const buckets={
    extrusion:new Map(selectors.map(id=>[id,[]])),
    travel:new Map([[null,[]]]),
    wipe:new Map([[null,[]]]),
  };
  for(const segment of segments){
    if(!visibleGcodeSegment(segment,selection))continue;
    const kind=gcodePathKind(segment);
    const id=kind==="extrusion"?extrusionSelector(segment):null;
    const bucket=buckets[kind].get(id);
    if(bucket)bucket.push(segment);
  }
  return buckets;
}

// Validate the sorted stream without allocating an index. Empty streams
// have no range; invalid metadata is distinct from an empty stream.
function validatedSourceRange(records){
  let first=Infinity,last=0;
  for(const record of records){
    const line=record.sourceLine;
    if(!Number.isSafeInteger(line)||line<1||line<last)return null;
    if(first===Infinity)first=line;
    last=line;
  }
  return {first,last};
}

// Ordered source-command prefix within one destination-Z layer. One G2/G3
// line can produce many tessellated segments; keep them atomic. Point events
// share the same command timeline, independently of the visible path filter.
// Old parsed records without complete source metadata cannot prove order.
export function gcodeLayerCommandLines(layer,events=[]){
  // Both inputs are already required to be nondecreasing. Validate each
  // stream before merging: a malformed late record must still fail closed.
  const segments=layer.segments;
  if(!validatedSourceRange(segments)||!validatedSourceRange(events))return null;
  // Linear merge, without a Set or a global sort. Arc chords and any
  // repeated source lines across the two streams remain one slider step.
  const lines=[];
  let i=0,j=0,previous=0;
  while(i<segments.length||j<events.length){
    const a=i<segments.length?segments[i].sourceLine:Infinity;
    const b=j<events.length?events[j].sourceLine:Infinity;
    const line=Math.min(a,b);
    if(a===line)i++;
    if(b===line)j++;
    if(line!==previous){lines.push(line);previous=line;}
  }
  return lines;
}

// A finite cutoff is supplied only after gcodeLayerCommandLines validated
// this layer's sorted source metadata. Stop at the first later command,
// retaining every chord at the cutoff and counting nonplanar paths separately.
// Infinity is the legacy/full-layer path and must not inspect source metadata.
export function selectGcodePlanarPaths(layer,selection,cutoff,isPlanar){
  const visible=[];
  let nonPlanarCount=0;
  for(const segment of layer.segments){
    if(cutoff!==Infinity&&segment.sourceLine>cutoff)break;
    if(!visibleGcodeSegment(segment,selection))continue;
    if(isPlanar(segment,layer.z))visible.push(segment);
    else nonPlanarCount++;
  }
  return {visible,nonPlanarCount};
}

// Upper bound over a sorted draw-batch source-line array. Repeated lines
// (arc chords) stay atomic. Infinity restores all records, including legacy
// records without metadata; finite cutoffs are supplied only for indexed layers.
export function gcodePrefixRecordCount(lines,cutoff){
  if(cutoff===Infinity)return lines.length;
  let lo=0,hi=lines.length;
  while(lo<hi){
    const mid=lo+Math.floor((hi-lo)/2);
    if(lines[mid]<=cutoff)lo=mid+1;else hi=mid;
  }
  return lo;
}

// Endpoint of the selected *represented* source command, independent of
// the display filter. Use the last arc chord, not the first. No position
// is claimed before the first command or for missing/ambiguous metadata.
// The caller supplies records validated by gcodeLayerCommandLines().
export function gcodeCommandEndpoint(layer,events,line){
  if(!Number.isSafeInteger(line)||line<1)return null;
  const lastAt=records=>{
    let lo=0,hi=records.length;
    while(lo<hi){
      const mid=lo+Math.floor((hi-lo)/2);
      if(records[mid].sourceLine<=line)lo=mid+1;else hi=mid;
    }
    return lo>0&&records[lo-1].sourceLine===line?records[lo-1]:null;
  };
  const segment=lastAt(layer.segments),event=lastAt(events);
  if(Boolean(segment)===Boolean(event))return null;
  const xyz=segment?[segment.x2,segment.y2,segment.z2]:[event.x,event.y,event.z];
  return xyz.every(Number.isFinite)?xyz:null;
}

// Destination-Z groups are not necessarily in source order (e.g. Z hops).
// Cross-layer playback is valid only for disjoint increasing command ranges.
export function canPlayGcodeLayersInOrder(data,groups){
  if(data.layers.length<2||groups.omitted!==0)return false;
  let last=0;
  for(const layer of data.layers){
    // Only the union's extrema are needed for eligibility. Still validate
    // every record, including malformed metadata in the middle of a stream.
    const segments=validatedSourceRange(layer.segments);
    const events=validatedSourceRange(groups.byZ.get(layer.z)??[]);
    if(!segments||!events)return false;
    const first=Math.min(segments.first,events.first);
    const end=Math.max(segments.last,events.last);
    if(end===0||first<=last)return false;
    last=end;
  }
  return true;
}

// Summarize explicit command/annotation witnesses for visible planar
// deposition in one scan. Wipe takes precedence, as in the draw buckets.
// Missing, out-of-range or non-finite values are unknown, never zero.
export function summarizeGcodeDeposition(segments,{flowEnabled=false}={}){
  const specs=[
    ["feed","feedrateMmMin",0,Infinity,false,60],
    ["fan","commandedPartFanPercent",0,100,true,1],
    ["nozzle","commandedNozzleTempC",0,1000,true,1],
    ["bed","commandedBedTempC",0,300,true,1],
    ["pa","lastPressureAdvanceCommand",0,1000,true,1],
    ["extrusionFactor","commandedExtrusionFactorPercent",0,1000,true,1],
    ["width","annotatedWidthMm",0,100,false,1],
    ["height","annotatedHeightMm",0,100,false,1],
  ];
  if(flowEnabled)specs.push(["flow","estimatedCommandedFlowMm3S",0,Infinity,false,1]);
  const result=Object.fromEntries(specs.map(([key])=>[key,{min:Infinity,max:-Infinity,unknown:0}]));
  for(const segment of segments){
    if(gcodePathKind(segment)!=="extrusion")continue;
    for(const [key,property,lower,upper,includeLower,divisor] of specs){
      const value=segment[property],range=result[key];
      if(!Number.isFinite(value)||value<lower||(!includeLower&&value===lower)||value>upper){
        range.unknown++;continue;
      }
      range.min=Math.min(range.min,value/divisor);
      range.max=Math.max(range.max,value/divisor);
    }
  }
  return result;
}
