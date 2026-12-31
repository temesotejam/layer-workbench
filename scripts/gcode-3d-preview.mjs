import * as THREE from "three";
import {OrbitControls} from "three/addons/controls/OrbitControls.js";
import {gcodeSelectorColor} from "./gcode-tool-colors.mjs";
import {COMMANDED_SPEED_BANDS,commandedSpeedBand,commandedSpeedLegend,COMMANDED_FAN_BANDS,commandedFanBand,commandedFanLegend,COMMANDED_TEMPERATURE_BANDS,commandedTemperatureBand,commandedTemperatureLegend,COMMANDED_BED_TEMPERATURE_BANDS,commandedBedTemperatureBand,commandedBedTemperatureLegend,COMMANDED_CHAMBER_TEMPERATURE_BANDS,commandedChamberTemperatureBand,commandedChamberTemperatureLegend,COMMANDED_PA_BANDS,commandedPABand,commandedPALegend,ANNOTATED_WIDTH_BANDS,annotatedWidthBand,annotatedWidthLegend,ANNOTATED_HEIGHT_BANDS,annotatedHeightBand,annotatedHeightLegend,NOMINAL_FLOW_BANDS,nominalFlowBand,nominalFlowLegend,GLOBAL_FLOW_OVERRIDE_BANDS,globalFlowOverrideBand,globalFlowOverrideLegend,SCALAR_ACCELERATION_BANDS,scalarAccelerationBand,scalarAccelerationLegend} from "./gcode-speed-colors.mjs";
import {gcodeSegment3DVertices,planarBeadEnvelope,planarBeadInstanceMatrix,canAppendSingletonBead,PLANAR_BEAD_INSTANCE_TEMPLATE,PLANAR_BEAD_TRIANGLES} from "./gcode-3d-vertices.mjs";
import {ALL_GCODE_PATHS,bucketGcodeLayerSegments,GCODE_WIPE_COLOR,groupRetractionEvents,visibleRetractionEvent,RETRACTION_COLORS,gcodePrefixRecordCount} from "./gcode-feature-filter.mjs";

