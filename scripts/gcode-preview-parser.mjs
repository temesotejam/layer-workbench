// Bounded read-only preview parser for G-code from the isolated WASM lab.
// Linear G0/G1 and bounded G17/G18/G19 planar/helical G2/G3 arcs (I/J/K center or R radius) are visualized.
// Unsupported arc forms are *not* drawn as misleading straight chords, but
// their modal XYZE end positions still advance so subsequent paths stay aligned.
// This is a diagnostic renderer, not a firmware interpreter or print safety check.
const TAU=2*Math.PI;
const EPS=1e-9;
// Both the geometry parser and the whole-file witness veto must see the
// same executable text. A semicolon inside a parenthesized comment is
// not an end-of-line comment; a semicolon outside it terminates the block.
// Do not execute comments or interpret nested/malformed comment syntax.
function executableBlock(raw) {
  if(!raw.includes("("))return raw.split(";")[0].trim().toUpperCase();
  let start=0;
  const parts=[];
  for(let i=0;i<raw.length;i++){
    if(raw[i]===";"){
      parts.push(raw.slice(start,i));
      return parts.join("").trim().toUpperCase();
    }
    if(raw[i]==="("){
      const end=raw.indexOf(")",i+1);
      if(end<0 || raw.slice(i+1,end).includes("("))break;
      parts.push(raw.slice(start,i)," ");
      i=end;
      start=i+1;
    }
  }
  // Retain malformed text rather than manufacturing valid movement words.
  parts.push(raw.slice(start));
  return parts.join("").trim().toUpperCase();
}
// Validate complete G-code words before plotting. A global parameter regex
// silently accepted a valid-looking substring of an invalid movement such as
// "G1 X10oops Y5 E1", drawing a path that was never unambiguously commanded.
// Read numeric words in order; allow common compact forms like G1X10Y20.
// For compact X1E2, E2 is a separate extrusion word. Exponents require a sign
// (X1E+2), avoiding that ambiguity in diagnostic input.
function parseMovementWords(body, units, allowResetAuxAxes=false, allowTemperatureTool=false) {
  const words={};
  const seen=new Set();
  const pattern=/\s*([A-Z])\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]\d+)?)/y;
  let offset=0;
  while(offset<body.length) {
    if(/^\s*$/.test(body.slice(offset)))break;
    pattern.lastIndex=offset;
    const match=pattern.exec(body);
    if(!match)return null;
    const key=match[1];
    // F is a modal commanded feedrate (mm/min after unit conversion),
    // not actual toolhead velocity; S/P remain uninterpreted auxiliary words.
    // Unrecognised axes and repeated words are not safe to infer.
    if(seen.has(key)||!("XYZEIJKRFSP".includes(key)||
      (allowResetAuxAxes && "AB".includes(key)) ||
      (allowTemperatureTool && key==="T")))return null;
    const value=Number(match[2]);
    if(!Number.isFinite(value))return null;
    seen.add(key);
    if("XYZEIJKRF".includes(key))words[key]=value*units;
    else words[key]=value; // Retain uninterpreted S/P for command-specific rejection.
    offset=pattern.lastIndex;
  }
  return words;
}
// The 2D layer picker must not flatten a sloped or vertical-plane path
// into a fictitious horizontal deposition. The shared parser groups arcs by
// commanded destination Z for bounded 3D display, not for planar clipping.
// Legacy external 3D records may omit z1/z2 and are treated as layer-Z.
export function isPlanarLayerSegment(segment, layerZ) {
  const z1=segment.z1??layerZ;
  const z2=segment.z2??layerZ;
  return Number.isFinite(layerZ)&&Number.isFinite(z1)&&Number.isFinite(z2)
    && Math.abs(z1-z2)<=1e-7 && Math.abs(z1-layerZ)<=0.0005001;
}
// Nominal flow for a known linear E stroke, not actual nozzle throughput.
// The caller must independently establish one filament diameter and length-E
// semantics for the whole file; never assume 1.75 mm or infer physical routing.
function nominalLinearFlow(segment, diameterMm) {
  if(!segment.extrusion || !["G0","G1"].includes(segment.sourceMotion))return null;
  const e=segment.commandedPositiveEMm,f=segment.feedrateMmMin;
  if(!Number.isFinite(e)||e<=0||!Number.isFinite(f)||f<=0)return null;
  const length=Math.hypot(segment.x2-segment.x1,segment.y2-segment.y1,segment.z2-segment.z1);
  if(!Number.isFinite(length)||length<=EPS)return null;
  const flow=Math.PI*(diameterMm/2)**2*(e/length)*(f/60);
  return Number.isFinite(flow)&&flow>0?flow:null;
}
export function parseGcodeToolpaths(source, options={}) {
  if(typeof source!=="string" || source.length>(options.maxChars??20_000_000))
    throw new Error("Invalid or oversized G-code preview input");
  const maxSegments=options.maxSegments??200_000;
  if(!Number.isSafeInteger(maxSegments)||maxSegments<0||maxSegments>1_000_000)
    throw new Error("Invalid preview segment budget");
  const sourceLines=source.split(/\r?\n/);
  const diameter=options.assumedLinearFilamentDiameterMm;
  // The existing parser only witnesses length-per-minute feedrates.
  // Inverse-time (G93) or per-revolution (G95) makes that interpretation
  // unsafe. Suppress speed witnesses for the entire file, even if G94
  // appears later: this diagnostic does not implement feed-mode switching.
  // Scan executable-looking words anywhere in a block, not only its
  // first command. This is a conservative witness veto, not execution of
  // multiple commands or macros. Remove balanced parenthesized comments
  // before semicolon comments so a semicolon inside parentheses cannot hide
  // a following mode word. Accept zero-padded integer command spellings.
  const hasCommand=pattern=>sourceLines.some(raw=>pattern.test(executableBlock(raw)));
  const feedrateWitnessEnabled=!hasCommand(/(?:^|[\s\d])G\s*0*(?:93|95)(?=$|[^0-9.])/);
  // Volumetric E also invalidates the optional linear-E flow estimate.
  const flowEstimateEnabled=Number.isFinite(diameter)&&diameter>0&&diameter<=10
    && feedrateWitnessEnabled && !hasCommand(/(?:^|[\s\d])M\s*0*200(?=$|[^0-9.])/);
  const byZ=new Map();
  // Stationary commanded E changes are point events, not geometric strokes.
  const retractionEvents=[];
  const state={x:0,y:0,z:0,e:0,absoluteXYZ:true,absoluteE:true,units:1,plane:"G17",absoluteArcCenters:false,feedrateMmMin:null};
  // Homing does not establish a portable XYZ coordinate: firmware-specific
  // home offsets are unknown to this renderer. Re-anchor only through G92
  // or a subsequent absolute command that names the affected axis.
  const knownXYZ={x:true,y:true,z:true};
  // Explicit part-cooling command witness, not measured fan RPM or airflow.
  // Unknown until a supported command establishes the value.
  let commandedPartFanPercent=null;
  // Explicit current-context temperature command, not measured heat.
  // Do not carry a setpoint through a tool/nozzle selection or guess a
  // temperature for a filament from a different selector context.
  let commandedNozzleTempC=null;
  // Explicit, unaddressed bed setpoint from the pinned writer's M140/M190 S form.
  // It is independent of the nozzle/filament selector and is not measured heat.
  let commandedBedTempC=null;
  // Independent unaddressed chamber setpoint, not measured heat.
  let commandedChamberTempC=null;
  // Last explicitly parsed PA command (any target), not effective per-tool PA.
  let lastPressureAdvanceCommand=null;
  // Standalone slicer dimension annotations, not inferred or measured geometry.
  let annotatedWidthMm=null,annotatedHeightMm=null;
  // G92 changes the logical origin, not the located physical XYZ point.
  const xyzOrigin={x:0,y:0,z:0};
  // Bare G92 also sets the native preview's E origin.
  let eOrigin=0;
  // An unsupported machine-space move can also change E; do not infer
  // extrusion until G92 E or the first absolute-E command re-anchors it.
  let knownE=true;
  // G0/G1 are modal. Some valid slicer output omits the G word on
  // subsequent movement lines ("X20 E1"). Support ONLY these linear modes;
  // after unknown motion modes/coordinate discontinuities, require an
  // explicit G0/G1 before interpreting a bare axis line again.
  let modalLinear=null;
  // Only an explicitly selected Repetier dialect can establish this cache.
  let repetierPositionCache=null;
  // Tool selectors in G-code label paths, NOT physical extruder IDs or filament colors.
  // Reserved/vendor tool commands (e.g. T1000) do not set a label.
  // Bambu X1E emits T255 while unloading AMS filament: clear the label.
  let activeTool=null;
  // T255 clears the display label, not the last known real T selector.
  let lastExplicitTool=null;
  let reprapToolDeselected=false;
  const selectedTools=new Set();
  const extrusionsByTool=new Map(),extrusionsByFeature=new Map();
  // Feature attribution uses only explicit slicer comment tags, never free-text
  // mentions such as configuration headers containing 'gap infill'.
  let activeFeature=null;
  // Pinned Orca v2.5.0 gives Wipe precedence over extrusion/travel.
  // Keep wipe geometry in the existing non-deposition preview bucket.
  let wiping=false;
  let count=0,deposited=0,travels=0,skippedArcs=0,renderedArcs=0,skippedMalformedMotion=0,skippedUnlocatedMotions=0,skippedWorkspaceCommands=0;
  function append(x1,y1,x2,y2,z1,z2,extrusion,groupZ=z2,commandedPositiveEMm=null,sourceMotion="G1"){
    if(![x1,y1,x2,y2,z1,z2].every(Number.isFinite) ||
       Math.max(Math.abs(x1),Math.abs(y1),Math.abs(x2),Math.abs(y2),Math.abs(z1),Math.abs(z2))>100_000)
      throw new Error("Toolpath coordinate exceeds preview limits");
    if(++count+retractionEvents.length>maxSegments)throw new Error("Toolpath too complex for this preview");
    // 2D layers are grouped by destination Z, but 3D must retain both
    // endpoints. Pure Z travel and sloped moves are not horizontal lines.
    const layerZ=Math.round(groupZ*1000)/1000;
    const key=String(layerZ);
    if(!byZ.has(key))byZ.set(key,{z:layerZ,segments:[]});
    const segment={x1,y1,x2,y2,z1,z2,extrusion,toolId:activeTool,
      feedrateMmMin:feedrateWitnessEnabled?state.feedrateMmMin:null,feature:activeFeature,commandedPartFanPercent,commandedNozzleTempC,commandedBedTempC,commandedChamberTempC,lastPressureAdvanceCommand,
      annotatedWidthMm:extrusion?annotatedWidthMm:null,
      annotatedHeightMm:extrusion?annotatedHeightMm:null,
      // Retain the original command before tessellating a G2/G3 arc.
      sourceMotion,
      // Positive commanded filament-axis E for this LINEAR stroke only.
      // Not melted volume, extrusion width, or physical deposition; arcs
      // deliberately remain null (no invented per-tessellation E split).
      commandedPositiveEMm,...(wiping?{wipe:true}:{}),...(options.includeSourceLine===true?{sourceLine}:{})};
    if(flowEstimateEnabled)segment.estimatedCommandedFlowMm3S=nominalLinearFlow(segment,diameter);
    byZ.get(key).segments.push(segment);
    if(extrusion){
      deposited++;
      extrusionsByTool.set(activeTool,(extrusionsByTool.get(activeTool)??0)+1);
      extrusionsByFeature.set(activeFeature,(extrusionsByFeature.get(activeFeature)??0)+1);
    }else travels++;
  }
  let sourceLine=0;
  for(const input of sourceLines){
    sourceLine++;
    // Slicer feature annotations are comment-only lines: ;TYPE:... or
    // ; FEATURE:... . Never classify an inline or arbitrary comment as a
    // confirmed feature. A feature label alone is not proof of extrusion.
    const comment=input.trim();
    // The pinned Orca writer uses a reserved comment instead of a T
    // command for manual filament changes. The native processor gates it
    // on manual_filament_change; do not infer that setting from input text.
    if(options.manualFilamentChange===true && /^; MANUAL_TOOL_CHANGE(?:\s|$)/.test(comment)){
      commandedNozzleTempC=null;
      const tag=/^; MANUAL_TOOL_CHANGE T(\d+)(?: ; change extruder)?$/.exec(comment);
      const id=tag?Number(tag[1]):-1;
      // The writer follows this tag with reset_e(true); conservatively
      // require an E anchor even for a same-filament manual change.
      repetierPositionCache=null;
      knownE=false;
      if(Number.isSafeInteger(id)&&id>=0&&id<255){
        activeTool=id;
        lastExplicitTool=id;
        selectedTools.add(id);
      }else activeTool=null;
      continue;
    }
    // Accept only standalone Orca/compatible wipe delimiters, not
    // inline prose or WIPE_TOWER_START/END (different semantics).
    const wipeTag=/^;\s*WIPE_(START|END)\s*$/.exec(comment);
    if(wipeTag){wiping=wipeTag[1]==="START";continue;}
    // A malformed explicit feature directive is not an ordinary comment.
    // Fail closed by clearing the previous classification: otherwise an
    // overlong, empty or semicolon-suffixed TYPE/FEATURE line can incorrectly
    // carry a previous "gap infill" label into unrelated deposited paths.
    if(/^;\s*(?:TYPE|FEATURE)\s*:/i.test(comment)){
      const tag=/^;\s*(?:TYPE|FEATURE)\s*:\s*([^;\r\n]{1,80})\s*$/i.exec(comment);
      activeFeature=tag?.[1]?.trim().toLowerCase().replace(/\s+/g," ") || null;
      continue;
    }
    // Orca reserved LINE_WIDTH/LAYER_HEIGHT and compatible WIDTH/HEIGHT.
    // These comment values are millimetres independent of G20/G21. Accept
    // only a standalone numeric annotation; zero or malformed values clear
    // that witness. The 100 mm cap is a diagnostic bound, not a printer limit.
    const dimension=/^;\s*(LINE_WIDTH|LAYER_HEIGHT|WIDTH|HEIGHT)\s*:\s*(.*?)\s*$/.exec(comment);
    if(dimension){
      const token=dimension[2];
      const value=/^[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(token)?Number(token):NaN;
      const witness=Number.isFinite(value)&&value>0&&value<=100?value:null;
      if(dimension[1]==="LINE_WIDTH"||dimension[1]==="WIDTH")annotatedWidthMm=witness;
      else annotatedHeightMm=witness;
      continue;
    }
    const line=executableBlock(input);
    if(!line)continue;
    // Pinned Orca emits M135 Tn for MakerWare and M108 Tn for Sailfish.
    // These M-codes have other meanings in other dialects. Never infer a
    // firmware flavor from G-code comments or the presence of the command.
    // Only a caller with an explicitly verified flavor may opt in.
    const legacyToolMatch=options.gcodeFlavor==="makerware"
      ? /^(?:N\d+\s*)?M135\s*T(\d+)\s*$/.exec(line)
      : options.gcodeFlavor==="sailfish"
        ? /^(?:N\d+\s*)?M108\s*T(\d+)\s*$/.exec(line)
        : null;
    // T255 is a Bambu unload sentinel, not a legacy M-code selector.
    const legacyTool=legacyToolMatch && Number(legacyToolMatch[1])<255 ? legacyToolMatch : null;
    // Pinned Orca Bambu writer emits M1020 S<filament> H<nozzle>;
    // the processor also accepts the H-less form. S labels the filament,
    // never the physical nozzle H. A nozzle change (even with unchanged S)
    // may change the E register, so require explicit absolute-E re-anchoring.
    const bambuSelector=/^(?:N\d+\s*)?M1020(?=[A-Z\s]|$)/.test(line);
    if(bambuSelector){
      commandedNozzleTempC=null;
      const match=/^(?:N\d+\s*)?M1020\s*S(\d+)(?:\s*H(-1|\d+))?\s*$/.exec(line);
      const filament=match?Number(match[1]):-1;
      const nozzle=match?.[2]===undefined?-1:Number(match[2]);
      repetierPositionCache=null;
      knownE=false;
      if(Number.isSafeInteger(filament)&&filament>=0&&filament<255&&
         Number.isSafeInteger(nozzle)&&nozzle>=-1&&nozzle<255){
        activeTool=filament;
        lastExplicitTool=filament;
        selectedTools.add(filament);
      }else{
        // Ambiguous selector: do not carry a previous material label.
        activeTool=null;
      }
      continue;
    }
    // The pinned processor also accepts T<filament> H<logical-nozzle>.
    // A same-filament explicit nozzle selector can change the E register.
    // Do not let malformed H arguments fall through to the bare-T path.
    const nozzleSelector=/^(?:N\d+\s*)?T(\d+)\s*H/.exec(line);
    if(nozzleSelector && Number(nozzleSelector[1])<255){
      commandedNozzleTempC=null;
      const match=/^(?:N\d+\s*)?T(\d+)\s*H(-1|\d+)\s*$/.exec(line);
      const id=Number(nozzleSelector[1]);
      const nozzle=match?Number(match[2]):-2;
      repetierPositionCache=null;
      knownE=false;
      if(Number.isSafeInteger(nozzle)&&nozzle>=-1&&nozzle<255){
        activeTool=id;
        lastExplicitTool=id;
        selectedTools.add(id);
      }else activeTool=null;
      continue;
    }
    // Pinned Orca recognizes T-1 as a RepRap tool deselection, not a
    // material ID. For the explicit diagnostic dialect, drop the label and
    // require a fresh E anchor both now and on the next real selection.
    if(options.gcodeFlavor==="reprapfirmware" && /^(?:N\d+\s*)?T-1\s*$/.test(line)){
      commandedNozzleTempC=null;
      activeTool=null;
      knownE=false;
      repetierPositionCache=null;
      reprapToolDeselected=true;
      continue;
    }
    const toolMatch=/^(?:N\d+\s*)?T(\d+)(?=\s|$)/.exec(line) || legacyTool;
    if(toolMatch){
      const id=Number(toolMatch[1]);
      if(id===255){
        commandedNozzleTempC=null;
        repetierPositionCache=null;
        activeTool=null; // vendor unload sentinel, not a material path
      }
      else if(Number.isSafeInteger(id)&&id>=0&&id<255){
        if(activeTool!==id)commandedNozzleTempC=null;
        // An actual tool change may restore/reset the firmware's E register.
        // Never compare absolute E across different explicit T selectors.
        // A repeated T or reserved vendor selector does not invalidate it.
        // A cache is valid only within one uninterrupted tool/register
        // context. Returning to the same label does not prove that context.
        if(activeTool!==id)repetierPositionCache=null;
        if(reprapToolDeselected || (lastExplicitTool!==null && lastExplicitTool!==id))knownE=false;
        reprapToolDeselected=false;
        activeTool=id;
        lastExplicitTool=id;
        selectedTools.add(id);
      }
      continue;
    }
    // Pinned v2.5.0 process_VG1 updates the modal E/F registers for
    // virtual flush accounting but does not store a visible move vertex.
    // Support only the E/F subset; never draw a virtual flush as extrusion,
    // retraction, or travel. No physical volume or time is inferred.
    const virtualMove=/^(?:N\d+\s*)?VG1(?=[A-Z\s]|$)/.exec(line);
    if(virtualMove){
      modalLinear=null;
      const args=line.slice(virtualMove[0].length);
      // Native VG1 converts axis coordinates to mm, but F is already mm/min.
      const words=parseMovementWords(args,1);
      if(words===null || Object.keys(words).some(key=>!"EF".includes(key)) ||
         ("F" in words && (words.F<=0 || words.F>10_000_000))){
        // Unknown virtual positioning is not a valid physical anchor.
        if(/[XYZ]/.test(args)){
          knownXYZ.x=false;knownXYZ.y=false;knownXYZ.z=false;
        }
        knownE=false;
        state.feedrateMmMin=null;
        repetierPositionCache=null;
        skippedMalformedMotion++;
        continue;
      }
      if("F" in words)state.feedrateMmMin=words.F;
      if("E" in words){
        const absoluteE=state.absoluteXYZ&&state.absoluteE;
        if(absoluteE && !knownE)eOrigin=0;
        const value=words.E*state.units;
        state.e=absoluteE?value+eOrigin:state.e+value;
        if(!Number.isFinite(state.e))
          throw new Error("Extrusion coordinate exceeds preview limits");
        if(absoluteE)knownE=true;
      }
      continue;
    }
    // Pinned v2.5.0 GCodeProcessor records a scalar from M900 K,
    // M572 S and SET_PRESSURE_ADVANCE ADVANCE=. Its writer also emits
    // addressed variants. Record only the last explicit command value,
    // not a per-nozzle effective setting or a physical compensation.
    // The finite display bound is not a firmware safety range.
    const paCommand=/^(?:N\d+\s*)?(M900|M572|SET_PRESSURE_ADVANCE|M233)(?=[A-Z\s]|$)/.exec(line);
    if(paCommand){
      const args=line.slice(paCommand[0].length);
      let match=null;
      if(paCommand[1]==="M900"){
        // Native v2.5.0 reads K independently of its word position.
        // Accept both orders of the single bounded T selector. Keep
        // slot changes and arbitrary secondary K factors unsupported.
        match=/^\s*K\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]\d+)?)(?:\s*T\s*\d{1,3}|\s*L1000\s*M10)?\s*$/.exec(args)
          ?? /^\s*T\s*\d{1,3}\s*K\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]\d+)?)\s*$/.exec(args);
      }else if(paCommand[1]==="M572"){
        // Native reads S independently of D. A single drive selector
        // is supported in either order, not drive lists or dual values.
        match=/^\s*(?:D\s*\d{1,3}\s*)?S\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]\d+)?)\s*$/.exec(args)
          ?? /^\s*S\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]\d+)?)\s*D\s*\d{1,3}\s*$/.exec(args);
      }else if(paCommand[1]==="SET_PRESSURE_ADVANCE"){
        // Klipper permits ADVANCE, EXTRUDER and SMOOTH_TIME in any order.
        // Orca's preview records ADVANCE only. Validate the entire bounded
        // command; smoothing-only changes do not overwrite that scalar.
        const fields=new Map();
        const word=/\s+([A-Z_]+)\s*=\s*([^\s]+)/y;
        let offset=0,valid=true;
        while(args.slice(offset).trim()){
          word.lastIndex=offset;
          const field=word.exec(args);
          if(!field || fields.has(field[1]) ||
             !["ADVANCE","EXTRUDER","SMOOTH_TIME"].includes(field[1])){
            valid=false;
            break;
          }
          fields.set(field[1],field[2]);
          offset=word.lastIndex;
        }
        for(const [key,token] of fields){
          if(key==="EXTRUDER"){
            if(!/^EXTRUDER\d{0,3}$/.test(token))valid=false;
          }else{
            const value=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(token)?Number(token):NaN;
            if(!Number.isFinite(value)||value<0||
               value>(key==="SMOOTH_TIME"?0.2:1000))valid=false;
          }
        }
        if(!valid)lastPressureAdvanceCommand=null;
        else if(fields.has("ADVANCE"))lastPressureAdvanceCommand=Number(fields.get("ADVANCE"));
        continue;
      }
      if(match){
        const value=Number(match[1]);
        lastPressureAdvanceCommand=Number.isFinite(value)&&value>=0&&value<=1000?value:null;
      }else if(args.trim() || paCommand[1]==="M233"){
        // Unsupported addressing, alternate models, malformed values or
        // Repetier's distinct M233 model must not silently retain a value.
        lastPressureAdvanceCommand=null;
      }
      continue;
    }
    const m=/^(?:N\d+\s*)?(G\d+(?:\.\d+)?|M\d+|VM10[49])(?=[A-Z\s]|$)/.exec(line);
    // A parameter-only line inherits the last unambiguous G0/G1 motion,
    // including optional N line numbers and compact "X20E1" notation.
    // Never guess a modal arc, firmware macro, or unsupported coordinate form.
    const implicitWords=m?null:line.replace(/^N\d+\s*/,"");
    if(!m && (!modalLinear || !/^[XYZEF]/.test(implicitWords)))continue;
    let cmd=m?m[1]:modalLinear;
    const movementArgs=m?line.slice(m[0].length):implicitWords;
    // Accept leading-zero G-codes, e.g. G02/G03, without rewriting G90.1.
    if(/^G\d+$/.test(cmd))cmd="G"+String(Number(cmd.slice(1)));
    // Pinned Orca process_M104/VM104 and M109/VM109 track a filament
    // temperature setpoint (M109 gives R precedence over S).
    // Pinned GCodeProcessor.cpp:6671-6693 applies M109/VM109 R with T
    // to the addressed filament, rather than the current filament.
    // Only a previously established explicit selector can identify the
    // current diagnostic label. Never infer physical heater routing or
    // remember other filaments' temperatures across tool changes.
    // For S-only commands with T, the pinned processor uses the current
    // filament, while some firmware uses T as an address. Accept only the
    // intersection: an explicit T that matches the known active label.
    // Values are in Celsius independently of the linear unit mode.
    if(["M104","M109","VM104","VM109"].includes(cmd)){
      const wait=cmd.endsWith("109");
      const temp=parseMovementWords(movementArgs,1,false,true);
      if(temp===null || Object.keys(temp).some(key=>!(wait?"SRT":"ST").includes(key)) ||
         Object.entries(temp).some(([key,value])=>key==="T"
           ? !Number.isSafeInteger(value)||value<0||value>=255
           : value<0||value>1000)){
        commandedNozzleTempC=null;
      }else if("T" in temp){
        if(activeTool===null)commandedNozzleTempC=null;
        else if("R" in temp){
          if(temp.T===activeTool)commandedNozzleTempC=temp.R;
          // A valid R command addressed to another explicit filament does
          // not change the current context's commanded setpoint.
        }else if("S" in temp && temp.T===activeTool){
          commandedNozzleTempC=temp.S;
        }else{
          // Native S and firmware-addressed S can disagree for another
          // label. Do not infer a heater mapping or a current setpoint.
          commandedNozzleTempC=null;
        }
      }else if("R" in temp || "S" in temp){
        commandedNozzleTempC=temp.R??temp.S;
      }
      continue;
    }
    // Pinned Orca v2.5.0 process_M106 treats absent P or P1 as
    // part cooling; other P values do not affect that channel. M107
    // clears it. Only bounded S/P numeric words are interpreted here.
    // PWM is dimensionless, so G20 must not scale either parameter.
    // Pinned GCodeWriter.cpp:376-397 emits M140 S or M190 S.
    // Do not assume other dialects' addressed bed/heater or R forms.
    if(cmd==="M140"||cmd==="M190"){
      const bed=parseMovementWords(movementArgs,1);
      commandedBedTempC=bed!==null && Object.keys(bed).length===1 &&
        Object.hasOwn(bed,"S") && Number.isFinite(bed.S) &&
        bed.S>=0 && bed.S<=300 ? bed.S : null;
      continue;
    }
    // Pinned v2.5.0 GCodeWriter.cpp:400-419 emits M141 S and M191 S.
    // Auxiliary fan commands surrounding M191 are separate; do not infer heat.
    if(cmd==="M141"||cmd==="M191"){
      const chamber=parseMovementWords(movementArgs,1);
      commandedChamberTempC=chamber!==null && Object.keys(chamber).length===1 &&
        Object.hasOwn(chamber,"S") && Number.isFinite(chamber.S) &&
        chamber.S>=0 && chamber.S<=300 ? chamber.S : null;
      continue;
    }
    if(cmd==="M106"||cmd==="M107"){
      const fan=parseMovementWords(movementArgs,1);
      if(fan===null || Object.keys(fan).some(key=>!(cmd==="M106"?"SP":"P").includes(key)) ||
         ("P" in fan && (!Number.isSafeInteger(fan.P)||fan.P<0||fan.P>255)) ||
         ("S" in fan && (fan.S<0||fan.S>255))){
        commandedPartFanPercent=null;
        continue;
      }
      if(cmd==="M107")commandedPartFanPercent=0;
      else if(!("P" in fan)||fan.P===1)
        commandedPartFanPercent=("S" in fan?fan.S:255)*100/255;
      // Non-motion command: keep the current XYZ/E/F and modal G0/G1.
      continue;
    }
    if(cmd==="G28"){
      modalLinear=null;
      // G28 can home one or all axes. Do not invent a home coordinate or
      // draw a fictitious move from the pre-home position. Common "G28 X Y"
      // and "G28 X0 Y0" forms are recognized; unfamiliar flags (e.g. W)
      // conservatively invalidate all XYZ axes.
      const args=line.slice(m[0].length).replace(/\s+/g,"");
      const axes=args.match(/[XYZ]/g);
      const simple=args==="" || /^(?:[XYZ](?:0(?:\.0*)?)?)+$/.test(args);
      const affected=!simple || !axes?.length ? ["x","y","z"] :
        [...new Set(axes.map(axis=>axis.toLowerCase()))];
      for(const axis of affected)knownXYZ[axis]=false;
      continue;
    }
    if(cmd==="G53" || /^G(?:5[4-9]|59\.[123])$/.test(cmd)){
      modalLinear=null;
      // Machine (G53) and work coordinate systems (G54..G59.3) may have
      // firmware-defined offsets. A G53 G0/G1 machine-space move must never
      // be silently ignored while the next workspace path bridges its old
      // position. Treat both the move and a workspace switch as an unknown
      // XYZ discontinuity, not as printable/simulated machine motion.
      if(cmd==="G53"){
        const tail=line.slice(m[0].length);
        const machineMove=/^\s*G0?[01](?=[A-Z\s]|$)/.exec(tail);
        if(tail.trim()){
          const machineWords=machineMove
            ?parseMovementWords(tail.slice(machineMove[0].length),state.units)
            :null;
          // Rare machine-space moves can include an E change. Do not
          // accidentally label the next absolute E as deposition.
          if(machineWords===null || "E" in machineWords)knownE=false;
        }
      }
      for(const axis of ["x","y","z"])knownXYZ[axis]=false;
      skippedWorkspaceCommands++;
      continue;
    }
    // Pinned Orca process_M132 clears only named logical origin offsets.
    // This is not a physical home move and must not set a position known.
    // The native preview handles M132 without a flavor gate. Restrict the
    // supported forms to bare/zero axis flags; A/B are not mapped to E.
    if(cmd==="M132"){
      const args=movementArgs.replace(/\s+/g,"");
      if(!/^(?:[XYZEAB](?:0(?:\.0*)?)?)*$/.test(args)){
        // An opaque offset change makes the previous frame unreliable.
        modalLinear=null;
        for(const axis of ["x","y","z"])knownXYZ[axis]=false;
        knownE=false;
        skippedWorkspaceCommands++;
        continue;
      }
      for(const axis of ["X","Y","Z"])if(args.includes(axis))
        xyzOrigin[axis.toLowerCase()]=0;
      if(args.includes("E"))eOrigin=0;
      continue;
    }
    // Pinned Orca saves XYZ/E/F with Repetier M401 and restores them
    // with M402. Support a bare save and a bare or axis-flag restore
    // for an explicit Repetier caller. No physical restore path is drawn.
    if(cmd==="M401" && options.gcodeFlavor==="repetier"){
      repetierPositionCache=movementArgs.trim()==="" && knownXYZ.x &&
        knownXYZ.y && knownXYZ.z && knownE
        ? {x:state.x,y:state.y,z:state.z,e:state.e,
          feedrateMmMin:state.feedrateMmMin,toolId:activeTool}
        : null;
      continue;
    }
    if(cmd==="M402"){
      modalLinear=null;
      // A named XYZ subset restores only those axes; E and cached feed
      // are restored regardless. Limit this subset to unique bare flags.
      const flags=movementArgs.replace(/\s+/g,"");
      const validFlags=/^[XYZ]*$/.test(flags) && new Set(flags).size===flags.length;
      if(options.gcodeFlavor==="repetier" && validFlags &&
         repetierPositionCache && repetierPositionCache.toolId===activeTool){
        for(const axis of ["x","y","z"]){
          if(!flags || flags.includes(axis.toUpperCase())){
            state[axis]=repetierPositionCache[axis];
            knownXYZ[axis]=true;
          }
        }
        const {e,feedrateMmMin}=repetierPositionCache;
        Object.assign(state,{e,feedrateMmMin});
        knownE=true;
        // The native processor restores the position, not the logical
        // origin offsets. Count the undisplayed restore, not a fake stroke.
        skippedUnlocatedMotions++;
        continue;
      }
      // Unknown cache, other dialect, or unsupported flag/F form:
      // preserve the existing fail-closed coordinate-discontinuity guard.
      for(const axis of ["x","y","z"])knownXYZ[axis]=false;
      knownE=false;
      state.feedrateMmMin=null;
      skippedUnlocatedMotions++;
      continue;
    }
    if(cmd==="G90"){state.absoluteXYZ=true;continue;}
    if(cmd==="G91"){state.absoluteXYZ=false;continue;}
    if(cmd==="G90.1"){state.absoluteArcCenters=true;continue;}
    if(cmd==="G91.1"){state.absoluteArcCenters=false;continue;}
    if(cmd==="M82"){state.absoluteE=true;continue;}
    if(cmd==="M83"){state.absoluteE=false;continue;}
    if(cmd==="G20"){state.units=25.4;continue;}
    if(cmd==="G21"){state.units=1;continue;}
    if(["G17","G18","G19"].includes(cmd)){state.plane=cmd;continue;}
    const isArc=cmd==="G2"||cmd==="G3";
    // G4 is a non-modal dwell, not a movement-mode switch. Keeping the last
    // explicit G0/G1 lets a parameter-only move after a valid dwell render.
    // Reject opaque/invalid dwell words instead of inventing positioning.
    if(cmd==="G4"){
      const dwell=parseMovementWords(movementArgs,state.units);
      if(dwell!==null && Object.entries(dwell).every(([key,value])=>
          (key==="P"||key==="S") && value>=0))
        continue;
      modalLinear=null;
      if(/[XYZ]/.test(movementArgs)){
        knownXYZ.x=false;knownXYZ.y=false;knownXYZ.z=false;
      }
      if(/E/.test(movementArgs))knownE=false;
      skippedMalformedMotion++;
      continue;
    }
    // Firmware retract commands are dialect-dependent (G10 can also set
    // tool/work offsets). Accept only bare commands with explicit opt-in.
    // Pinned Orca v2.5.0 handles G10/G11 via profile-based E/F emulation
    // and G22/G23 as point events. Without that profile, record intent
    // only: do not invent filament distance, feedrate, or XYZ movement.
    if(options.firmwareRetractionCommands===true &&
       ["G10","G11","G22","G23"].includes(cmd) && movementArgs.trim()===""){
      if(!wiping && knownXYZ.x && knownXYZ.y && knownXYZ.z){
        if(![state.x,state.y,state.z].every(Number.isFinite) ||
           Math.max(Math.abs(state.x),Math.abs(state.y),Math.abs(state.z))>100_000)
          throw new Error("Toolpath coordinate exceeds preview limits");
        if(count+retractionEvents.length>=maxSegments)
          throw new Error("Toolpath too complex for this preview");
        retractionEvents.push({type:cmd==="G10"||cmd==="G22"?"retract":"unretract",
          x:state.x,y:state.y,z:state.z,commandedDeltaEMm:null,
          toolId:activeTool,sourceMotion:cmd,
          ...(options.includeSourceLine===true?{sourceLine}:{})});
      }
      // Non-modal metadata only; the explicit G-code E register and
      // commanded linear feedrate remain untouched.
      continue;
    }
    if(!isArc && !["G0","G1","G92"].includes(cmd)){
      if(cmd.startsWith("G")){
        modalLinear=null;
        // An unsupported G command with coordinate words may itself move the
        // tool. Discard the previous XYZ origin instead of drawing a phantom
        // connecting stroke when a later explicit G0/G1 resumes. Common
        // probing/gantry operations also move without explicit XYZ words.
        // G4 dwell and other non-motion G commands without XYZ are unaffected.
        if(/[XYZ]/.test(movementArgs) || /^G(?:5|29|30|32|34|35|38(?:\.\d+)?)$/.test(cmd)){
          knownXYZ.x=false;knownXYZ.y=false;knownXYZ.z=false;
        }
        // Opaque E changes cannot safely be classified as deposited material
        // until the next absolute E word or G92 E re-anchors the register.
        if(/E/.test(movementArgs))knownE=false;
      }
      continue;
    }
    if(isArc)modalLinear=null;
    else if(cmd==="G0"||cmd==="G1")modalLinear=cmd;
    const words=parseMovementWords(movementArgs,state.units,cmd==="G92");
    if(words===null){modalLinear=null;skippedMalformedMotion++;continue;}
    // Reject nonpositive or implausibly large F instead of displaying a
    // misleading commanded speed. Never mutate modal state on rejection.
    if("F" in words && (words.F<=0 || words.F>10_000_000)){
      modalLinear=null;skippedMalformedMotion++;continue;
    }
    // Never render a motion with auxiliary words that this read-only parser
    // does not interpret. In particular G2/G3 P can request extra arc turns;
    // silently ignoring P would display a plausible but wrong trajectory.
    // Arc endpoints still advance below, even when their path is omitted.
    // Native G92 recognizes unknown axes without treating an auxiliary-only
    // reset as a bare reset. Accept the bounded A/B subset only here;
    // apply any explicit XYZE words but do not map A/B onto E or XYZ.
    const allowedWords=cmd==="G92"?"XYZEAB":isArc?"XYZEIJKRF":"XYZEF";
    const unhandledWords=Object.keys(words).some(key=>!allowedWords.includes(key));
    if(unhandledWords && !isArc){modalLinear=null;skippedMalformedMotion++;continue;}
    if(cmd==="G92"){
      if(Object.keys(words).length===0){
        // Pinned desktop G92 without any axis names sets each origin to
        // the current position. Do not promote unknown axes to located.
        for(const axis of ["x","y","z"])if(knownXYZ[axis])xyzOrigin[axis]=state[axis];
        if(knownE)eOrigin=state.e;
        continue;
      }
      for(const axis of ["X","Y","Z","E"])if(axis in words){
        const lower=axis.toLowerCase();
        if(axis==="E"){
          if(!Number.isFinite(words.E))throw new Error("Extrusion coordinate exceeds preview limits");
          // Preserve the known native origin on explicit E resets; an
          // unknown tool/register instead starts a new diagnostic frame.
          if(!knownE)eOrigin=0;
          state.e=words.E;
          knownE=true;
        }else{
          if(!Number.isFinite(words[axis])||Math.abs(words[axis])>100_000)
            throw new Error("Toolpath coordinate exceeds preview limits");
          if(knownXYZ[lower]){
            xyzOrigin[lower]=state[lower]-words[axis];
          }else{
            // Retain the existing diagnostic re-anchor policy when the
            // prior point is unknown; no physical offset can be inferred.
            state[lower]=words[axis];
            xyzOrigin[lower]=0;
            knownXYZ[lower]=true;
          }
        }
      }
      continue;
    }
    if("F" in words)state.feedrateMmMin=words.F;
    const start={...state};
    const wasLocated=knownXYZ.x&&knownXYZ.y&&knownXYZ.z;
    const wasEKnown=knownE;
    // Pinned Orca v2.5.0 combines global G91 with local M83 for E.
    // G90 restores the local E mode; a relative move must not re-anchor E.
    const absoluteE=state.absoluteXYZ&&state.absoluteE;
    for(const axis of ["X","Y","Z","E"]){
      if(!(axis in words))continue;
      const lower=axis.toLowerCase();
      const absolute=axis==="E"?absoluteE:state.absoluteXYZ;
      if(axis!=="E" && absolute && !knownXYZ[lower])xyzOrigin[lower]=0;
      if(axis==="E" && absolute && !knownE)eOrigin=0;
      state[lower]=absolute
        ? words[axis]+(axis==="E"?eOrigin:xyzOrigin[lower])
        : state[lower]+words[axis];
      if(axis==="E" && absolute)knownE=true;
      if(axis!=="E" && absolute)knownXYZ[lower]=true;
    }
    if(![state.x,state.y,state.z,state.e].every(Number.isFinite) ||
       Math.max(Math.abs(state.x),Math.abs(state.y),Math.abs(state.z))>100_000)
      throw new Error("Toolpath coordinate exceeds preview limits");
    // A relative-E word has its own signed commanded delta even if an
    // earlier tool change made the absolute E origin unknowable.
    // Use the commanded relative E word itself: subtracting two large
    // absolute registers can round a valid relative increment to zero.
    // Absolute deltas can overflow even when both endpoint registers are
    // finite; refuse that diagnostic rather than publishing infinite E.
    const deltaE=!("E" in words)?0:absoluteE
      ? (wasEKnown?state.e-start.e:0) : words.E;
    if(!Number.isFinite(deltaE))
      throw new Error("Extrusion delta exceeds preview limits");
    const extrusion=!wiping&&deltaE>1e-7;
    // After homing, even a numerically finite prior coordinate is stale.
    // The first absolute re-anchor has an unknown starting point: do not
    // invent travel/deposition geometry across that discontinuity.
    if(!wasLocated || !knownXYZ.x || !knownXYZ.y || !knownXYZ.z){
      if(isArc)skippedArcs++;
      else if(["X","Y","Z"].some(axis=>axis in words))skippedUnlocatedMotions++;
      continue;
    }
    // The first absolute-E command after an opaque machine-space extrusion
    // re-establishes the value, but its signed delta is unknowable. Do not
    // misclassify that stroke as travel or extrusion.
    if("E" in words && !wasEKnown && absoluteE){
      skippedUnlocatedMotions++;
      continue;
    }
    // Plane axes follow a right-handed basis: XY (+Z), ZX (+Y), YZ (+X).
    // This preserves G2/G3 handedness when looking along each plane normal.
    // Unrelated center words fail closed rather than producing a false arc.
    const plane=state.plane==="G18"
      ? {u:"z",v:"x",w:"y",offsetU:"K",offsetV:"I"}
      : state.plane==="G19"
      ? {u:"y",v:"z",w:"x",offsetU:"J",offsetV:"K"}
      : {u:"x",v:"y",w:"z",offsetU:"I",offsetV:"J"};
    const unexpectedCenter=["I","J","K"].some(key=>
      key in words && key!==plane.offsetU && key!==plane.offsetV);
    if(isArc && (unhandledWords||unexpectedCenter)){skippedArcs++;continue;}
    if(!isArc){
      const movedXY=Math.abs(state.x-start.x)>EPS||Math.abs(state.y-start.y)>EPS;
      // Pinned Orca v2.5.0 GCodeProcessor::process_G1 classifies a
      // Z-only move with positive E as Travel, not Extrude. Keep the
      // modal E update above, but exclude it from deposited-path counts
      // and the linear deposition witness. Sloped XY moves still qualify.
      const depositedXY=extrusion&&movedXY;
      if(movedXY||Math.abs(state.z-start.z)>EPS)
        append(start.x,start.y,state.x,state.y,start.z,state.z,depositedXY,
          state.z,depositedXY?deltaE:0,cmd);
      else if(!wiping && Math.abs(deltaE)>1e-7){
        // Only located linear moves with a known signed E delta reach here.
        // Share the geometry budget so E-only commands cannot allocate an
        // unbounded separate event list. Do not create empty preview layers.
        if(count+retractionEvents.length>=maxSegments)
          throw new Error("Toolpath too complex for this preview");
        retractionEvents.push({type:deltaE<0?"retract":"unretract",
          x:state.x,y:state.y,z:state.z,commandedDeltaEMm:deltaE,
          toolId:activeTool,sourceMotion:cmd,
          ...(options.includeSourceLine===true?{sourceLine}:{})});
      }
      continue;
    }
    // R is signed: positive selects the minor arc, negative the major arc.
    // A centered full circle is valid; a radius-only full circle is ambiguous.
    const {u,v,w,offsetU,offsetV}=plane;
    const u0=start[u],v0=start[v],u1=state[u],v1=state[v];
    const hasRadius="R" in words;
    const hasCenter=offsetU in words||offsetV in words;
    if(hasRadius===hasCenter){skippedArcs++;continue;}
    let cu,cv;
    if(hasRadius){
      const du=u1-u0,dv=v1-v0;
      const chord=Math.hypot(du,dv),radius=Math.abs(words.R);
      if(!Number.isFinite(radius)||radius<EPS||chord<EPS||chord>2*radius+1e-7){
        skippedArcs++;continue;
      }
      const h2=radius*radius-chord*chord/4;
      if(h2< -1e-7){skippedArcs++;continue;}
      const h=Math.sqrt(Math.max(0,h2));
      const mu=(u0+u1)/2,mv=(v0+v1)/2;
      const ou=-dv*h/chord,ov=du*h/chord;
      const candidates=[[mu+ou,mv+ov],[mu-ou,mv-ov]].map(([a,b])=>{
        const from=Math.atan2(v0-b,u0-a),to=Math.atan2(v1-b,u1-a);
        const sweep=cmd==="G3"?((to-from)%TAU+TAU)%TAU:
          -((from-to)%TAU+TAU)%TAU;
        return {a,b,sweep};
      });
      const selected=candidates.find(c=>words.R<0
        ? Math.abs(c.sweep)>Math.PI+1e-7
        : Math.abs(c.sweep)>EPS&&Math.abs(c.sweep)<=Math.PI+1e-7);
      if(!selected){skippedArcs++;continue;}
      cu=selected.a;cv=selected.b;
    }else{
      cu=state.absoluteArcCenters?(offsetU in words?words[offsetU]+xyzOrigin[u]:u0):u0+(words[offsetU]??0);
      cv=state.absoluteArcCenters?(offsetV in words?words[offsetV]+xyzOrigin[v]:v0):v0+(words[offsetV]??0);
    }
    const r0=Math.hypot(u0-cu,v0-cv),r1=Math.hypot(u1-cu,v1-cv);
    if(!Number.isFinite(r0)||!Number.isFinite(r1)||r0<EPS||
       Math.abs(r0-r1)>Math.max(0.05,r0*0.001)){
      skippedArcs++;continue;
    }
    const a0=Math.atan2(v0-cv,u0-cu),a1=Math.atan2(v1-cv,u1-cu);
    let sweep=cmd==="G3"?((a1-a0)%TAU+TAU)%TAU:-((a0-a1)%TAU+TAU)%TAU;
    const fullCircle=Math.hypot(u1-u0,v1-v0)<1e-7;
    if(Math.abs(sweep)<1e-9 && fullCircle)sweep=cmd==="G3"?TAU:-TAU;
    if(Math.abs(sweep)<1e-9){skippedArcs++;continue;}
    // Bound segment count and retain true 3D coordinates, including the
    // third-axis interpolation of vertical-plane helices.
    const steps=Math.ceil(Math.max(Math.abs(sweep)*r0,Math.abs(sweep)/(Math.PI/18)));
    if(steps>4096){skippedArcs++;continue;}
    let previous={x:start.x,y:start.y,z:start.z};
    for(let i=1;i<=steps;i++){
      const a=a0+sweep*i/steps;
      const point={x:start.x,y:start.y,z:start.z};
      point[u]=i===steps?u1:cu+r0*Math.cos(a);
      point[v]=i===steps?v1:cv+r0*Math.sin(a);
      point[w]=i===steps?state[w]:start[w]+(state[w]-start[w])*i/steps;
      // Keep existing 2D layer-picker semantics (group by destination Z).
      append(previous.x,previous.y,point.x,point.y,previous.z,point.z,extrusion,state.z,null,cmd);
      previous=point;
    }
    renderedArcs++;
  }
  const layers=[...byZ.values()].sort((a,b)=>a.z-b.z);
  return {layers,retractionEvents,flowEstimateEnabled,segments:count,extrusions:deposited,travels,renderedArcs,skippedArcs,skippedMalformedMotion,skippedUnlocatedMotions,skippedWorkspaceCommands,
    selectedToolIds:[...selectedTools].sort((a,b)=>a-b),
    extrusionSegmentsByTool:Object.fromEntries([...extrusionsByTool].map(([id,n])=>[id===null?"unselected":String(id),n])),
    extrusionSegmentsByFeature:Object.fromEntries([...extrusionsByFeature].map(([name,n])=>[name===null?"unclassified":name,n]))};
}
