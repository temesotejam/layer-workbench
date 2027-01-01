import assert from "node:assert/strict";
import {parseGcodeToolpaths} from "./gcode-preview-parser.mjs";
import {bucketGcodeLayerSegments} from "./gcode-feature-filter.mjs";
import {GLOBAL_FLOW_OVERRIDE_BANDS,globalFlowOverrideBand,globalFlowOverrideLegend,SCALAR_ACCELERATION_BANDS,scalarAccelerationBand,scalarAccelerationLegend} from "./gcode-speed-colors.mjs";
import {COMMANDED_SPEED_BANDS,commandedSpeedBand,commandedSpeedLegend,COMMANDED_FAN_BANDS,commandedFanBand,commandedFanLegend,COMMANDED_TEMPERATURE_BANDS,commandedTemperatureBand,commandedTemperatureLegend,COMMANDED_BED_TEMPERATURE_BANDS,commandedBedTemperatureBand,commandedBedTemperatureLegend,COMMANDED_CHAMBER_TEMPERATURE_BANDS,commandedChamberTemperatureBand,commandedChamberTemperatureLegend,COMMANDED_PA_BANDS,commandedPABand,commandedPALegend,ANNOTATED_WIDTH_BANDS,annotatedWidthBand,annotatedWidthLegend,ANNOTATED_HEIGHT_BANDS,annotatedHeightBand,annotatedHeightLegend,NOMINAL_FLOW_BANDS,nominalFlowBand,nominalFlowLegend} from "./gcode-speed-colors.mjs";
const cases=[
  [null,"unknown"],[undefined,"unknown"],[0,"unknown"],[-30,"unknown"],
  [NaN,"unknown"],[Infinity,"unknown"],["120","unknown"],
  [60,"slow"],[600,"slow"],[600.01,"medium"],[1500,"medium"],
  [1500.01,"fast"],[3000,"fast"],[3000.01,"very-fast"],
  [6000,"very-fast"],[6000.01,"highest"],[12000,"highest"],
];
for(const [rate,id] of cases)
  assert.equal(commandedSpeedBand(rate).id,id,String(rate));
