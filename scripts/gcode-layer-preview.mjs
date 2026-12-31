import {createThreeDToolpathPreview} from "./gcode-3d-preview.mjs";
import {parseGcodeToolpaths,isPlanarLayerSegment} from "./gcode-preview-parser.mjs";
import {gcodeSelectorColor} from "./gcode-tool-colors.mjs";
import {ALL_GCODE_PATHS,gcodeFeatureOptions,visibleGcodeSegment,gcodePathKind,GCODE_WIPE_COLOR,groupRetractionEvents,visibleRetractionEvent,RETRACTION_COLORS,gcodeLayerCommandLines,gcodeCommandEndpoint,canPlayGcodeLayersInOrder} from "./gcode-feature-filter.mjs";

// 2D, per-Z-layer read-only toolpath viewer for the isolated development lab.
// Does not pretend to be the native OrcaSlicer 3D G-code Preview.
export function createLayerPreview(container) {
  const section=document.createElement("section");
  section.className="gcode-layer-preview";
  section.hidden=true;
  section.innerHTML=`
    <h3>G-code layer preview (experimental 2D)</h3>
    <div class="gcode-layer-controls">
      <label>Layer <input type="range" min="0" max="0" step="1" value="0" id="lab-layer-range"></label>
      <output id="lab-layer-info"></output>
      <label>Path type <select id="lab-feature-filter" aria-label="G-code path type"></select></label>
      <label>2D / 3D command prefix <input type="range" min="0" max="0" step="1" value="0" id="lab-command-prefix" disabled></label>
      <button type="button" id="lab-command-playback" disabled>Play command prefix</button>
      <label>Playback rate <select id="lab-command-playback-rate" disabled><option value="1">1 command/s</option><option value="5" selected>5 commands/s</option><option value="10">10 commands/s</option></select></label>
      <label><input type="checkbox" id="lab-command-playback-across" disabled> Continue to next Z (ordered groups only)</label>
      <output id="lab-command-prefix-info"></output>
      <output id="lab-command-endpoint" aria-label="Represented command endpoint"></output>
      <label><input type="checkbox" id="lab-command-endpoint-marker"> Show 2D / 3D endpoint markers</label>
    </div>
    <canvas id="lab-toolpath-canvas" width="360" height="360" role="img" aria-label="Generated G-code extrusion and travel toolpaths by layer"></canvas>
    <p id="lab-preview-stats"></p>
    <p>Type filtering is based only on explicit ;TYPE: or ;FEATURE: G-code comments, not independently verified native feature classes. A selected deposition type hides travels in both views. Choose Travel paths to inspect non-deposition, non-wipe moves alone; vertical travel remains 3D only. Extrusion is orange for one/unknown T selector; multiple T selectors use distinct colors. Gray dashed: travel. Magenta: explicitly tagged wipe paths. Red/blue: stationary retract/unretract points, selectable separately; coincident markers may overlap. Colors identify G-code T numbers, not actual filament colors or physical nozzles. The 2D frame is fixed to the whole drawable project while switching layers, path types or command prefixes. The optional shared prefix counts represented source commands assigned to this destination Z; arc chords stay together. It resets to full on layer change, is not elapsed time or complete G-code execution, and leaves earlier visible 3D layers complete. Optional playback advances one represented command per timer tick at a nominal 1, 5 or 10 commands/s (default 5) at the selected Z only. Changing rate pauses at the current prefix; new data and clear reset the rate. Playback pauses at the end and restarts from zero if already complete. Optional continuation advances to the next Z only when all represented destination-Z groups have strictly increasing, non-overlapping source-line ranges; the boundary displays a zero prefix for one tick. It starts at the selected Z, not necessarily the first. Interleaved groups (such as Z hops) disable continuation. It does not estimate print time. The endpoint readout is the last represented command at this Z before path filtering, not a measured nozzle position or a full firmware simulation. The optional cyan markers indicate only this endpoint, independently of path filtering: a 2D ring within the fixed planar frame and a screen-sized 3D point at XYZ (even through other paths). They do not flatten nonplanar paths or model physical nozzle geometry. Only paths lying entirely at the selected Z are drawn in 2D; sloped and vertical-plane paths are shown in 3D only, never flattened into false horizontal toolpaths. Bounded G17/G18/G19 arcs are approximated in 3D; invalid arcs and firmware macros are omitted. Part fan percentages are explicit G-code PWM commands, not measured speed or airflow. Bed setpoints come only from unaddressed M140/M190 S commands; zero is distinct from unknown, and neither is measured bed heat. PA is the last parsed command value (any target), not the effective value for the current nozzle or filament. Global flow override is the last explicit unaddressed M221 S percentage, not actual throughput or a correction to plotted E. Scalar acceleration is the last explicit M204 S command only, not effective acceleration, a firmware limit or a time estimate. Width and height are explicit slicer comment annotations, not measured or inferred bead geometry. Diagnostic only.</p>
  `;
  container.appendChild(section);
  const threeD=createThreeDToolpathPreview(container,{
    onLayerChange(index) {
      slider.value=String(index);
      selectCommandLayer(index);
      render(index);
    },
  });
  const canvas=section.querySelector("canvas");
  const slider=section.querySelector("#lab-layer-range");
  const info=section.querySelector("#lab-layer-info");
  const commandSlider=section.querySelector("#lab-command-prefix");
  const commandInfo=section.querySelector("#lab-command-prefix-info");
  const playbackButton=section.querySelector("#lab-command-playback");
  const playbackRate=section.querySelector("#lab-command-playback-rate");
  const playbackAcross=section.querySelector("#lab-command-playback-across");
  const endpointInfo=section.querySelector("#lab-command-endpoint");
  const endpointMarker=section.querySelector("#lab-command-endpoint-marker");
  const stats=section.querySelector("#lab-preview-stats");
  const featureSelect=section.querySelector("#lab-feature-filter");
  const ctx=canvas.getContext("2d");
  let parsed=null,eventGroups=null,frameBounds=null,commandLines=null;
  // One pending timer at most; never infer physical time from source lines.
  let playbackTimer=null,playing=false;
  const playbackDelay=()=>playbackRate.value==="1"?1000:playbackRate.value==="10"?100:200;
  function stopPlayback(){
    if(playbackTimer!==null)clearTimeout(playbackTimer);
    playbackTimer=null;
    playing=false;
    playbackButton.textContent="Play command prefix";
    playbackButton.disabled=commandSlider.disabled;
    playbackRate.disabled=commandSlider.disabled;
  }
  function applyCommandPrefix(){
    render(Number(slider.value));
    const prefix=Number(commandSlider.value);
    const cutoff=commandLines===null||prefix===commandLines.length?Infinity:prefix===0?0:commandLines[prefix-1];
    threeD.selectCommandCutoff(cutoff);
  }
  function schedulePlayback(){
    playbackTimer=setTimeout(()=>{
      playbackTimer=null;
      if(!playing||!section.isConnected||section.hidden||!commandLines?.length){
        stopPlayback();
        return;
      }
      if(Number(commandSlider.value)>=commandLines.length){
        if(!hasNextPlaybackLayer()){stopPlayback();return;}
        const next=Number(slider.value)+1;
        slider.value=String(next);
        selectCommandLayer(next,{continuePlayback:true});
        commandSlider.value="0";
        threeD.selectLayer(next);
        applyCommandPrefix();
      }else{
        commandSlider.value=String(Number(commandSlider.value)+1);
        applyCommandPrefix();
      }
      if(Number(commandSlider.value)>=commandLines.length&&!hasNextPlaybackLayer())stopPlayback();
      else schedulePlayback();
    },playbackDelay());
  }
  function hasNextPlaybackLayer(){
    return playbackAcross.checked&&!playbackAcross.disabled&&Number(slider.value)<parsed.layers.length-1;
  }
  function selectCommandLayer(index,{continuePlayback=false}={}){
    const layer=parsed?.layers[index];
    commandLines=layer?gcodeLayerCommandLines(layer,eventGroups.byZ.get(layer.z)??[]):null;
    commandSlider.max=String(commandLines?.length??0);
    commandSlider.value=commandSlider.max;
    commandSlider.disabled=!commandLines?.length;
    if(!continuePlayback)stopPlayback();
  }
  let selectedFeature=ALL_GCODE_PATHS;
  // Frame the complete drawable 2D project once. Layer and feature
  // selection must not change the mapping from millimeters to pixels.
  function computeFrameBounds(data,groups) {
    const bounds={minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity};
    const add=(x,y)=>{
      bounds.minX=Math.min(bounds.minX,x);bounds.maxX=Math.max(bounds.maxX,x);
      bounds.minY=Math.min(bounds.minY,y);bounds.maxY=Math.max(bounds.maxY,y);
    };
    for(const layer of data.layers){
      for(const segment of layer.segments){
        if(!isPlanarLayerSegment(segment,layer.z))continue;
        add(segment.x1,segment.y1);add(segment.x2,segment.y2);
      }
      for(const point of groups.byZ.get(layer.z)??[])add(point.x,point.y);
    }
    return bounds;
  }
  function render(index,paintMarker=false) {
    if(!parsed)return;
    const layer=parsed.layers[index];
    if(!layer)return;
    const w=canvas.width,h=canvas.height;
    ctx.fillStyle="#171d24";
    ctx.fillRect(0,0,w,h);
    const prefix=Number(commandSlider.value);
    const cutoff=commandLines===null?Infinity:prefix===0?0:commandLines[prefix-1];
    const withinPrefix=record=>commandLines===null||record.sourceLine<=cutoff;
    commandInfo.textContent=commandLines===null?"Source command order unavailable":
      `${prefix}/${commandLines.length} represented commands at this Z (before path filtering; shared with 3D)`;
    const endpoint=commandLines&&prefix>0
      ?gcodeCommandEndpoint(layer,eventGroups.byZ.get(layer.z)??[],cutoff):null;
    threeD.setEndpointMarker(endpointMarker.checked?endpoint:null,{paint:paintMarker});
    endpointInfo.textContent=endpoint
      ?`Represented line ${cutoff} endpoint · X ${endpoint[0].toFixed(3)} Y ${endpoint[1].toFixed(3)} Z ${endpoint[2].toFixed(3)} mm`
      :"Represented command endpoint unavailable";
    const eligible=layer.segments.filter(segment=>withinPrefix(segment)&&visibleGcodeSegment(segment,selectedFeature));
    const visible=eligible.filter(segment=>isPlanarLayerSegment(segment,layer.z));
    const points=(eventGroups.byZ.get(layer.z)??[]).filter(e=>withinPrefix(e)&&visibleRetractionEvent(e,selectedFeature));
    canvas.dataset.retractionEventCount=String(points.length);
    const nonPlanarCount=eligible.length-visible.length;
    const omittedInfo=nonPlanarCount?` · ${nonPlanarCount} nonplanar paths in 3D only`:"";
    const bounds=frameBounds;
    const dx=Math.max(bounds.maxX-bounds.minX,1);
    const dy=Math.max(bounds.maxY-bounds.minY,1);
    const scale=Math.min((w-30)/dx,(h-30)/dy);
    const mapX=x=>(w-dx*scale)/2+(x-bounds.minX)*scale;
    const mapY=y=>h-((h-dy*scale)/2+(y-bounds.minY)*scale);
    // Keep the marker separate from path counts, feature filtering and framing.
    // Never clamp a point outside the drawable frame to a misleading position.
    const drawEndpoint=()=>{
      if(!endpointMarker.checked||!endpoint)return;
      const x=mapX(endpoint[0]),y=mapY(endpoint[1]);
      if(!Number.isFinite(x)||!Number.isFinite(y)||x<7||x>w-7||y<7||y>h-7)return;
      ctx.save();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(x,y,5,0,Math.PI*2);
      ctx.lineWidth=4;
      ctx.strokeStyle="#171d24";ctx.stroke();
      ctx.lineWidth=2;
      ctx.strokeStyle="#00e5ff";ctx.stroke();
      ctx.restore();
    };
    if(visible.length===0&&points.length===0){
      info.textContent=`${index+1}/${parsed.layers.length} · Z=${layer.z.toFixed(3)} mm · no matching planar paths${omittedInfo}`;
      canvas.dataset.segmentCount="0";
      canvas.dataset.wipeSegmentCount="0";
      drawEndpoint();
      return;
    }

    ctx.lineWidth=1.25;
    // Keep travel on one dashed pass. Multi-material labels color only
    // extrusion paths, without interpreting vendor tool-change macros.
    const multi=parsed.selectedToolIds.length>1;
    const selected=multi?[null,...parsed.selectedToolIds]:[null];
    ctx.beginPath();
    ctx.strokeStyle="#718399";
    ctx.setLineDash([3,3]);
    for(const segment of visible){
      if(gcodePathKind(segment)!=="travel")continue;
      ctx.moveTo(mapX(segment.x1),mapY(segment.y1));
      ctx.lineTo(mapX(segment.x2),mapY(segment.y2));
    }
    ctx.stroke();
    ctx.setLineDash([]);
    for(const toolId of selected){
      ctx.beginPath();
      ctx.strokeStyle=gcodeSelectorColor(toolId,multi);
      for(const segment of visible){
        if(gcodePathKind(segment)!=="extrusion" || (multi&&segment.toolId!==toolId))continue;
        ctx.moveTo(mapX(segment.x1),mapY(segment.y1));
        ctx.lineTo(mapX(segment.x2),mapY(segment.y2));
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.strokeStyle=GCODE_WIPE_COLOR;
    for(const segment of visible){
      if(gcodePathKind(segment)!=="wipe")continue;
      ctx.moveTo(mapX(segment.x1),mapY(segment.y1));
      ctx.lineTo(mapX(segment.x2),mapY(segment.y2));
    }
    ctx.stroke();
    canvas.dataset.wipeSegmentCount=String(visible.filter(s=>gcodePathKind(s)==="wipe").length);
    for(const point of points){
      ctx.beginPath();ctx.fillStyle=RETRACTION_COLORS[point.type];
      ctx.arc(mapX(point.x),mapY(point.y),3,0,Math.PI*2);ctx.fill();
    }
    drawEndpoint();
    // F is the commanded modal G-code feedrate. Acceleration, cooling,
    // firmware limits and real elapsed speed cannot be inferred here.
    // Avoid spreading an untrusted large layer into Math.min/Math.max:
    // a 200k-segment diagnostic may otherwise exceed the JS argument limit.
    let minFeed=Infinity,maxFeed=-Infinity;
    for(const segment of visible){
      if(!segment.extrusion || !Number.isFinite(segment.feedrateMmMin) ||
         segment.feedrateMmMin<=0)continue;
      const mmPerSecond=segment.feedrateMmMin/60;
      minFeed=Math.min(minFeed,mmPerSecond);
      maxFeed=Math.max(maxFeed,mmPerSecond);
    }
    const feedInfo=Number.isFinite(minFeed)
      ? ` · commanded F ${minFeed.toFixed(1)}–${maxFeed.toFixed(1)} mm/s`
      : " · commanded F unavailable";
    // Show only explicit command witnesses on visible planar extrusion.
    // Unknown strokes are reported separately, never interpreted as 0%.
    let minFan=Infinity,maxFan=-Infinity,unknownFan=0;
    for(const segment of visible){
      if(!segment.extrusion)continue;
      const fan=segment.commandedPartFanPercent;
      if(!Number.isFinite(fan)||fan<0||fan>100){unknownFan++;continue;}
      minFan=Math.min(minFan,fan);
      maxFan=Math.max(maxFan,fan);
    }
    const fanInfo=Number.isFinite(minFan)
      ? ` · commanded part fan ${minFan.toFixed(1)}–${maxFan.toFixed(1)}%${unknownFan?` (${unknownFan} unknown)`:""}`
      : " · commanded part fan unavailable";
    let minTemp=Infinity,maxTemp=-Infinity,unknownTemp=0;
    for(const segment of visible){
      if(!segment.extrusion)continue;
      const temp=segment.commandedNozzleTempC;
      if(!Number.isFinite(temp)||temp<0||temp>1000){unknownTemp++;continue;}
      minTemp=Math.min(minTemp,temp);maxTemp=Math.max(maxTemp,temp);
    }
    const tempInfo=Number.isFinite(minTemp)
      ? ` · commanded nozzle setpoint ${minTemp.toFixed(1)}–${maxTemp.toFixed(1)} °C${unknownTemp?` (${unknownTemp} unknown)`:""}`
      : " · commanded nozzle setpoint unavailable";
    // Bed setpoint is a separate command witness, not measured bed heat.
    let minBed=Infinity,maxBed=-Infinity,unknownBed=0;
    for(const segment of visible){
      if(!segment.extrusion)continue;
      const bed=segment.commandedBedTempC;
      if(!Number.isFinite(bed)||bed<0||bed>300){unknownBed++;continue;}
      minBed=Math.min(minBed,bed);maxBed=Math.max(maxBed,bed);
    }
    const bedInfo=Number.isFinite(minBed)
      ? ` · commanded bed setpoint ${minBed.toFixed(1)}–${maxBed.toFixed(1)} °C${unknownBed?` (${unknownBed} unknown)`:""}`
      : " · commanded bed setpoint unavailable";
    let minChamber=Infinity,maxChamber=-Infinity,unknownChamber=0;
    for(const segment of visible){
      if(!segment.extrusion)continue;
      const chamber=segment.commandedChamberTempC;
      if(!Number.isFinite(chamber)||chamber<0||chamber>300){unknownChamber++;continue;}
      minChamber=Math.min(minChamber,chamber);maxChamber=Math.max(maxChamber,chamber);
    }
    const chamberInfo=Number.isFinite(minChamber)
      ? ` · commanded chamber setpoint ${minChamber.toFixed(1)}–${maxChamber.toFixed(1)} °C${unknownChamber?` (${unknownChamber} unknown)`:""}`
      : " · commanded chamber setpoint unavailable";
    let minPA=Infinity,maxPA=-Infinity,unknownPA=0;
    for(const segment of visible){
      if(!segment.extrusion)continue;
      const pa=segment.lastPressureAdvanceCommand;
      if(!Number.isFinite(pa)||pa<0||pa>1000){unknownPA++;continue;}
      minPA=Math.min(minPA,pa);
      maxPA=Math.max(maxPA,pa);
    }
    const paInfo=Number.isFinite(minPA)
      ? ` · last PA command (any target) ${minPA}–${maxPA}${unknownPA?` (${unknownPA} unknown)`:""}`
      : " · last PA command unavailable";
    // Explicit global M221 S witness, independent of nominal linear-E flow.
    let minOverride=Infinity,maxOverride=-Infinity,unknownOverride=0;
    for(const segment of visible){
      if(!segment.extrusion)continue;
      const v=segment.lastGlobalFlowOverridePercent;
      if(!Number.isFinite(v)||v<0||v>1000){unknownOverride++;continue;}
      minOverride=Math.min(minOverride,v);maxOverride=Math.max(maxOverride,v);
    }
    const overrideInfo=Number.isFinite(minOverride)
      ? ` · last global M221 S override ${minOverride}–${maxOverride}%${unknownOverride?` (${unknownOverride} unknown)`:""}`
      : " · global M221 S override unavailable";
    let minAccel=Infinity,maxAccel=-Infinity,unknownAccel=0;
    for(const segment of visible){
      if(!segment.extrusion)continue;
      const v=segment.lastScalarAccelerationCommandMmS2;
      if(!Number.isFinite(v)||v<=0||v>1_000_000){unknownAccel++;continue;}
      minAccel=Math.min(minAccel,v);maxAccel=Math.max(maxAccel,v);
    }
    const accelInfo=Number.isFinite(minAccel)
      ? ` · last scalar M204 S ${minAccel}–${maxAccel} mm/s²${unknownAccel?` (${unknownAccel} unknown)`:""}`
      : " · scalar M204 S unavailable";
    // Explicit annotations only, independently summarize each dimension.
    function dimensionInfo(key,label){
      let min=Infinity,max=-Infinity,unknown=0;
      for(const segment of visible){
        if(!segment.extrusion)continue;
        const v=segment[key];
        if(!Number.isFinite(v)||v<=0||v>100){unknown++;continue;}
        min=Math.min(min,v);max=Math.max(max,v);
      }
      return Number.isFinite(min)
        ? ` · annotated ${label} ${min}–${max} mm${unknown?` (${unknown} unknown)`:""}`
        : ` · annotated ${label} unavailable`;
    }
    const widthInfo=dimensionInfo("annotatedWidthMm","line width");
    const heightInfo=dimensionInfo("annotatedHeightMm","layer height");
    // Only show the opt-in estimate; never imply actual nozzle throughput.
    let flowInfo="";
    if(parsed.flowEstimateEnabled===true){
      let min=Infinity,max=-Infinity,unknown=0;
      for(const segment of visible){
        if(!segment.extrusion)continue;
        const v=segment.estimatedCommandedFlowMm3S;
        if(!Number.isFinite(v)||v<=0){unknown++;continue;}
        min=Math.min(min,v);max=Math.max(max,v);
      }
      flowInfo=Number.isFinite(min)
        ? ` · nominal linear-E flow ${min.toFixed(3)}–${max.toFixed(3)} mm³/s (assumed diameter; ${unknown} unknown)`
        : " · nominal linear-E flow unavailable";
    }
    info.textContent=`${index+1}/${parsed.layers.length} · Z=${layer.z.toFixed(3)} mm · ${visible.length} planar segments · ${points.length} retract/unretract points${feedInfo}${fanInfo}${tempInfo}${bedInfo}${chamberInfo}${paInfo}${overrideInfo}${accelInfo}${widthInfo}${heightInfo}${flowInfo}${omittedInfo}`;
    canvas.dataset.segmentCount=String(visible.length);
  }
  slider.addEventListener("input",()=>{
    const index=Number(slider.value);
    selectCommandLayer(index);
    render(index);
    threeD.selectLayer(index);
  });
  commandSlider.addEventListener("input",()=>{
    stopPlayback();
    applyCommandPrefix();
  });
  playbackAcross.addEventListener("change",()=>stopPlayback());
  playbackRate.addEventListener("change",()=>{
    stopPlayback();
    if(!["1","5","10"].includes(playbackRate.value))playbackRate.value="5";
  });
  playbackButton.addEventListener("click",()=>{
    if(playing){stopPlayback();return;}
    if(commandSlider.disabled||!commandLines?.length||section.hidden||!section.isConnected)return;
    if(Number(commandSlider.value)>=commandLines.length){
      commandSlider.value="0";
      applyCommandPrefix();
    }
    playing=true;
    playbackButton.textContent="Pause command prefix";
    schedulePlayback();
  });
  endpointMarker.addEventListener("change",()=>render(Number(slider.value),true));
  featureSelect.addEventListener("change",()=>{
    if(!parsed)return;
    stopPlayback();
    selectedFeature=featureSelect.value;
    render(Number(slider.value));
    threeD.show(parsed,{featureFilter:selectedFeature,preserveView:true});
  });
  return {
    show(gcode, options={}) {
      stopPlayback();
      return this.showParsed(parseGcodeToolpaths(gcode,{...options,includeSourceLine:true}));
    },
    // Only accept data from the shared bounded parser, not arbitrary files.
    showParsed(data) {
      stopPlayback();
      playbackRate.value="5";
      playbackAcross.checked=false;playbackAcross.disabled=true;
      parsed=data;
      if(!Array.isArray(parsed?.layers)||!parsed.layers.length||!parsed.extrusions||
         !Number.isSafeInteger(parsed.segments)||parsed.segments>200_000) {
        section.hidden=true;
        throw new Error("No drawable linear extrusion toolpaths in G-code");
      }
      eventGroups=groupRetractionEvents(parsed);
      playbackAcross.disabled=!canPlayGcodeLayersInOrder(parsed,eventGroups);
      frameBounds=computeFrameBounds(parsed,eventGroups);
      selectedFeature=ALL_GCODE_PATHS;
      endpointMarker.checked=false;
      featureSelect.replaceChildren();
      for(const choice of gcodeFeatureOptions(parsed)){
        const option=document.createElement("option");
        option.value=choice.value;
        option.textContent=choice.label+" ("+choice.count+")";
        featureSelect.appendChild(option);
      }
      featureSelect.value=ALL_GCODE_PATHS;
      featureSelect.disabled=featureSelect.options.length<=1;
      slider.max=String(parsed.layers.length-1);
      slider.value=String(parsed.layers.length-1);
      const selectors=parsed.selectedToolIds.length>1?` · T selectors: ${parsed.selectedToolIds.map(id=>"T"+id).join(", ")}`:"";
      stats.textContent=`${parsed.layers.length} Z levels · ${parsed.extrusions} extrusion segments · ${parsed.travels} travel segments · ${parsed.renderedArcs} approximated 3D arcs · ${parsed.skippedArcs} unsupported arcs · ${parsed.skippedMalformedMotion} malformed motion commands omitted · ${eventGroups.omitted} point events without matching Z omitted${selectors}`;
      section.hidden=false;
      selectCommandLayer(Number(slider.value));
      render(Number(slider.value));
      threeD.show(parsed);
      return parsed;
    },
    clear() {parsed=null;eventGroups=null;frameBounds=null;commandLines=null;commandSlider.disabled=true;commandSlider.max=commandSlider.value="0";playbackRate.value="5";playbackAcross.checked=false;playbackAcross.disabled=true;stopPlayback();commandInfo.textContent="";endpointInfo.textContent="";endpointMarker.checked=false;ctx.clearRect(0,0,canvas.width,canvas.height);canvas.dataset.retractionEventCount="0";selectedFeature=ALL_GCODE_PATHS;section.hidden=true;canvas.dataset.segmentCount="0";canvas.dataset.wipeSegmentCount="0";threeD.clear();},
  };
}