// Experimental G-code-derived 3D line preview in the *local isolated lab*.
// Coordinates are native G-code millimeters, not reconstructed STL geometry.
// Maximum 200k parsed segments is enforced by the shared parser.
const MAX_BEAD_PREVIEW_SEGMENTS=20_000;
export function createThreeDToolpathPreview(container,{onLayerChange}={}) {
  const section=document.createElement("section");
  section.className="gcode-3d-preview";
  section.hidden=true;
  section.innerHTML=`
    <h3>3D G-code paths (experimental)</h3>
    <label>Selected layer <input id="lab-3d-layer-range" type="range" min="0" max="0" value="0" step="1"></label>
    <label>Layer display <select id="lab-3d-layer-mode" aria-label="3D layer display mode"><option value="through">Through selected layer</option><option value="single">Selected layer only</option></select></label>
    <label>3D extrusion color <select id="lab-3d-color-mode" aria-label="3D extrusion color mode"><option value="tool">Tool selector</option><option value="speed">Commanded F speed</option><option value="fan">Commanded part fan PWM</option><option value="temperature">Commanded nozzle temperature</option><option value="bed-temperature">Commanded bed temperature</option><option value="chamber-temperature">Commanded chamber temperature</option><option value="pa">Last PA command (any target)</option><option value="width">Annotated line width</option><option value="height">Annotated layer height</option><option value="flow-override">Last global M221 S override</option><option value="acceleration">Last scalar M204 S acceleration</option><option value="flow" disabled hidden>Nominal linear-E flow</option></select></label>
    <label><input id="lab-3d-bead-envelope" type="checkbox"> Annotated rectangular bead envelopes (experimental)</label>
    <label><input id="lab-3d-bead-instancing" type="checkbox"> Shared-template instancing (experimental, multi-bead batches)</label>
    <output id="lab-3d-bead-info" aria-live="polite"></output>
    <output id="lab-3d-color-legend" aria-live="polite"></output>
    <output id="lab-3d-layer-info"></output>
    <div id="lab-3d-canvas" aria-label="3D G-code toolpath preview" role="img"></div>
    <p>The 2D and 3D layer sliders stay synchronized. The source-command prefix limits the selected Z in both views; earlier visible layers remain complete. Choose accumulated layers or a single Z layer. Changing the 2D type selector also filters 3D deposition paths; this follows only explicit G-code feature comments. Tool-selector mode uses orange for one/unknown T selector and distinct colors for multiple T selectors. Commanded-speed mode groups modal G-code F values in mm/s; it does not show achieved motion speed or account for acceleration. Fan mode groups explicit part fan PWM percentages; unknown is distinct from off, and neither is measured airflow. Nozzle and bed temperature modes group their separate explicit setpoints; unknown is distinct from zero. Neither is measured temperature; bed bands do not indicate material suitability. PA mode groups the last explicit pressure advance command for any target, not effective per-tool compensation or measured pressure. Width and height modes group explicit slicer comment annotations in mm, not inferred or measured bead geometry. Global flow override mode groups the last explicit unaddressed M221 S percentage; unknown is distinct from zero and 100%. It does not adjust geometry or estimate actual flow. Acceleration mode groups the last explicit scalar M204 S in mm/s²; ambiguous or missing commands remain unknown. It does not simulate firmware limits or actual acceleration. Nominal flow mode is available only for an explicitly enabled single-filament linear-E estimate; missing values remain unknown. It does not show actual throughput. Blue-gray: travel. Magenta: explicitly tagged wipe paths. Red/blue: stationary retract/unretract points; coincident markers may overlap. Bounded G17/G18/G19 planar and helical arcs are approximated in actual XYZ; invalid arcs are omitted. The layer slider groups complete paths by destination Z, so a vertical-plane arc can cross other Z heights even in single-layer mode. Diagnostic only; not native OrcaSlicer Preview or a print safety check.</p>
  `;
  container.appendChild(section);
  const host=section.querySelector("#lab-3d-canvas");
  const slider=section.querySelector("#lab-3d-layer-range");
  const layerModeSelect=section.querySelector("#lab-3d-layer-mode");
  const colorSelect=section.querySelector("#lab-3d-color-mode");
  const flowOption=colorSelect.querySelector('option[value="flow"]');
  const beadToggle=section.querySelector("#lab-3d-bead-envelope");
  const instanceToggle=section.querySelector("#lab-3d-bead-instancing");
  const beadInfo=section.querySelector("#lab-3d-bead-info");
  const colorLegend=section.querySelector("#lab-3d-color-legend");
  const info=section.querySelector("#lab-3d-layer-info");
  const scene=new THREE.Scene();
  scene.background=new THREE.Color("#171d24");
  // Only bead meshes respond to these lights; line/point palettes stay unlit.
  // Independent diagnostic shading, not libvgcode lighting parity.
  scene.add(new THREE.AmbientLight(0xffffff,0.7));
  const beadLight=new THREE.DirectionalLight(0xffffff,1.2);
  beadLight.position.set(2,-3,5);
  scene.add(beadLight);
  const camera=new THREE.PerspectiveCamera(45,1,0.1,100000);
  camera.up.set(0,0,1);
  camera.position.set(250,-300,200);
  const renderer=new THREE.WebGLRenderer({antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,2));
  renderer.setSize(360,360);
  host.appendChild(renderer.domElement);
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=true;
  const geometryGroup=new THREE.Group();
  scene.add(geometryGroup);
  // One independent screen-sized point; never add it to a toolpath batch.
  const markerGeometry=new THREE.BufferGeometry();
  markerGeometry.setAttribute("position",new THREE.Float32BufferAttribute([0,0,0],3));
  const endpointMarker=new THREE.Points(markerGeometry,new THREE.PointsMaterial({
    color:0x00e5ff,size:10,sizeAttenuation:false,depthTest:false,depthWrite:false,
    transparent:true,toneMapped:false,
  }));
  endpointMarker.visible=false;
  endpointMarker.renderOrder=100;
  scene.add(endpointMarker);
  const materialExtrusion=new THREE.LineBasicMaterial({color:0xffad61});
  const materialTravel=new THREE.LineBasicMaterial({color:0x7e98b1,transparent:true,opacity:0.35});
  const materialWipe=new THREE.LineBasicMaterial({color:GCODE_WIPE_COLOR});
  const pointMaterials=Object.fromEntries(Object.entries(RETRACTION_COLORS).map(([type,color])=>[type,new THREE.PointsMaterial({color,size:6,sizeAttenuation:false})]));
  const materialByTool=new Map();
  const materialByMetric=new Map();
  const metrics={
    speed:{bands:COMMANDED_SPEED_BANDS,band:s=>commandedSpeedBand(s.feedrateMmMin),legend:commandedSpeedLegend},
    fan:{bands:COMMANDED_FAN_BANDS,band:s=>commandedFanBand(s.commandedPartFanPercent),legend:commandedFanLegend},
    temperature:{bands:COMMANDED_TEMPERATURE_BANDS,band:s=>commandedTemperatureBand(s.commandedNozzleTempC),legend:commandedTemperatureLegend},
    "bed-temperature":{bands:COMMANDED_BED_TEMPERATURE_BANDS,band:s=>commandedBedTemperatureBand(s.commandedBedTempC),legend:commandedBedTemperatureLegend},
    "chamber-temperature":{bands:COMMANDED_CHAMBER_TEMPERATURE_BANDS,band:s=>commandedChamberTemperatureBand(s.commandedChamberTempC),legend:commandedChamberTemperatureLegend},
    pa:{bands:COMMANDED_PA_BANDS,band:s=>commandedPABand(s.lastPressureAdvanceCommand),legend:commandedPALegend},
    width:{bands:ANNOTATED_WIDTH_BANDS,band:s=>annotatedWidthBand(s.annotatedWidthMm),legend:annotatedWidthLegend},
    height:{bands:ANNOTATED_HEIGHT_BANDS,band:s=>annotatedHeightBand(s.annotatedHeightMm),legend:annotatedHeightLegend},
    "flow-override":{bands:GLOBAL_FLOW_OVERRIDE_BANDS,band:s=>globalFlowOverrideBand(s.lastGlobalFlowOverridePercent),legend:globalFlowOverrideLegend},
    "acceleration":{bands:SCALAR_ACCELERATION_BANDS,band:s=>scalarAccelerationBand(s.lastScalarAccelerationCommandMmS2),legend:scalarAccelerationLegend},
    flow:{bands:NOMINAL_FLOW_BANDS,band:s=>nominalFlowBand(s.estimatedCommandedFlowMm3S),legend:nominalFlowLegend},
  };
  function metricMaterial(mode,id) {
    const key=mode+":"+id;
    if(!materialByMetric.has(key)){
      const band=metrics[mode].bands.find(item=>item.id===id);
      if(!band)throw new Error("Unknown G-code metric bucket");
      materialByMetric.set(key,new THREE.LineBasicMaterial({color:band.color}));
    }
    return materialByMetric.get(key);
  }
  function toolMaterial(id) {
    if(!materialByTool.has(id))
      materialByTool.set(id,new THREE.LineBasicMaterial({color:gcodeSelectorColor(id,true)}));
    return materialByTool.get(id);
  }
  let layers=[],layerObjects=[],layerSegmentCounts=[],layerPointCounts=[],layerBeadCounts=[],lastData=null,lastFeature=ALL_GCODE_PATHS;
  let commandCutoff=Infinity,partialLayer=-1;
  const cleanup=()=>{
    for(const group of layerObjects) {
      for(const child of group.children){
        if(child.isInstancedMesh)child.dispose();
        child.geometry.dispose();
        if(child.isMesh)child.material.dispose();
      }
      geometryGroup.remove(group);
    }
    layerObjects=[];partialLayer=-1;
  };
  const resize=()=>{
    const width=Math.max(1,host.clientWidth||360);
    const height=Math.max(1,host.clientHeight||360);
    renderer.setSize(width,height,false);
    camera.aspect=width/height;
    camera.updateProjectionMatrix();
  };
  // Render on demand. OrbitControls r180 emits change during damping updates
  // until motion is below its own threshold; coalesce those requests.
  let pendingFrame=null;
  let renderCount=0;
  const render=()=>{
    renderer.render(scene,camera);
    host.dataset.renderCount=String(++renderCount);
  };
  const requestPaint=()=>{
    if(section.hidden||pendingFrame!==null)return;
    pendingFrame=requestAnimationFrame(()=>{
      pendingFrame=null;
      if(section.hidden)return;
      controls.update();
      render();
    });
  };
  const stopPaint=()=>{
    if(pendingFrame!==null)cancelAnimationFrame(pendingFrame);
    pendingFrame=null;
  };
  controls.addEventListener("change",requestPaint);
  const observer=new ResizeObserver(()=>{
    if(section.hidden)return;
    resize();
    requestPaint();
  });
  observer.observe(host);
  // Each draw batch retains its own sorted source-line index. Change only
  // draw counts, never regenerate geometry or camera bounds for a prefix.
  function applyPrefix(group,cutoff){
    let segments=0,points=0,beads=0;
    for(const child of group.children){
      const lines=child.userData.sourceLines;
      const count=gcodePrefixRecordCount(lines,cutoff);
      if(child.isInstancedMesh)child.count=count;
      else child.geometry.setDrawRange(0,count*(child.isMesh?PLANAR_BEAD_TRIANGLES.length:child.isPoints?1:2));
      if(child.isPoints)points+=count;
      else {segments+=count;if(child.isMesh)beads+=count;}
    }
    return {segments,points,beads};
  }
  function through(index) {
    if(partialLayer!==-1&&partialLayer!==index)applyPrefix(layerObjects[partialLayer],Infinity);
    const selected=applyPrefix(layerObjects[index],commandCutoff);
    partialLayer=commandCutoff===Infinity?-1:index;
    const single=layerModeSelect.value==="single";
    let visibleLayers=0,visibleSegments=0,visiblePoints=0,visibleBeads=0;
    for(let i=0;i<layerObjects.length;i++) {
      const visible=single?i===index:i<=index;
      layerObjects[i].visible=visible;
      if(visible){visibleLayers++;visibleSegments+=i===index?selected.segments:layerSegmentCounts[i];visiblePoints+=i===index?selected.points:layerPointCounts[i];visibleBeads+=i===index?selected.beads:layerBeadCounts[i];}
    }
    const layer=layers[index];
    info.textContent=`${index+1}/${layers.length} · Z=${layer?.z?.toFixed(3)??"?"} mm · ${single?"selected layer only":"through selected layer"}`;
    host.dataset.visibleLayers=String(visibleLayers);
    host.dataset.visibleSegments=String(visibleSegments);
    host.dataset.visibleRetractionEvents=String(visiblePoints);
    host.dataset.layerMode=single?"single":"through";
    host.dataset.visibleBeadCount=String(visibleBeads);
    render();
    host.dataset.renderedBeadTriangles=String(renderer.info.render.triangles);
  }
  slider.addEventListener("input",()=>{
    const index=Number(slider.value);
    commandCutoff=Infinity;
    onLayerChange?.(index);
    through(index);
  });
  layerModeSelect.addEventListener("change",()=>{
    if(layerObjects.length)through(Number(slider.value));
  });
  const preview={
    show(data,{featureFilter=ALL_GCODE_PATHS,preserveView=false}={}) {
      const retainLayer=preserveView&&lastData===data;
      const savedLayer=Number(slider.value);
      if(!retainLayer){
        commandCutoff=Infinity;
        preview.setEndpointMarker(null);
      }
      lastData=data;lastFeature=featureFilter;
      const flowEnabled=data.flowEstimateEnabled===true;
      flowOption.disabled=flowOption.hidden=!flowEnabled;
      if(!flowEnabled&&colorSelect.value==="flow")colorSelect.value="tool";
      const colorMode=["speed","fan","temperature","bed-temperature","chamber-temperature","pa","width","height","flow-override","acceleration","flow"].includes(colorSelect.value)?colorSelect.value:"tool";
      const metric=metrics[colorMode];
      const previousTarget=controls.target.clone();
      const previousPosition=camera.position.clone();
      cleanup();layers=data.layers;layerSegmentCounts=[];layerPointCounts=[];layerBeadCounts=[];
      // Conservative whole-dataset limit, independent of color and filter.
      // Never partially replace a different subset when changing palette.
      const beadMode=beadToggle.checked
        ?(layers.reduce((n,l)=>n+l.segments.length,0)<=MAX_BEAD_PREVIEW_SEGMENTS?"envelope":"limit")
        :"line";
      let beadCount=0,instancedBeadCount=0;
      let beadPositionBytes=0,beadIndexBytes=0,beadMatrixBytes=0;
      const eventGroups=groupRetractionEvents(data);
      if(!layers.length)throw new Error("No layers for 3D preview");
      const extent=new THREE.Box3();
      const multi=Array.isArray(data.selectedToolIds)&&data.selectedToolIds.length>1;
      const selectors=metric?metric.bands.map(b=>b.id)
        :(multi?[null,...data.selectedToolIds]:[null]);
      let visibleSegmentCount=0,wipeSegmentCount=0,pointCount=0;
      const activeColorClasses=new Set();
      for(const layer of layers) {
        const group=new THREE.Group();
        let layerCount=0,layerBeads=0;
        const buckets=bucketGcodeLayerSegments(layer.segments,featureFilter,selectors,
          segment=>metric?metric.band(segment).id:(multi?segment.toolId:null));
        for (const kind of ["extrusion","travel","wipe"]) {
          const extrusion=kind==="extrusion";
          for(const [toolId,segments] of buckets[kind]){
            const points=[],beadPositions=[],beadIndices=[],instanceMatrices=[];
            const lineSources=[],beadSources=[],instanceSources=[];
            let firstInstanceEnvelope=null;
            for (const segment of segments) {
              visibleSegmentCount++;layerCount++;
              if(kind==="wipe")wipeSegmentCount++;
              if(extrusion)activeColorClasses.add(metric?toolId:(segment.toolId??"unselected"));
              // Keep actual endpoint heights (including Z-only travel).
              // Three.js Z-up matches the Prepare viewport.
              const [x1,y1,z1,x2,y2,z2]=gcodeSegment3DVertices(segment,layer.z);
              const bead=extrusion&&beadMode==="envelope"?planarBeadEnvelope(segment):null;
              if(bead){
                const matrix=instanceToggle.checked?planarBeadInstanceMatrix(segment):null;
                if(matrix){
                  instanceMatrices.push(matrix);instanceSources.push(segment.sourceLine);instancedBeadCount++;
                  if(instanceMatrices.length===1)firstInstanceEnvelope=bead;
                  else firstInstanceEnvelope=null;
                }
                const offset=beadPositions.length/3;
                for(let i=0;i<bead.positions.length;i+=3){
                  const x=bead.positions[i],y=bead.positions[i+1],z=bead.positions[i+2];
                  if(!matrix)beadPositions.push(x,y,z);
                  extent.expandByPoint(new THREE.Vector3(x,y,z));
                }
                if(!matrix){
                  for(const i of bead.indices)beadIndices.push(offset+i);
                  beadSources.push(segment.sourceLine);
                }
                layerBeads++;beadCount++;
              }else {points.push(x1,y1,z1,x2,y2,z2);lineSources.push(segment.sourceLine);}
              extent.expandByPoint(new THREE.Vector3(x1,y1,z1));
              extent.expandByPoint(new THREE.Vector3(x2,y2,z2));
            }
            // Append a singleton to the exact expanded geometry only if
            // the resulting index width makes this cheaper than a template.
            if(instanceMatrices.length===1&&canAppendSingletonBead(beadPositions.length/24)){
              const offset=beadPositions.length/3;
              beadPositions.push(...firstInstanceEnvelope.positions);
              // Vertices can be appended, but index blocks must retain source order.
              const source=instanceSources.pop();
              const at=Number.isSafeInteger(source)?gcodePrefixRecordCount(beadSources,source):beadSources.length;
              beadIndices.splice(at*PLANAR_BEAD_TRIANGLES.length,0,...firstInstanceEnvelope.indices.map(i=>offset+i));
              beadSources.splice(at,0,source);
              instanceMatrices.pop();instancedBeadCount--;
            }
            if(points.length||beadPositions.length||instanceMatrices.length) {
              const material=extrusion
                ?(metric?metricMaterial(colorMode,toolId):(multi?toolMaterial(toolId):materialExtrusion))
                :kind==="wipe"?materialWipe:materialTravel;
              if(points.length){
                const geo=new THREE.BufferGeometry();
                geo.setAttribute("position",new THREE.Float32BufferAttribute(points,3));
                const line=new THREE.LineSegments(geo,material);
                line.userData.sourceLines=lineSources;
                group.add(line);
              }
              if(instanceMatrices.length){
                const geo=new THREE.BufferGeometry();
                geo.setAttribute("position",new THREE.Float32BufferAttribute(PLANAR_BEAD_INSTANCE_TEMPLATE,3));
                geo.setIndex(PLANAR_BEAD_TRIANGLES.slice());
                const mesh=new THREE.InstancedMesh(geo,new THREE.MeshPhongMaterial({
                  color:material.color,flatShading:true,specular:0x000000,shininess:0,
                }),instanceMatrices.length);
                const transform=new THREE.Matrix4();
                instanceMatrices.forEach((matrix,i)=>mesh.setMatrixAt(i,transform.fromArray(matrix)));
                mesh.instanceMatrix.needsUpdate=true;
                mesh.computeBoundingSphere();
                mesh.userData.sourceLines=instanceSources;
                group.add(mesh);
              }
              if(beadPositions.length){
                const geo=new THREE.BufferGeometry();
                geo.setAttribute("position",new THREE.Float32BufferAttribute(beadPositions,3));
                geo.setIndex(beadIndices);
                const mesh=new THREE.Mesh(geo,new THREE.MeshPhongMaterial({
                  color:material.color,flatShading:true,specular:0x000000,shininess:0,
                }));
                mesh.userData.sourceLines=beadSources;
                group.add(mesh);
              }
            }
          }
        }
        let layerPoints=0;
        for(const [type,material] of Object.entries(pointMaterials)){
          const positions=[],sources=[];
          for(const event of eventGroups.byZ.get(layer.z)??[]){
            if(event.type!==type||!visibleRetractionEvent(event,featureFilter))continue;
            positions.push(event.x,event.y,event.z);sources.push(event.sourceLine);layerPoints++;
            extent.expandByPoint(new THREE.Vector3(event.x,event.y,event.z));
          }
          if(positions.length){
            const geo=new THREE.BufferGeometry();
            geo.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));
            const points=new THREE.Points(geo,material);
            points.userData.sourceLines=sources;
            group.add(points);
          }
        }
        pointCount+=layerPoints;layerPointCounts.push(layerPoints);layerBeadCounts.push(layerBeads);
        // Sum the actual typed-array lengths of the allocated bead meshes.
        // Each current group owns its geometry; include hidden layers as well.
        // Not total JS heap usage, GPU memory or transient construction buffers.
        for(const child of group.children){
          if(!child.isMesh)continue;
          beadPositionBytes+=child.geometry.getAttribute("position").array.byteLength;
          beadIndexBytes+=child.geometry.index.array.byteLength;
          if(child.isInstancedMesh)beadMatrixBytes+=child.instanceMatrix.array.byteLength;
        }
        geometryGroup.add(group);layerObjects.push(group);layerSegmentCounts.push(layerCount);
      }
      if(extent.isEmpty())throw new Error("No 3D line positions");
      const center=extent.getCenter(new THREE.Vector3());
      const size=extent.getSize(new THREE.Vector3());
      const distance=Math.max(70,Math.max(size.x,size.y,size.z)*2.2);
      if(preserveView){
        controls.target.copy(previousTarget);
        camera.position.copy(previousPosition);
      }else{
        controls.target.copy(center);
        camera.position.set(center.x+distance*.8,center.y-distance,center.z+distance*.75);
      }
      controls.update();
      slider.max=String(layers.length-1);
      slider.value=String(retainLayer&&Number.isInteger(savedLayer)?Math.max(0,Math.min(layers.length-1,savedLayer)):layers.length-1);
      section.hidden=false;resize();through(Number(slider.value));
      requestPaint();
      host.dataset.segmentCount=String(visibleSegmentCount);
      host.dataset.beadMode=beadMode;
      host.dataset.beadCount=String(beadCount);
      host.dataset.instancedBeadCount=String(instancedBeadCount);
      host.dataset.expandedBeadCount=String(beadCount-instancedBeadCount);
      host.dataset.beadPositionBytes=String(beadPositionBytes);
      host.dataset.beadIndexBytes=String(beadIndexBytes);
      host.dataset.beadMatrixBytes=String(beadMatrixBytes);
      const beadBufferBytes=beadPositionBytes+beadIndexBytes+beadMatrixBytes;
      host.dataset.beadBufferBytes=String(beadBufferBytes);
      host.dataset.lineSegmentCount=String(visibleSegmentCount-beadCount);
      beadInfo.textContent=beadMode==="limit"
        ?"Envelope limit exceeded (20,000 source segments); all paths remain lines."
        :beadMode==="envelope"
          ?`${beadCount} rectangular envelopes (${instancedBeadCount} instanced, ${beadCount-instancedBeadCount} expanded); ${visibleSegmentCount-beadCount} line paths. Bead position/index/matrix arrays: ${beadBufferBytes} bytes (all layers, CPU arrays only). Shaded faces use the selected palette as base color. Explicit dimensions only; not native bead geometry.`
          :"";
      host.dataset.wipeSegmentCount=String(wipeSegmentCount);
      host.dataset.retractionEventCount=String(pointCount);
      host.dataset.featureFilter=featureFilter;
      host.dataset.colorMode=colorMode;
      host.dataset.activeColorClasses=String(activeColorClasses.size);
      colorLegend.textContent=metric?metric.legend():
        "T selector labels only; colors are not filament identities";
      return layerObjects.length;
    },
    selectLayer(index) {
      if(!layers.length)return;
      if(!Number.isSafeInteger(index)||index<0||index>=layers.length)
        throw new RangeError("Invalid G-code layer selection");
      slider.value=String(index);
      commandCutoff=Infinity;
      through(index);
    },
    selectCommandCutoff(cutoff) {
      if(!layers.length)return;
      if(cutoff!==Infinity&&(!Number.isSafeInteger(cutoff)||cutoff<0))throw new RangeError("Invalid source command cutoff");
      commandCutoff=cutoff;
      through(Number(slider.value));
    },
    setEndpointMarker(point,{paint=false}={}) {
      const valid=Array.isArray(point)&&point.length===3&&point.every(Number.isFinite);
      endpointMarker.visible=valid;
      if(valid)endpointMarker.position.set(...point);
      host.dataset.endpointMarkerVisible=String(valid);
      if(paint&&!section.hidden)render();
    },
    clear() {stopPaint();preview.setEndpointMarker(null);cleanup();commandCutoff=Infinity;layers=[];layerSegmentCounts=[];layerPointCounts=[];layerBeadCounts=[];beadToggle.checked=false;instanceToggle.checked=false;host.dataset.instancedBeadCount="0";host.dataset.expandedBeadCount="0";host.dataset.beadPositionBytes="0";host.dataset.beadIndexBytes="0";host.dataset.beadMatrixBytes="0";host.dataset.beadBufferBytes="0";beadInfo.textContent="";host.dataset.beadMode="line";host.dataset.beadCount="0";host.dataset.visibleBeadCount="0";host.dataset.lineSegmentCount="0";host.dataset.renderedBeadTriangles="0";host.dataset.retractionEventCount="0";host.dataset.visibleRetractionEvents="0";lastData=null;lastFeature=ALL_GCODE_PATHS;section.hidden=true;host.dataset.segmentCount="0";host.dataset.wipeSegmentCount="0";host.dataset.visibleSegments="0";host.dataset.visibleLayers="0";host.dataset.layerMode="through";host.dataset.featureFilter=ALL_GCODE_PATHS;host.dataset.colorMode="tool";colorSelect.value="tool";flowOption.disabled=flowOption.hidden=true;layerModeSelect.value="through";colorLegend.textContent="";},
  };
  colorSelect.addEventListener("change",()=>{
    if(lastData)preview.show(lastData,{featureFilter:lastFeature,preserveView:true});
  });
  beadToggle.addEventListener("change",()=>{
    if(lastData)preview.show(lastData,{featureFilter:lastFeature,preserveView:true});
  });
  instanceToggle.addEventListener("change",()=>{
    if(lastData)preview.show(lastData,{featureFilter:lastFeature,preserveView:true});
  });
  return preview;
}