assert.equal(new Set(COMMANDED_SPEED_BANDS.map(b=>b.id)).size,COMMANDED_SPEED_BANDS.length);
assert.ok(COMMANDED_SPEED_BANDS.every(b=>/^#[0-9a-f]{6}$/.test(b.color)));
assert.match(commandedSpeedLegend(),/not measured/);
console.log("PASS: bounded modal G-code F speed palette, missing F and exact bucket boundaries");

const fanCases=[
  [null,"unknown"],[undefined,"unknown"],[NaN,"unknown"],[Infinity,"unknown"],
  ["0","unknown"],[-0.01,"unknown"],[100.01,"unknown"],
  [0,"off"],[0.01,"low"],[25,"low"],[25.01,"medium"],[50,"medium"],
  [50.01,"high"],[75,"high"],[75.01,"highest"],[100,"highest"],
];
for(const [value,id] of fanCases)assert.equal(commandedFanBand(value).id,id,String(value));
assert.equal(new Set(COMMANDED_FAN_BANDS.map(b=>b.id)).size,COMMANDED_FAN_BANDS.length);
assert.equal(new Set(COMMANDED_FAN_BANDS.map(b=>b.color)).size,COMMANDED_FAN_BANDS.length);
assert.ok(COMMANDED_FAN_BANDS.every(b=>/^#[0-9a-f]{6}$/.test(b.color)));
assert.match(commandedFanLegend(),/not measured/);
console.log("PASS: commanded part fan PWM palette, unknown distinct from off, exact bucket boundaries");

const temperatureCases=[
  [null,"unknown"],[undefined,"unknown"],[NaN,"unknown"],[Infinity,"unknown"],
  ["200","unknown"],[-0.01,"unknown"],[1000.01,"unknown"],
  [0,"off"],[0.01,"low"],[150,"low"],[150.01,"medium"],[200,"medium"],
  [200.01,"high"],[250,"high"],[250.01,"very-high"],[300,"very-high"],
  [300.01,"highest"],[1000,"highest"],
];
for(const [value,id] of temperatureCases)assert.equal(commandedTemperatureBand(value).id,id,String(value));
assert.equal(new Set(COMMANDED_TEMPERATURE_BANDS.map(b=>b.id)).size,COMMANDED_TEMPERATURE_BANDS.length);
assert.equal(new Set(COMMANDED_TEMPERATURE_BANDS.map(b=>b.color)).size,COMMANDED_TEMPERATURE_BANDS.length);
assert.ok(COMMANDED_TEMPERATURE_BANDS.every(b=>/^#[0-9a-f]{6}$/.test(b.color)));
assert.match(commandedTemperatureLegend(),/explicit nozzle setpoint.*not measured/);
console.log("PASS: commanded nozzle temperature palette, unknown distinct from zero, exact bucket boundaries");

const paCases=[
  [null,"unknown"],[undefined,"unknown"],[NaN,"unknown"],[Infinity,"unknown"],
  ["0.05","unknown"],[false,"unknown"],[-0.001,"unknown"],[1000.01,"unknown"],
  [0,"zero"],[0.001,"low"],[0.02,"low"],[0.020001,"medium"],[0.05,"medium"],
  [0.050001,"high"],[0.1,"high"],[0.100001,"very-high"],[0.2,"very-high"],
  [0.200001,"highest"],[1000,"highest"],
];
for(const [value,id] of paCases)assert.equal(commandedPABand(value).id,id,String(value));
assert.equal(new Set(COMMANDED_PA_BANDS.map(b=>b.id)).size,COMMANDED_PA_BANDS.length);
assert.equal(new Set(COMMANDED_PA_BANDS.map(b=>b.color)).size,COMMANDED_PA_BANDS.length);
assert.ok(COMMANDED_PA_BANDS.every(b=>/^#[0-9a-f]{6}$/.test(b.color)));
assert.match(commandedPALegend(),/last PA command, any target; not effective per-tool PA or measured pressure/);
console.log("PASS: last PA command palette, unknown distinct from zero, exact bucket boundaries");

const widthCases=[
  [null,"unknown"],[undefined,"unknown"],[NaN,"unknown"],[Infinity,"unknown"],
  ["0.2","unknown"],[false,"unknown"],[0,"unknown"],[-0.01,"unknown"],[100.01,"unknown"],
  [0.001,"low"],[0.2,"low"],[0.2+0.000001,"medium"],[0.4,"medium"],
  [0.4+0.000001,"high"],[0.6,"high"],[0.6+0.000001,"very-high"],[0.8,"very-high"],
  [0.8+0.000001,"highest"],[100,"highest"],
];
for(const [value,id] of widthCases)assert.equal(annotatedWidthBand(value).id,id,String(value));
assert.equal(new Set(ANNOTATED_WIDTH_BANDS.map(b=>b.id)).size,ANNOTATED_WIDTH_BANDS.length);
assert.equal(new Set(ANNOTATED_WIDTH_BANDS.map(b=>b.color)).size,ANNOTATED_WIDTH_BANDS.length);
assert.ok(ANNOTATED_WIDTH_BANDS.every(b=>/^#[0-9a-f]{6}$/.test(b.color)));
assert.match(annotatedWidthLegend(),/explicit line width annotation.*not inferred or measured bead geometry/);
console.log("PASS: explicit line width palette, unknown and exact bucket boundaries");

const heightCases=[
  [null,"unknown"],[undefined,"unknown"],[NaN,"unknown"],[Infinity,"unknown"],
  ["0.2","unknown"],[false,"unknown"],[0,"unknown"],[-0.01,"unknown"],[100.01,"unknown"],
  [0.001,"low"],[0.1,"low"],[0.1+0.000001,"medium"],[0.2,"medium"],
  [0.2+0.000001,"high"],[0.3,"high"],[0.3+0.000001,"very-high"],[0.4,"very-high"],
  [0.4+0.000001,"highest"],[100,"highest"],
];
for(const [value,id] of heightCases)assert.equal(annotatedHeightBand(value).id,id,String(value));
assert.equal(new Set(ANNOTATED_HEIGHT_BANDS.map(b=>b.id)).size,ANNOTATED_HEIGHT_BANDS.length);
assert.equal(new Set(ANNOTATED_HEIGHT_BANDS.map(b=>b.color)).size,ANNOTATED_HEIGHT_BANDS.length);
assert.ok(ANNOTATED_HEIGHT_BANDS.every(b=>/^#[0-9a-f]{6}$/.test(b.color)));
assert.match(annotatedHeightLegend(),/explicit layer height annotation.*not inferred or measured bead geometry/);
console.log("PASS: explicit layer height palette, unknown and exact bucket boundaries");

const flowCases=[
  [null,"unknown"],[undefined,"unknown"],[NaN,"unknown"],[Infinity,"unknown"],
  ["2","unknown"],[false,"unknown"],[0,"unknown"],[-1,"unknown"],
  [0.001,"low"],[2,"low"],[2.000001,"medium"],[5,"medium"],
  [5.000001,"high"],[10,"high"],[10.000001,"very-high"],[20,"very-high"],
  [20.000001,"highest"],[1000,"highest"],
];
for(const [value,id] of flowCases)assert.equal(nominalFlowBand(value).id,id,String(value));
assert.equal(new Set(NOMINAL_FLOW_BANDS.map(b=>b.id)).size,NOMINAL_FLOW_BANDS.length);
assert.equal(new Set(NOMINAL_FLOW_BANDS.map(b=>b.color)).size,NOMINAL_FLOW_BANDS.length);
assert.ok(NOMINAL_FLOW_BANDS.every(b=>/^#[0-9a-f]{6}$/.test(b.color)));
assert.match(nominalFlowLegend(),/nominal linear-E flow; assumed diameter, commanded F, not measured/);
console.log("PASS: nominal flow palette; unknown and exact bucket boundaries");

const bedCases=[
  [null,"unknown"],[undefined,"unknown"],[NaN,"unknown"],[Infinity,"unknown"],
  ["60","unknown"],[false,"unknown"],[-0.01,"unknown"],[300.01,"unknown"],
  [0,"off"],[0.01,"low"],[40,"low"],[40.01,"medium"],[60,"medium"],
  [60.01,"high"],[80,"high"],[80.01,"very-high"],[100,"very-high"],
  [100.01,"highest"],[300,"highest"],
];
for(const [value,id] of bedCases)assert.equal(commandedBedTemperatureBand(value).id,id,String(value));
assert.equal(new Set(COMMANDED_BED_TEMPERATURE_BANDS.map(b=>b.id)).size,COMMANDED_BED_TEMPERATURE_BANDS.length);
assert.equal(new Set(COMMANDED_BED_TEMPERATURE_BANDS.map(b=>b.color)).size,COMMANDED_BED_TEMPERATURE_BANDS.length);
assert.ok(COMMANDED_BED_TEMPERATURE_BANDS.every(b=>/^#[0-9a-f]{6}$/.test(b.color)));
assert.match(commandedBedTemperatureLegend(),/explicit bed setpoint.*not measured/);
console.log("PASS: commanded bed setpoint palette, unknown distinct from zero, exact bucket boundaries");

const overrideCases=[
  [null,"unknown"],[undefined,"unknown"],[NaN,"unknown"],[Infinity,"unknown"],
  ["100","unknown"],[false,"unknown"],[-0.01,"unknown"],[1000.01,"unknown"],
  [0,"zero"],[0.001,"low"],[90,"low"],[90.001,"below"],[99.999,"below"],
  [100,"normal"],[100.001,"above"],[110,"above"],[110.001,"high"],[1000,"high"],
];
for(const [value,id] of overrideCases)assert.equal(globalFlowOverrideBand(value).id,id,String(value));
assert.equal(new Set(GLOBAL_FLOW_OVERRIDE_BANDS.map(b=>b.id)).size,GLOBAL_FLOW_OVERRIDE_BANDS.length);
assert.equal(new Set(GLOBAL_FLOW_OVERRIDE_BANDS.map(b=>b.color)).size,GLOBAL_FLOW_OVERRIDE_BANDS.length);
assert.ok(GLOBAL_FLOW_OVERRIDE_BANDS.every(b=>/^#[0-9a-f]{6}$/.test(b.color)));
assert.match(globalFlowOverrideLegend(),/last explicit global M221 S.*not effective per-tool flow or measured throughput/);
const overrideFixture=parseGcodeToolpaths([
  "M83","G1 X10 E1 F600","M221 S0","G1 X20 E1","G0 X25",
  "M221 S100","G1 X30 E1","M221 S110","G1 X40 E1","M221 S90 T1","G1 X50 E1"
].join("\n"),{includeSourceLine:true});
const overrideLayer=overrideFixture.layers[0];
const overrideBuckets=bucketGcodeLayerSegments(overrideLayer.segments,"all",
  GLOBAL_FLOW_OVERRIDE_BANDS.map(b=>b.id),s=>globalFlowOverrideBand(s.lastGlobalFlowOverridePercent).id);
assert.deepEqual([...overrideBuckets.extrusion].map(([id,strokes])=>[id,strokes.map(s=>s.x2)]),
  [["unknown",[10,50]],["zero",[20]],["low",[]],["below",[]],["normal",[30]],["above",[40]],["high",[]]]);
assert.deepEqual(overrideBuckets.travel.get(null).map(s=>s.x2),[25]);
console.log("PASS: explicit M221 S palette boundaries and parsed extrusion buckets; travel unchanged");

const accelerationCases=[
  [null,"unknown"],[undefined,"unknown"],[NaN,"unknown"],[Infinity,"unknown"],
  ["500","unknown"],[false,"unknown"],[0,"unknown"],[-1,"unknown"],[1_000_001,"unknown"],
  [0.01,"low"],[500,"low"],[500.01,"medium"],[1000,"medium"],
  [1000.01,"high"],[2500,"high"],[2500.01,"very-high"],[5000,"very-high"],
  [5000.01,"highest"],[1_000_000,"highest"],
];
for(const [value,id] of accelerationCases)assert.equal(scalarAccelerationBand(value).id,id,String(value));
assert.equal(new Set(SCALAR_ACCELERATION_BANDS.map(b=>b.id)).size,SCALAR_ACCELERATION_BANDS.length);
assert.equal(new Set(SCALAR_ACCELERATION_BANDS.map(b=>b.color)).size,SCALAR_ACCELERATION_BANDS.length);
assert.ok(SCALAR_ACCELERATION_BANDS.every(b=>/^#[0-9a-f]{6}$/.test(b.color)));
assert.match(scalarAccelerationLegend(),/last explicit scalar M204 S.*not effective or measured acceleration/);
const accelerationFixture=parseGcodeToolpaths([
  "M83","G1 X10 E1 F600","M204 S500","G1 X20 E1","G0 X25",
  "M204 S1250.5","G1 X30 E1","M204 P500 T1000","G1 X40 E1",
  "M204 S6000","G1 X50 E1","M204 S0","G1 X60 E1"
].join("\n"),{includeSourceLine:true});
const accelerationBuckets=bucketGcodeLayerSegments(accelerationFixture.layers[0].segments,"all",
  SCALAR_ACCELERATION_BANDS.map(b=>b.id),s=>scalarAccelerationBand(s.lastScalarAccelerationCommandMmS2).id);
assert.deepEqual([...accelerationBuckets.extrusion].map(([id,strokes])=>[id,strokes.map(s=>s.x2)]),
  [["unknown",[10,40,60]],["low",[20]],["medium",[]],["high",[30]],["very-high",[]],["highest",[50]]]);
assert.deepEqual(accelerationBuckets.travel.get(null).map(s=>s.x2),[25]);
console.log("PASS: explicit scalar M204 S palette, ambiguous reset, and parsed extrusion buckets; travel unchanged");

const chamberCases=[
  [null,"unknown"],[undefined,"unknown"],[NaN,"unknown"],[Infinity,"unknown"],
  ["45","unknown"],[false,"unknown"],[-0.01,"unknown"],[300.01,"unknown"],
  [0,"zero"],[0.01,"low"],[30,"low"],[30.01,"medium"],[45,"medium"],
  [45.01,"high"],[60,"high"],[60.01,"very-high"],[80,"very-high"],
  [80.01,"highest"],[300,"highest"],
];
for(const [value,id] of chamberCases)assert.equal(commandedChamberTemperatureBand(value).id,id,String(value));
assert.equal(new Set(COMMANDED_CHAMBER_TEMPERATURE_BANDS.map(b=>b.id)).size,COMMANDED_CHAMBER_TEMPERATURE_BANDS.length);
assert.equal(new Set(COMMANDED_CHAMBER_TEMPERATURE_BANDS.map(b=>b.color)).size,COMMANDED_CHAMBER_TEMPERATURE_BANDS.length);
assert.ok(COMMANDED_CHAMBER_TEMPERATURE_BANDS.every(b=>/^#[0-9a-f]{6}$/.test(b.color)));
assert.match(commandedChamberTemperatureLegend(),/explicit chamber M141\/M191 S setpoint.*not measured/);
const chamberFixture=parseGcodeToolpaths([
  "M83","G1 X10 E1 F600","M141 S0","G1 X20 E1","G0 X25",
  "M141 S45","G1 X30 E1","M104 S220","M140 S70","G1 X40 E1",
  "M191 S55","G1 X50 E1","M141 S301","G1 X60 E1"
].join("\n"),{includeSourceLine:true});
const chamberBuckets=bucketGcodeLayerSegments(chamberFixture.layers[0].segments,"all",
  COMMANDED_CHAMBER_TEMPERATURE_BANDS.map(b=>b.id),s=>commandedChamberTemperatureBand(s.commandedChamberTempC).id);
assert.deepEqual([...chamberBuckets.extrusion].map(([id,strokes])=>[id,strokes.map(s=>s.x2)]),
  [["unknown",[10,60]],["zero",[20]],["low",[]],["medium",[30,40]],["high",[50]],["very-high",[]],["highest",[]]]);
assert.deepEqual(chamberBuckets.travel.get(null).map(s=>s.x2),[25]);
console.log("PASS: explicit chamber setpoint palette, independent thermal commands and parsed extrusion buckets; travel unchanged");
